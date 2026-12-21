# Blueprint: Admin Panel + Automated Member Program (Google Apps Script driven)

> **For the Claude reading this in another project.**
> This document describes, in enough detail to rebuild it, how InstructJet runs a
> paid membership program ("Business Support Program") almost without human
> work: payment → enrollment → daily personalised emails → weekly content
> scraping → member help requests → admin review. All scheduling and all
> email sending go through **Google Apps Script** (free), and the whole thing
> is managed from one **`/admin` dashboard**.
>
> Stack in the original: Next.js (App Router, route handlers), Supabase
> Postgres (service-role key, server only), Paddle (payments), Vercel (hosting),
> Google Apps Script (cron + Gmail sending), Tavily + DeepSeek (scraping and
> curation). Every piece can be swapped. Keep the **contracts** (HTTP shapes,
> table columns, idempotency rules); change the vendors freely.
>
> The original source is at `C:\Work\InstructJet\instructjet` (paths below are
> relative to it). If you can read that folder, open the files listed in §17
> for the exact code. If you cannot, this document is self-contained enough to
> build from.
>
> **Before you start, ask your user** which parts they want (admin only? emails?
> scraper? help requests? payments?), what their member "program" offers,
> and which DB, auth and payment provider their project uses. Then follow
> the porting checklist in §16.

---

## 1. Architecture at a glance

```
                ┌───────────────────────── Google Apps Script ──────────────────────────┐
                │                                                                        │
                │  Script A: "mailer" web app (doPost)          Script B: "triggers"     │
                │   actions: send_email, generate_otp,           time-based triggers:    │
                │            verify_otp                           daily 08:00 → daily    │
                │   sends through GmailApp / MailApp              Sun 20:00 → scrape A   │
                │   (deploy N copies from N Google accounts       Sun 21:00 → scrape B   │
                │    to multiply the daily Gmail quota)                                  │
                └───────▲──────────────────────────────────────────────┬─────────────────┘
                        │ POST JSON {action:'send_email',...}          │ POST + Bearer PROGRAM_CRON_SECRET
                        │                                              ▼
┌───────────────────────┴──────────────────────────────────────────────────────────────────┐
│ Next.js app                                                                              │
│                                                                                          │
│  /api/program/cron/daily   ← batch of 15 participants per call, loop until remaining=0   │
│  /api/program/cron/scrape  ← one catalog type (and part) per call, < 60 s each           │
│  /api/email-script-management ← failover: loop every mailer script until one sends       │
│                                                                                          │
│  /api/admin/*   (requireAdmin: users.role = 'admin')                                     │
│     users · participants · requests · capstones · catalog · lessons · email(settings)    │
│                                                                                          │
│  /api/program/* (signed-in member)  me · requests · capstone · unsubscribe · price       │
│  /api/paddle/webhook  subscription.created → premium + enrollParticipant()               │
│                       subscription.canceled → participant.status = 'canceled'            │
└───────────────────────┬──────────────────────────────────────────────────────────────────┘
                        ▼
                 Postgres (Supabase)
   users(+role,is_active,subscription_plan) · program_participants · program_catalog
   program_lessons · program_email_log · program_settings(singleton) · program_requests
   program_capstones
```

**Why Apps Script instead of Vercel Cron / a queue:**
- Free, reliable time triggers in any time zone.
- Gmail sending is free (about 100 recipients a day on a free account, about
  1,500 on Workspace). Several scripts on several accounts multiply that.
- The serverless host stays stateless: the script calls the app in **small
  batches**, so no single request comes near the host's time limit. Apps
  Script's limits are about 60 s per `UrlFetchApp` call and 6 min per run.

---

## 2. Data model (Postgres)

Run this **before** deploying code that reads it. Login reads
`users.role`/`users.is_active`, so a deploy before the migration breaks login.
All tables have RLS **enabled with no policies**. Only server routes using the
service-role key touch them.

```sql
-- ─── Users: admin role, deactivation, which paid plan ──────────────────────
alter table public.users
  add column if not exists role text not null default 'user',
  add column if not exists is_active boolean not null default true,
  add column if not exists subscription_plan text;          -- e.g. 'premium' | 'business_program'
alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check check (role in ('user','admin'));
-- Existing columns the original relies on: plan_tier ('free'|'basic'|'premium'),
-- subscription_status, subscription_id, current_period_end.
-- Make yourself admin:
-- update public.users set role = 'admin' where email = 'you@example.com';

-- ─── Participants (one row per member, survives cancel/re-enroll) ──────────
create table if not exists public.program_participants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','paused','canceled','deactivated')),
  source text not null default 'paddle' check (source in ('paddle','manual')),
  subscription_id text,
  subscribed_at timestamptz not null default now(),
  capstone_unlocked boolean not null default false,      -- admin override
  profile jsonb not null default '{}'::jsonb,            -- drives matching (see §9)
  profile_completed_at timestamptz,
  -- email state machine
  emails_sent integer not null default 0,
  last_email_on date,                                     -- idempotency key: one email per UTC day
  last_lesson_at timestamptz,
  last_digest_at timestamptz,
  lesson_cursor integer not null default 0,               -- rotates through lessons
  email_opt_out boolean not null default false,
  unsubscribe_token uuid not null default gen_random_uuid(),
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists program_participants_due_idx on public.program_participants (status, last_email_on);

-- ─── Capstone (final assignment, unlocks after 90 days) ────────────────────
create table if not exists public.program_capstones (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null unique references public.program_participants(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  status text not null default 'draft'
    check (status in ('draft','submitted','claimed','approved','rejected','fulfilled')),
  certificates jsonb not null default '[]'::jsonb,   -- [{name, issuer, url}]
  answers jsonb not null default '{}'::jsonb,        -- {questionId: answer}
  project jsonb not null default '{}'::jsonb,        -- {title, problem, solution, outcome, link}
  submitted_at timestamptz, claimed_at timestamptz, reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── Catalog: opportunities emailed to members ─────────────────────────────
create table if not exists public.program_catalog (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('networking_event','investor_event','course','community','other')),
  title text not null,
  description text,
  url text not null unique,                 -- the registration / join link (dedupe key)
  source_url text,                          -- page where it was discovered
  category text not null default 'general', -- business category or 'general'
  tags text[] not null default '{}',
  location text, is_online boolean not null default false,
  event_date date, registration_deadline date,
  platform text, provider text,
  is_free boolean not null default true, certification text,
  source text not null default 'manual' check (source in ('manual','scraped')),
  quality_score smallint check (quality_score is null or quality_score between 1 and 5),
  status text not null default 'fresh' check (status in ('fresh','needs_check','expired','hidden')),
  status_reason text, status_changed_at timestamptz,
  is_active boolean not null default true,  -- ALWAYS = (status = 'fresh'); emails read this
  verified_at timestamptz, verification_notes text,
  last_seen_at timestamptz not null default now(),  -- last confirmation (search hit or live re-check)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists program_catalog_status_idx on public.program_catalog (status, type);

-- ─── Lessons written by the admin, sent in rotation ────────────────────────
create table if not exists public.program_lessons (
  id uuid primary key default gen_random_uuid(),
  title text not null, summary text, body text, url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── Every email sent (audit + "never send the same catalog item twice") ───
create table if not exists public.program_email_log (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid references public.program_participants(id) on delete cascade,
  email text not null,
  kind text not null default 'daily' check (kind in ('daily','manual','test')),
  subject text not null,
  lesson_id uuid references public.program_lessons(id) on delete set null,
  catalog_ids uuid[] not null default '{}',
  included_discord boolean not null default false,
  status text not null check (status in ('sent','failed')),
  error text,
  sent_at timestamptz not null default now()
);
create index if not exists program_email_log_participant_idx on public.program_email_log (participant_id, sent_at desc);

-- ─── Singleton settings row (edited in Admin → Overview) ───────────────────
create table if not exists public.program_settings (
  id integer primary key default 1 check (id = 1),
  paused boolean not null default false,                 -- kill switch for daily emails
  discord_url text,
  discord_intro_emails integer not null default 3,       -- community invite in first N emails
  lesson_every_days integer not null default 1,
  digest_every_days integer not null default 7,
  top_k integer not null default 5,                      -- catalog picks per digest
  extra_queries text[] not null default '{}',            -- admin-added search queries "type: query"
  catalog_fresh_days jsonb not null default '{}'::jsonb, -- per-type freshness overrides
  request_messages jsonb not null default '{}'::jsonb,   -- default approve/reject texts
  last_daily_run_at timestamptz,
  last_scrape_at timestamptz,
  last_scrape_result jsonb,                              -- shown in admin for debugging
  updated_at timestamptz not null default now()
);
insert into public.program_settings (id) values (1) on conflict (id) do nothing;

-- ─── Help requests from members ────────────────────────────────────────────
create table if not exists public.program_requests (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null references public.program_participants(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  type text not null check (type in ('helper','funding','other')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  details jsonb not null default '{}'::jsonb,
  admin_message text,
  reviewed_at timestamptz,
  reviewed_by uuid references public.users(id) on delete set null,
  decision_email_sent boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists program_requests_status_idx on public.program_requests (status, created_at desc);
create index if not exists program_requests_user_idx on public.program_requests (user_id, created_at desc);

alter table public.program_participants enable row level security;
alter table public.program_capstones    enable row level security;
alter table public.program_catalog      enable row level security;
alter table public.program_lessons      enable row level security;
alter table public.program_email_log    enable row level security;
alter table public.program_settings     enable row level security;
alter table public.program_requests     enable row level security;
```

---

## 3. Auth and the admin guard

The original uses its own session table (cookie `instructjet_session` → `sessions.token` → `users`).
Two rules matter, whatever auth you use:

1. **The current-user lookup returns `role` and `is_active`, and returns `null` when `is_active = false`.**
   This makes "deactivate user" in the admin take effect immediately. The admin also deletes the
   user's sessions when deactivating them.
2. **Every `/api/admin/*` handler starts with `requireAdmin()`.** The `/admin` page is a server
   component that redirects non-admins as well. Hiding the page alone is not security.

```ts
// lib/admin.ts
import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/session';

export async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (user.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return user;
}
// usage, first line of every admin handler:
//   const admin = await requireAdmin(); if (admin instanceof NextResponse) return admin;

export function dbError(error: { message?: string } | null, fallback = 'Database error') {
  console.error('[admin]', error);
  return NextResponse.json({ error: error?.message || fallback }, { status: 500 });
}
```

```tsx
// app/admin/page.tsx (server component)
export const metadata = { title: 'Admin', robots: { index: false, follow: false } };
export default async function AdminPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/admin');
  if (user.role !== 'admin') redirect('/dashboard');
  return <AdminDashboard adminId={user.id} />;   // client component with tabs
}
```

**Server-to-server auth (Apps Script → app):** a shared secret in a header.

```ts
export function isAuthorizedCron(req: NextRequest) {
  const secret = process.env.PROGRAM_CRON_SECRET || process.env.CRON_SECRET;
  if (!secret) return false;                     // no secret configured → always refuse
  return req.headers.get('authorization') === `Bearer ${secret}`;
}
```

---

## 4. The admin panel

`AdminDashboard` is one client component with tabs. Each tab is its own
component that fetches its own `/api/admin/<x>` endpoint and reports through a
shared `toast(tone, text)`. It supports deep links (`/admin?tab=requests`),
which the admin notification emails use.

| Tab | Endpoint | What the admin can do |
| --- | --- | --- |
| **Overview & emails** | `GET/PUT/POST /api/admin/email` | Headline stats (users, admins, premium, active participants, fresh catalog items, items needing a check, lessons, pending claims). Edit every `program_settings` field (pause switch, Discord URL, intro-email count, lesson/digest cadence, top_k, freshness days per type, extra search queries). Buttons **Send today's emails now** (`POST {action:'send_daily'}`, loops batches for up to 240 s) and **Run catalog scrape now** (`POST {action:'scrape'}`). The last 50 rows of `program_email_log`, plus `last_scrape_result`. |
| **Users** | `GET/PATCH /api/admin/users` | Search and filter (q, plan, role, active), 25 per page. Edit `full_name, plan_tier, subscription_plan, subscription_status, current_period_end, role, is_active` and token balances. Guard: an admin cannot demote or deactivate themselves. Deactivating deletes the user's sessions. Never return `password_hash`. |
| **Program participants** | `GET/POST/PATCH/DELETE /api/admin/participants`, `GET/POST /api/admin/participants/send` | List with user, capstone, profile-complete flag. **Manual enroll by email** (for members who paid by bank transfer): calls `enrollParticipant(source:'manual')` and, by default, grants premium until `subscribed_at + 90 days`. Change status, unlock capstone early, opt in or out of emails, admin notes. **Preview next email** (`{id, preview:true}` → rendered HTML) and **Send now** (`kind:'manual'`, which ignores today's lock). Per-participant email history. |
| **Help requests** | `GET/PATCH /api/admin/requests`, `GET/PUT /api/admin/requests/settings` | Filter by status and type. Approve or reject with a message box prefilled from the default text for that type and decision. Checkbox "Email the participant". **⚙ Default messages** editor: stores only the texts that differ from the built-ins, so later improvements to built-in texts still reach the messages the admin never changed. |
| **Capstones & claims** | `GET/PATCH /api/admin/capstones` | Review submissions and set the status to `approved` / `rejected` (needs revision) / `fulfilled`, with review notes. |
| **Catalog** | `GET/POST/PATCH/DELETE /api/admin/catalog` | Lists items by status with counts (Fresh / Needs check / Expired / Hidden), shows `verification_notes`, `quality_score`, `source_url`. Add manual items, edit, hide, delete, **Renew** (`{id, renew:true}` → fresh again and `last_seen_at = now`). |
| **Crash-course lessons** | `GET/POST/PATCH/DELETE /api/admin/lessons` | CRUD. A new lesson goes to the end (`max(sort_order)+1`). Rotation follows `sort_order`. |

Admin API conventions used throughout (copy them):
- `PATCH { id, ...fields }`, and only whitelisted fields are applied. Clamp numbers (`int(k,min,max)`), validate URLs (`http(s)` only), cap text lengths (`.slice(0,5000)`).
- `DELETE ?id=`.
- Errors are always `{ error: string }` with a status code, and the UI shows `error` in the toast.

---

## 5. Enrollment and membership lifecycle

```
Paddle checkout (custom_data: {user_id, plan:'business_program'})
   └─► webhook subscription.created
         isProgram = item.price.id === PROGRAM_PRICE_ID || custom_data.plan === 'business_program'
                     (or the originating transaction's custom_data)
         users: plan_tier='premium', subscription_plan = isProgram ? 'business_program' : 'premium',
                subscription_id, current_period_end = next_billed_at
         token_balances.subscription_tokens = 1_000_000
         if isProgram → enrollParticipant(userId, {source:'paddle', subscriptionId})
   └─► webhook subscription.canceled
         users → free, subscription fields cleared, tokens zeroed
         program_participants.status='canceled' WHERE user_id AND subscription_id = this sub
Checkout success URL → /business-support?welcome=1 (the page polls /api/program/me until the webhook has enrolled them)
```

`enrollParticipant` is **idempotent**. If a row exists, it reactivates it
(`status='active'`) and keeps the profile, capstone and `subscribed_at` (unless a
new one is given). Otherwise it inserts a new row. The admin's manual enroll
uses the same function.

**Premium expiry for manual grants** runs on every daily-cron batch (cheap and idempotent):

```ts
// users with premium, NO subscription_id (granted by hand), period over → downgrade
update users set plan_tier='free', subscription_plan=null, subscription_status='expired', current_period_end=null
 where plan_tier='premium' and subscription_id is null and current_period_end < now();
-- and zero their subscription tokens
```

Paying subscribers are never touched by this: the payment provider cancels them
after failed retries, and the webhook handles that. Program membership is not
changed by expiry; the admin decides that.

---

## 6. The daily email engine

**Goal:** at most **one email per member per day**, sent only if something is
due. Safe to call many times. Resumable after crashes or timeouts.

### 6.1 Endpoint contract

```
POST /api/program/cron/daily?limit=15          (also GET)
Authorization: Bearer $PROGRAM_CRON_SECRET
→ 200 { paused, processed, sent, failed, skipped, remaining: 0|1, expiredPremium }
```
`maxDuration = 300`. Apps Script calls it in a loop while `remaining` is truthy (§8.2).

### 6.2 Algorithm (`lib/program/emails.ts`)

```
runDailyProgramEmails(limit):
  ctx = { settings, active lessons ordered by sort_order, catalog where is_active }
  if settings.paused → return {paused:true, remaining:0}
  today = UTC date
  due = participants JOIN users
        WHERE status='active' AND email_opt_out=false AND users.is_active
          AND (last_email_on IS NULL OR last_email_on < today)
        ORDER BY created_at LIMIT limit+1          ← the +1 tells us whether more remain
  for each of the first `limit` (concurrency 4): sendToParticipant(p,'daily')
  settings.last_daily_run_at = now
  return counts, remaining = due.length > limit ? 1 : 0

sendToParticipant(p, kind):
  sentIds = all catalog_ids from this participant's 'sent' log rows
  built = buildParticipantEmail(p, ctx, sentIds, force = kind==='manual')
  if built is null:                           ← nothing due today
      set last_email_on = today; return 'skipped'   (critical: otherwise the batch loop never advances)
  ok = sendProgramEmail(...)                  ← §7 transport with failover
  insert program_email_log (catalog_ids only if ok)
  set last_email_on = today                   ← set even on failure, so a broken mailer cannot spam retries
  if ok: emails_sent++, and if a lesson was included lesson_cursor++, last_lesson_at=now;
         if the digest was included last_digest_at=now
```

### 6.3 What goes into one email (`buildParticipantEmail`)

| Block | When |
| --- | --- |
| Welcome + "check your Spam folder" note + "Ask us for anything" CTA | First email (`emails_sent === 0`) |
| "Complete your profile" CTA | While required profile fields are missing |
| Community (Discord) invite | `discord_url` set and `emails_sent < discord_intro_emails` |
| Lesson `lessons[lesson_cursor % lessons.length]` | First email, manual send, or `daysSince(last_lesson_at) >= lesson_every_days - 0.1` |
| Digest: `topMatches(catalog, profile, top_k, excludeIds = sentIds)` | First email or `daysSince(last_digest_at) >= digest_every_days - 0.25` |

The small tolerances (`-0.1`, `-0.25` days) stop the email from slipping a day
when the trigger fires a few minutes earlier than yesterday.

The function returns `null` if none of these blocks is due. The subject priority
is: welcome → "N opportunities picked for your business this week" →
"Leadership lesson: <title>" → community invite. Copy comes in `en` and `id`
(chosen by `profile.language`). The HTML is a 600 px table layout with inline
styles only (email clients ignore `<style>`), every string goes through an
HTML-escape function, and a plain-text body is always built alongside. The
footer has "Edit your profile" and an **unsubscribe link**
`/api/program/unsubscribe?token=<unsubscribe_token>`.

### 6.4 Unsubscribe (one-click safe)

`GET` shows only a confirmation page with a POST form. Email link scanners
prefetch links, and a GET that unsubscribed would sign people out of emails
without their knowledge. `POST` validates the UUID token and sets
`email_opt_out = true`. Members can turn emails back on from their page.

---

## 7. Email transport with multi-account failover

`lib/email-transport.ts`, copy it as is:

```ts
export interface EmailPayload { to: string; subject: string; htmlBody: string; textBody: string }
export interface Attempt { script: number; error: string }
export interface LoopResult { ok: boolean; script: number | null; attempts: Attempt[] }

export function programEmailUrls(): string[] {
  const raw = process.env.GAS_PROGRAM_EMAIL_URLS || process.env.GAS_OTP_URL || '';
  return [...new Set(raw.split(/[\s,]+/).map((u) => u.trim()).filter((u) => /^https:\/\//.test(u)))];
}
const managementSecret = () => process.env.PROGRAM_CRON_SECRET || process.env.CRON_SECRET || '';
const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://example.com').replace(/\/$/, '');

type SendResult = { ok: true } | { ok: false; error: string; transient: boolean };

async function sendVia(url: string, p: EmailPayload): Promise<SendResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send_email', ...p }),
      signal: AbortSignal.timeout(25_000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) return { ok: true };
    return { ok: false, error: String(data.error || data.message || `HTTP ${res.status}`), transient: res.status >= 500 };
  } catch (err) {
    return { ok: false, error: (err as Error).message, transient: true };
  }
}

/** Try every script (from `start`, skipping `skip`); network/5xx failures get one more pass. */
export async function sendThroughAllScripts(p: EmailPayload, opts: { start?: number; skip?: number[] } = {}): Promise<LoopResult> {
  const urls = programEmailUrls();
  const attempts: Attempt[] = [];
  if (!urls.length) return { ok: false, script: null, attempts: [{ script: 0, error: 'GAS_PROGRAM_EMAIL_URLS is not configured' }] };
  const start = (((opts.start ?? 0) % urls.length) + urls.length) % urls.length;
  const order = urls.map((_, i) => (start + i) % urls.length).filter((i) => !opts.skip?.includes(i + 1));
  const retry: number[] = [];
  for (const pass of [order, retry]) {
    for (const i of pass) {
      const r = await sendVia(urls[i], p);
      if (r.ok) return { ok: true, script: i + 1, attempts };
      attempts.push({ script: i + 1, error: r.error });
      if (pass === order && r.transient) retry.push(i);
    }
  }
  return { ok: false, script: null, attempts };
}

let current = Math.floor(Math.random() * 1000); // per server instance; random start spreads load

/** Current script first; on failure ask /api/email-script-management to loop; if that is unreachable, loop in-process. */
export async function sendProgramEmail(p: EmailPayload): Promise<boolean> {
  const urls = programEmailUrls();
  if (!urls.length) return false;
  const first = current % urls.length;
  const r = await sendVia(urls[first], p);
  if (r.ok) return true;
  if (urls.length === 1 && !r.transient) return false;

  let result: LoopResult | null = null;
  const skip = urls.length > 1 ? [first + 1] : [];
  const secret = managementSecret();
  if (secret) {
    try {
      const res = await fetch(`${appUrl()}/api/email-script-management`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
        body: JSON.stringify({ ...p, start: first + 1, skip }),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok || res.status === 502) result = await res.json();
    } catch { /* fall through */ }
  }
  if (!result) result = await sendThroughAllScripts(p, { start: first + 1, skip });
  if (result.ok && result.script) { current = result.script - 1; return true; } // stick to the script that still has quota
  console.error(`[email] every script failed for ${p.to}`, result.attempts);
  return false;
}
```

```ts
// app/api/email-script-management/route.ts
export const maxDuration = 300;
export async function POST(req: NextRequest) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null);
  const { to, subject, htmlBody, textBody } = body || {};
  if (typeof to !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || typeof subject !== 'string' || typeof htmlBody !== 'string')
    return NextResponse.json({ error: 'to, subject and htmlBody are required' }, { status: 400 });
  const skip = Array.isArray(body.skip) ? body.skip.filter(Number.isInteger) : [];
  const start = Number.isInteger(body.start) ? body.start : 0;
  const result = await sendThroughAllScripts({ to, subject, htmlBody, textBody: typeof textBody === 'string' ? textBody : '' }, { start, skip });
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
export async function GET(req: NextRequest) {      // health: how many scripts are configured
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ scripts: programEmailUrls().length });
}
```

**Rule:** OTP, password reset and contact-form emails always use the **one**
`GAS_OTP_URL` script, because OTP codes are stored inside that script's cache
or properties (§8.1). Only bulk program emails rotate across scripts. Include
the OTP deployment in `GAS_PROGRAM_EMAIL_URLS` if you want it to share the
bulk load too.

---

## 8. The Google Apps Scripts (full code)

There are **two** scripts. They can live in the same Apps Script project, but
keeping them apart is cleaner: Script A gets deployed many times, once per
sending account, while Script B exists once.

### 8.1 Script A: mailer + OTP web app (`doPost`)

> ⚠️ The original InstructJet mailer script is **not in the repo** (it lives
> only in Google). The code below is a **reference implementation of the exact
> HTTP contract the app uses**:
> `send_email {to, subject, htmlBody, textBody}`,
> `generate_otp {email, purpose}`, `verify_otp {email, otp}`.
> Every response is `{success: boolean, error?: string, message?: string}`. The
> app treats `/wait before requesting/i` in the error as HTTP 429.
> It adds one hardening step the original lacks: an optional `API_KEY` script
> property. Without it, anyone who learns the web-app URL can send email from
> your Gmail account. If you set it, send `apiKey` in every request body.

```javascript
/**
 * Mailer + OTP web app.
 *
 * Setup (per Google account you want to send from):
 *  1. script.google.com → New project → paste this file.
 *  2. Project Settings → Script properties (optional but recommended):
 *       API_KEY       long random string; the app then sends {apiKey} in every body
 *       SENDER_NAME   e.g. "InstructJet"
 *       REPLY_TO      e.g. support@yourdomain.com
 *  3. Run `authorize` once from the editor and accept the Gmail permission.
 *  4. Deploy → New deployment → type "Web app":
 *       Execute as: Me      Who has access: Anyone
 *     Copy the /exec URL. On code changes: Deploy → Manage deployments → Edit →
 *     Version: New version (the URL stays the same; a NEW deployment gives a new URL).
 *  5. Put the URL in GAS_OTP_URL (first account) and/or GAS_PROGRAM_EMAIL_URLS (all accounts, comma separated).
 *
 * Quotas: MailApp.getRemainingDailyQuota() ≈ 100/day (free Gmail), ≈ 1500/day (Workspace).
 * When the quota is used up we return success:false with a clear error so the app fails over.
 */

var OTP_TTL_SECONDS = 600;        // a code is valid for 10 minutes
var OTP_RESEND_SECONDS = 60;      // min gap between codes for one email
var OTP_MAX_ATTEMPTS = 5;

var PURPOSE_SUBJECT = {
  signup: 'Your verification code',
  reset_password: 'Your password reset code',
  change_email: 'Confirm your new email address',
};

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var props = PropertiesService.getScriptProperties();
    var apiKey = props.getProperty('API_KEY');
    if (apiKey && body.apiKey !== apiKey) return json_({ success: false, error: 'Unauthorized' });

    switch (body.action) {
      case 'send_email':   return json_(sendEmail_(body));
      case 'generate_otp': return json_(generateOtp_(body));
      case 'verify_otp':   return json_(verifyOtp_(body));
      default:             return json_({ success: false, error: 'Unknown action' });
    }
  } catch (err) {
    console.error(err);
    return json_({ success: false, error: String(err && err.message || err) });
  }
}

function doGet() { return json_({ success: true, quota: MailApp.getRemainingDailyQuota() }); } // health check

// ─── send_email ─────────────────────────────────────────────────────────────
function sendEmail_(b) {
  if (!b.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.to)) return { success: false, error: 'Invalid "to"' };
  if (!b.subject) return { success: false, error: 'Missing subject' };
  if (MailApp.getRemainingDailyQuota() < 1) return { success: false, error: 'Daily email quota exhausted' };
  var props = PropertiesService.getScriptProperties();
  var opts = { htmlBody: b.htmlBody || '', name: props.getProperty('SENDER_NAME') || 'Notifications' };
  var replyTo = props.getProperty('REPLY_TO');
  if (replyTo) opts.replyTo = replyTo;
  GmailApp.sendEmail(b.to, String(b.subject).slice(0, 250), b.textBody || stripHtml_(b.htmlBody || ''), opts);
  return { success: true };
}

// ─── OTP (codes live in this script's CacheService: use ONE deployment for OTP) ──
function generateOtp_(b) {
  var email = String(b.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { success: false, error: 'Invalid email' };
  var cache = CacheService.getScriptCache();
  var key = 'otp:' + email;
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var prev = cache.get(key);
    if (prev) {
      var p = JSON.parse(prev);
      if (Date.now() - p.createdAt < OTP_RESEND_SECONDS * 1000) {
        return { success: false, error: 'Please wait before requesting a new code' }; // app maps this to 429
      }
    }
    var code = String(Math.floor(100000 + Math.random() * 900000));
    cache.put(key, JSON.stringify({ code: code, createdAt: Date.now(), attempts: 0, purpose: b.purpose || 'signup' }), OTP_TTL_SECONDS);
  } finally { lock.releaseLock(); }

  var subject = PURPOSE_SUBJECT[b.purpose] || PURPOSE_SUBJECT.signup;
  var html = '<div style="font-family:Arial,sans-serif;font-size:15px">' +
    '<p>Your code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">' + code + '</p>' +
    '<p>It expires in ' + Math.round(OTP_TTL_SECONDS / 60) + ' minutes. If you did not request it, ignore this email.</p></div>';
  var r = sendEmail_({ to: email, subject: subject, htmlBody: html, textBody: 'Your code is ' + code });
  return r.success ? { success: true, message: 'OTP sent' } : r;
}

function verifyOtp_(b) {
  var email = String(b.email || '').trim().toLowerCase();
  var cache = CacheService.getScriptCache();
  var key = 'otp:' + email;
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var raw = cache.get(key);
    if (!raw) return { success: false, error: 'Code expired or not found. Request a new one.' };
    var p = JSON.parse(raw);
    if (p.attempts >= OTP_MAX_ATTEMPTS) { cache.remove(key); return { success: false, error: 'Too many attempts. Request a new code.' }; }
    if (String(b.otp).trim() !== p.code) {
      p.attempts++;
      var left = Math.max(1, OTP_TTL_SECONDS - Math.floor((Date.now() - p.createdAt) / 1000));
      cache.put(key, JSON.stringify(p), left);
      return { success: false, error: 'Invalid code' };
    }
    cache.remove(key);                       // single use
    return { success: true };
  } finally { lock.releaseLock(); }
}

// ─── helpers ────────────────────────────────────────────────────────────────
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function stripHtml_(h) { return String(h).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
function authorize() { console.log('Quota left today: ' + MailApp.getRemainingDailyQuota()); GmailApp.getAliases(); }
```

App-side notes:
- Apps Script web apps answer with a **302 redirect** to `script.googleusercontent.com`.
  `fetch` in Node follows it automatically. If you POST from another runtime, enable
  redirect following.
- The response is always HTTP 200, even for errors. Success is in `data.success`.
  That is why the transport checks `res.ok && data.success` and treats only
  network errors and 5xx as transient.
- After the app verifies an OTP, it signs its own short-lived JWT (5 min,
  `{email, verified:true}`) that the register or reset endpoint then requires. The
  script only answers yes or no.

### 8.2 Script B: time triggers (the "cron")

This is `google-apps-script/program-triggers.gs`, verbatim. It is generic: replace the paths and the schedule.

```javascript
/**
 * Business Support Program triggers (replaces Vercel Cron).
 *
 * Setup (once):
 *  1. Open https://script.google.com → New project (or add this file to the
 *     existing OTP / send_email Apps Script project).
 *  2. Project Settings → Time zone: Asia/Jakarta (or yours). Trigger hours use it.
 *  3. Project Settings → Script properties → add:
 *       APP_URL              https://instructjet.com        (no trailing slash)
 *       PROGRAM_CRON_SECRET  same value as PROGRAM_CRON_SECRET in Vercel
 *  4. Select `setupProgramTriggers` in the toolbar and click Run. Approve the
 *     permissions (external requests + triggers).
 *  5. Optional: run `testDailyEmails` / `testWeeklyScrapeEvents` once and check
 *     View → Executions for the logged results.
 *
 * What it does:
 *  - runDailyProgramEmails: every day at DAILY_HOUR. Calls the daily endpoint in
 *    batches until every participant has been handled.
 *  - runWeeklyScrapeEvents / runWeeklyScrapeLongTerm: every SCRAPE_WEEKDAY at
 *    SCRAPE_HOUR and the hour after. Refresh the catalog one type (and part)
 *    per request: UrlFetchApp gives up after ~60s per request and a whole run
 *    must finish within Apps Script's 6 minutes, hence two triggers.
 *    Runs the evening before the week starts so Monday's picks are fresh.
 *
 * After changing this file, run `setupProgramTriggers` again.
 */

var DAILY_HOUR = 8;                                   // 08:00–09:00 script time zone
var SCRAPE_WEEKDAY = ScriptApp.WeekDay.SUNDAY;
var SCRAPE_HOUR = 20;
// [type, parts]: each part runs a share of that type's search queries in its own request
var SCRAPE_EVENTS = [['networking_event', 2], ['investor_event', 2]];
var SCRAPE_LONG_TERM = [['course', 2], ['community', 2], ['other', 1]];
var MAX_DAILY_BATCHES = 40;                           // 40 × 15 participants = 600 per day

function config_() {
  var props = PropertiesService.getScriptProperties();
  var appUrl = (props.getProperty('APP_URL') || '').replace(/\/$/, '');
  var secret = props.getProperty('PROGRAM_CRON_SECRET');
  if (!appUrl || !secret) throw new Error('Set APP_URL and PROGRAM_CRON_SECRET in Script properties');
  return { appUrl: appUrl, secret: secret };
}

function call_(path) {
  var cfg = config_();
  var res = UrlFetchApp.fetch(cfg.appUrl + path, {
    method: 'post',
    headers: { Authorization: 'Bearer ' + cfg.secret },
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var text = res.getContentText();
  var json = null;
  try { json = JSON.parse(text); } catch (e) {}
  if (code >= 300) {
    console.error(path + ' → HTTP ' + code + ': ' + text.slice(0, 500));
    return null;
  }
  console.log(path + ' → ' + text.slice(0, 500));
  return json;
}

function runDailyProgramEmails() {
  var totals = { sent: 0, failed: 0, skipped: 0 };
  for (var i = 0; i < MAX_DAILY_BATCHES; i++) {
    var r = call_('/api/program/cron/daily?limit=15');
    if (!r) break;
    totals.sent += r.sent || 0;
    totals.failed += r.failed || 0;
    totals.skipped += r.skipped || 0;
    if (r.paused || !r.remaining) break;
  }
  console.log('Daily program emails: ' + JSON.stringify(totals));
}

function scrape_(list) {
  list.forEach(function (entry) {
    var type = entry[0];
    var parts = entry[1];
    for (var part = 1; part <= parts; part++) {
      call_('/api/program/cron/scrape?type=' + type + '&part=' + part + '&parts=' + parts);
    }
  });
}

function runWeeklyScrapeEvents() { scrape_(SCRAPE_EVENTS); }
function runWeeklyScrapeLongTerm() { scrape_(SCRAPE_LONG_TERM); }

function setupProgramTriggers() {
  var handlers = ['runDailyProgramEmails', 'runWeeklyScrape', 'runWeeklyScrapeEvents', 'runWeeklyScrapeLongTerm'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (handlers.indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runDailyProgramEmails').timeBased().everyDays(1).atHour(DAILY_HOUR).create();
  ScriptApp.newTrigger('runWeeklyScrapeEvents').timeBased().onWeekDay(SCRAPE_WEEKDAY).atHour(SCRAPE_HOUR).create();
  ScriptApp.newTrigger('runWeeklyScrapeLongTerm').timeBased().onWeekDay(SCRAPE_WEEKDAY).atHour((SCRAPE_HOUR + 1) % 24).create();
  console.log('Triggers installed: daily emails at ' + DAILY_HOUR + ':00, weekly scrape on ' + SCRAPE_WEEKDAY + ' at ' + SCRAPE_HOUR + ':00 and ' + (SCRAPE_HOUR + 1) + ':00');
}

function testDailyEmails() { runDailyProgramEmails(); }
// Two tests: running both at once can pass Apps Script's 6-minute limit
function testWeeklyScrapeEvents() { runWeeklyScrapeEvents(); }
function testWeeklyScrapeLongTerm() { runWeeklyScrapeLongTerm(); }
```

Design rules the triggers depend on, which matter when porting:
1. **Each app endpoint does a bounded amount of work per call** (15 participants, or one catalog type and part) and reports whether more remains.
2. **Endpoints are idempotent.** Re-running the daily job the same day sends nothing twice (`last_email_on`). Re-running a scrape upserts by URL.
3. **`setupProgramTriggers` deletes its own old triggers first**, so running it again never duplicates them.
4. `atHour(h)` fires at a random minute within that hour. The cadence tolerances in §6.3 absorb this.
5. To see what happened, check Apps Script → Executions (logs from `console.log`), `program_email_log`, and `program_settings.last_scrape_result` in the admin.

> GitHub Actions also works as a scheduler for single calls. The repo uses it
> for an unrelated daily reminder (`.github/workflows/daily-reminders.yml`:
> `curl -H "Authorization: Bearer $CRON_SECRET" $APP_URL/api/cron/reminders`).
> Apps Script was chosen for the program because it can loop batches and
> because the mailer lives there anyway.

---

## 9. Matching members to catalog items (`lib/program/matching.ts`)

The scoring is deterministic and explainable, with no LLM involved. The
member's `profile` jsonb holds `business_category, sub_industry, description,
stage, team_size, monthly_revenue, target_customers, growth_goals, challenges,
skills_to_learn, opportunities[] (catalog types wanted), funding
('yes'|'maybe'|'no'), event_format ('both'|'online'|'offline'), city, country,
language`.

```
scoreItem(item, profile):
  event_date or registration_deadline in the past → -∞
  category:   same as profile +4 | item 'general' +1 | other -1
  wanted types: profile.opportunities set → +3 if included, else -3
  investor_event: funding 'yes' +2, 'no' -3
  events: online → +1 (−2 if they want offline only)
          in person in their city/country → +3 (0 if online only)
          in person elsewhere → −4
  community whose location matches their country → +1
  keyword overlap (title/description/tags vs category keywords + profile free text, stop-words removed): +0.6 each, max 5
  event within 21 days +1 · manual (admin-curated) +0.5 · (quality_score − 3) × 0.5

topMatches(items, profile, k, excludeIds):
  drop already-sent ids and scores ≤ 0 (never pad with irrelevant items)
  sort desc; at most ceil(k/2) per type for variety; fill remaining slots if the cap left gaps
```

---

## 10. Weekly catalog scraper (`lib/program/scrape.ts`, about 1,300 lines)

You probably will not copy this file line by line. Copy the **pipeline** and its
safeguards. The main lesson: *never trust a search snippet or an LLM for links
or dates; verify against the live page.*

```
GET/POST /api/program/cron/scrape?type=<catalog type>&part=1&parts=2   (Bearer secret, maxDuration 300)
→ result object, also stored in program_settings.last_scrape_result
```

1. **Build queries** (`buildQueries`). Fixed templates per type that include the
   current month and year, pointed at sites where one URL is one real
   opportunity (Eventbrite, Luma, Meetup, AllEvents for events; F6S and Gust for
   investor programs; HubSpot Academy, Google Skillshop, Microsoft Learn and
   similar for free certified courses). On top of that, queries for the 2 most
   common member locations and the 3 most common categories among active
   members, plus the admin's `extra_queries` (`"course: free excel course"`)
   placed first. At most 16 queries per type. `part i of n` runs every n-th
   query, which gives each call the full page budget.
2. **Search**: Tavily (`TAVILY_PROGRAM_API_KEY`), with LangSearch as a fallback,
   4 in parallel, 20 s timeout. URLs are normalised (tracking params stripped).
   URLs already held as fresh and verified within 6 days skip the pipeline and
   count only as "seen again" (`last_seen_at = now`). Hidden items and past
   events are skipped.
3. **Verify** each page (8 s timeout, browser UA, at most 24 pages per type and
   part). Drop dead links (404/410) and redirects to the homepage. Parse
   schema.org JSON-LD `Event`/`Course` for the real date, status, location and
   price. Collect register/apply/join links. Expand listing pages into up to 5
   events each. Drop listicles and blogs. Check Telegram, Discord and WhatsApp
   invites live with the platform. Detect "sold out / registration closed" text.
4. **Curate with an LLM** (DeepSeek, batches of 8). The model sees the verified
   facts and must choose the registration link *from links that exist on the
   page*. It returns category, audience, description and quality 1–5. Without
   an LLM key, a strict heuristic keeps only items with structured data or a
   verified invite.
5. **Validate in code** (`finalize`). The link must be one we saw. Events need a
   date after today, and structured data wins over the LLM. Drop
   cancelled/ended/past-deadline items, items not aimed at the target audience,
   and quality < 3. Rejection reasons are counted in `result.rejected`.
6. **Store**: dedupe by URL, then by (normalised title + date). Insert new rows
   as `scraped` + `fresh`. On known rows, refresh the facts. A manual row keeps
   the admin's text. Items in `needs_check`/`expired` are revived to `fresh` if
   found again with valid dates. `hidden` items are never revived.
7. **Lifecycle** (`applyLifecycle`, runs on every call). Past `event_date`, or a
   past `registration_deadline` with no event date, → `expired`. A scraped
   `fresh` item whose `last_seen_at` is older than its type's freshness window
   (`catalog_fresh_days`; defaults networking 30, investor 45, course 90,
   trusted-provider course 180, community 60, other 45 days) → `needs_check`.
   Manual items have no window: the admin vouches for them.
8. **Re-check** (only if the call has used < 35 s so far). Up to 15 fresh items
   not verified in 6 days get a live re-check. Alive → `last_seen_at = now`.
   Ended or dead (scraped) → `expired`. Dead (manual) or closed-but-not-an-event
   → `needs_check`.

Always write `status` through one helper so that `is_active` never drifts:

```ts
export function statusFields(status, reason, nowIso = new Date().toISOString()) {
  return { status, is_active: status === 'fresh', status_reason: reason, status_changed_at: nowIso, updated_at: nowIso };
}
```

---

## 11. Member help requests (the "ask us anything" automation)

Member side, `POST /api/program/requests { type: 'helper'|'funding'|'other', details }`:
- The user must have an **active** participant row (otherwise 403).
- `sanitize(type, details)` whitelists and caps the fields per type. helper:
  kind, role, help needed, skills, commitment, work mode, wage range, currency,
  period or "Volunteer / unpaid", start date. funding: type, amount, use of
  funds, traction, equity, deck link. other: kind (help or suggestion), topic,
  subject, message, what they tried, urgency, contact method.
- Pending caps per type: helper 5, funding 5, other 15 (429 with a friendly message).
- Insert the row and respond **immediately**, then send emails inside Next's
  `after()` so the user is not kept waiting:
  - `notifyAdminsOfRequest`: to every user with `role='admin' AND is_active`,
    plus `PROGRAM_ADMIN_EMAILS`, a summary with a deep link `/admin?tab=requests`.
  - `sendRequestReceivedEmail`: a receipt to the member.
- `PATCH { id, action:'withdraw' }` works only while the request is pending.

Admin side, `PATCH /api/admin/requests { id, decision, message?, sendEmail? }`:
- The message falls back to `getDecisionMessages()[type][decision]` (the
  admin's saved overrides merged over the built-in `DEFAULT_DECISION_MESSAGE`).
- The decision email goes out unless `sendEmail === false`. The result is
  stored in `decision_email_sent`, so the admin sees whether it reached the
  member. A withdrawn request cannot be decided.
- The member sees the status and `admin_message` on their page too.

All of these emails use the same `sendProgramEmail` (with failover).

---

## 12. Capstone (completion milestone)

- It unlocks `CAPSTONE_UNLOCK_DAYS = 90` after `subscribed_at`, or earlier when
  the admin sets `capstone_unlocked`.
- `POST /api/program/capstone { action: 'save'|'submit'|'claim', certificates, answers, project }`.
  The questions have stable ids and `minChars`. At least one certificate URL is
  required (https:// is added if missing; non-http values are rejected).
- Status flow: `draft → submitted → claimed` (the admin sees it as "Eligible")
  `→ approved | rejected (needs revision) | fulfilled` (reward granted). The
  member can edit while the status is `draft`, `submitted` or `rejected`.

---

## 13. Member area (`/business-support?tab=…`)

Sections: `start, profile, helpers, investment, ask, emails, capstone`, kept in
one shared constant (`support-sections.ts`) used by both the page and the app
sidebar. It includes aliases for old tab ids, so links in emails sent earlier
keep working. Data comes from `GET /api/program/me` (participant, settings
subset, capstone unlock date, profile completeness). Profile edits go through
`PUT /api/program/me` with per-field length limits.

The marketing page (`/business-program`) reads the price and interval from the
Paddle API (`/prices/{id}`, cached for 1 h), so the shown price never drifts
from what checkout charges. It shows the subscribe button to visitors outside
Indonesia (`x-vercel-ip-country`). Indonesian visitors get an application form
and are enrolled manually from the admin.

---

## 14. Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `PROGRAM_CRON_SECRET` | app + Script B property | Bearer secret for cron and failover endpoints (long random string) |
| `GAS_OTP_URL` | app | Script A deployment used for OTP, password reset and contact emails |
| `GAS_PROGRAM_EMAIL_URLS` | app | Comma-separated Script A deployments (one per Google account) for bulk emails; defaults to `GAS_OTP_URL` |
| `NEXT_PUBLIC_APP_URL` | app | Absolute links in emails, failover self-call |
| `APP_URL` | Script B property | Same base URL, no trailing slash |
| `PROGRAM_ADMIN_EMAILS` | app (optional) | Extra recipients for new-request notifications |
| `PROGRAM_DISCORD_URL` | app (optional) | Fallback when the admin has not set a Discord URL |
| `TAVILY_PROGRAM_API_KEY`, `LANGSEARCH_API_KEY`, `PROGRAM_SEARCH_PROVIDER` | app | Scraper search |
| `DEEPSEEK_KEY` | app (optional) | Scraper curation; the heuristic is used without it |
| `PADDLE_API_KEY`, `PADDLE_ENVIRONMENT`, `NEXT_PUBLIC_PADDLE_PROGRAM_PRICE_ID` | app | Checkout, price display, webhook |
| `SUPABASE_SERVICE_ROLE_KEY` (+ URL) | app | Server-only DB access |
| `API_KEY`, `SENDER_NAME`, `REPLY_TO` | Script A properties | Optional hardening and branding (§8.1) |

---

## 15. Setup order (production)

1. Run the SQL (§2). Promote yourself: `update users set role='admin' where email=…`.
2. Set the app env vars (§14) and deploy.
3. Script A: create, authorize, deploy as a web app ("Execute as me", "Anyone").
   Repeat on more Google accounts for more quota. Put the URLs in
   `GAS_OTP_URL` / `GAS_PROGRAM_EMAIL_URLS` and redeploy the app.
4. Test the mailer: `curl -X POST <exec url> -H 'Content-Type: application/json' -d '{"action":"send_email","to":"you@x.com","subject":"t","htmlBody":"<b>hi</b>","textBody":"hi"}'` → `{"success":true}`.
   Test failover: `curl -H "Authorization: Bearer $SECRET" $APP/api/email-script-management` → `{"scripts":N}`.
5. Script B: set the time zone and the `APP_URL` + `PROGRAM_CRON_SECRET`
   properties, run `setupProgramTriggers`, then run `testDailyEmails` and read
   Executions.
6. In `/admin` → Overview: set the Discord URL and cadence. Add lessons. Click
   **Run catalog scrape now** once. Enroll a test member manually, then use
   **Preview** and **Send now**.
7. Payment provider: the program price must exist in the same environment
   (sandbox vs production) as the API key. Point the webhook at
   `/api/<provider>/webhook`.

---

## 16. Porting checklist (for the Claude in the other project)

1. **Map the nouns.** "Participant" means any member of a paid program, and
   "catalog" means anything you push to members (jobs, deals, events, articles).
   "Lessons" are any drip sequence, and "requests" are any member-to-admin
   ticket. Rename the tables and types accordingly, but keep the columns that
   drive the automation: `last_email_on, emails_sent, lesson_cursor,
   last_lesson_at, last_digest_at, email_opt_out, unsubscribe_token` on the
   member; `status/is_active/last_seen_at/verified_at` on catalog items;
   `catalog_ids` in the email log.
2. **Auth first:** add `role` and `is_active`, make the session lookup reject
   inactive users, write `requireAdmin`, and protect the `/admin` page on the
   server.
3. **Transport second:** deploy Script A, port `email-transport.ts` and
   `/api/email-script-management`, and send one test email.
4. **Daily engine third:** port `buildParticipantEmail` (swap in your copy and
   blocks) and `runDailyProgramEmails`, and expose `/api/<x>/cron/daily` behind
   `isAuthorizedCron`. Keep the "set `last_email_on` even when skipped or
   failed" rule.
5. **Scheduler:** deploy Script B with your paths. Keep the batch-loop
   contract (`remaining`).
6. **Admin tabs:** Overview (settings + run-now buttons + log), Users,
   Members, plus whichever of Requests, Catalog, Lessons and Capstones you
   need. Use the same API conventions (§4).
7. **Enrollment:** call your `enrollMember()` from the payment webhook and from
   the admin's manual-enroll button. Downgrade on cancel. Run the manual-grant
   expiry inside the daily job.
8. **Optional:** the scraper (§10) and matching (§9) if your catalog is not
   hand-curated.
9. If the other project uses a different framework, the same design works with
   any HTTP server. The only Next-specific parts are `after()` (use a
   fire-and-forget promise or a queue instead) and `maxDuration`.

### Gotchas we hit (avoid them)

- **Deploy order:** run the migration before the code that reads the new columns.
- **Apps Script URLs:** "New deployment" creates a *new* URL, while "Manage
  deployments → Edit → New version" keeps it. Use the second, or update the env vars.
- **Apps Script time limits:** about 60 s per `UrlFetchApp` call and 6 min per
  run. That is why the scrape is split by type and part across two triggers,
  and why the re-check step is skipped when a call has used more than 35 s.
- **Quota exhaustion is the normal case**, not an error. The failover sticks
  to the script that last worked, so used-up accounts are not retried for
  every email.
- **Never GET-to-unsubscribe** (link scanners click it).
- **Never let the LLM invent URLs or dates.** Only accept links that were seen
  on the fetched page and dates from structured data.
- **Keep `is_active` derived from `status`** in one helper. Emails read
  `is_active`, and the admin reads `status`.
- **The OTP lives in one script.** Do not rotate OTP sends across mailer deployments.
- Store only the admin's *overrides* of default texts, not full copies. Then
  improving the built-in text still updates every message the admin never changed.

---

## 17. Source map (original repo, `C:\Work\InstructJet\instructjet`)

| Concern | File |
| --- | --- |
| Admin guard | `src/lib/admin.ts` |
| Session lookup (role / is_active) | `src/lib/auth.ts`, `src/lib/session.ts` |
| Admin page + tabs | `src/app/admin/page.tsx`, `src/components/admin/*.tsx` (`AdminDashboard`, `OverviewTab`, `UsersTab`, `ParticipantsTab`, `RequestsTab`, `CapstonesTab`, `CatalogTab`, `LessonsTab`, `ui.tsx`) |
| Admin APIs | `src/app/api/admin/{email,users,participants,participants/send,requests,requests/settings,capstones,catalog,lessons}/route.ts` |
| Program constants and types | `src/lib/program/config.ts` |
| Settings, enrollment, cron auth, premium expiry | `src/lib/program/server.ts` |
| Daily email builder and runner | `src/lib/program/emails.ts` |
| Matching | `src/lib/program/matching.ts` |
| Scraper | `src/lib/program/scrape.ts` |
| Help requests (types, defaults, emails) | `src/lib/program/requests.ts`, `src/lib/program/request-emails.ts`, `src/app/api/program/requests/route.ts` |
| Email transport and failover | `src/lib/email-transport.ts`, `src/app/api/email-script-management/route.ts` |
| Cron endpoints | `src/app/api/program/cron/daily/route.ts`, `src/app/api/program/cron/scrape/route.ts` |
| Member APIs | `src/app/api/program/{me,capstone,unsubscribe,price}/route.ts` |
| Member UI | `src/app/business-support/page.tsx`, `src/components/program/BusinessSupportClient.tsx`, `src/lib/program/support-sections.ts` |
| Payment hook-in | `src/app/api/paddle/webhook/route.ts` (`isProgramSubscription`, `subscription.created/canceled`), `src/app/api/paddle/create-subscription/route.ts`, `src/lib/program/checkout.ts` |
| Apps Script triggers | `google-apps-script/program-triggers.gs` |
| OTP / send_email callers | `src/app/api/auth/{send-otp,verify-otp,forgot-password,reset-password}/route.ts`, `src/app/api/contact/route.ts`, `src/lib/reminders.ts` |
| Migrations | `supabase/migrations/20261107000000_business_program_admin.sql`, `20261119000000_program_requests.sql`, `20261119010000_request_default_messages.sql`, `20261130000000_catalog_verification.sql`, `20261214000000_catalog_status.sql`, `20261215000000_request_type_other.sql` |
| Operator notes (shorter) | `docs/business-support-program.md` |
