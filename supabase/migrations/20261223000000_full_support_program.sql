-- Full Support Program: applications, members, admin panel, daily emails.
--
-- Run BEFORE deploying the code that reads it (login reads users.role /
-- users.is_active). Every program table has RLS on and no policies: only
-- server routes (service role) touch them.
--
-- Make yourself admin afterwards:
--   update public.users set role = 'admin' where email = 'you@example.com';

begin;

-- ─── Users: admin role + deactivation ──────────────────────────────────────
alter table public.users
  add column if not exists role text not null default 'user',
  add column if not exists is_active boolean not null default true;
alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check check (role in ('user', 'admin'));

-- The browser may read its own role/is_active (RLS already limits it to its row)
grant select (role, is_active) on public.users to authenticated;

-- ─── Applications from the landing page (/full-support-program) ────────────
create table if not exists public.program_applications (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'enrolled')),
  name text not null,
  business_name text not null,
  email text not null,
  whatsapp text not null,
  city text,
  instagram text,
  referred_by text,
  answers jsonb not null default '{}'::jsonb,       -- type, stage, omzet, pain[], plan, model, goal
  recommended text[] not null default '{}',          -- top services from the quiz
  readiness smallint,                                -- 0..11 investment readiness signal
  admin_notes text,
  decision_message text,
  decision_email_sent boolean,
  reviewed_at timestamptz,
  reviewed_by uuid references public.users(id) on delete set null,
  user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists program_applications_status_idx on public.program_applications (status, created_at desc);
create index if not exists program_applications_email_idx on public.program_applications (lower(email));

-- ─── Members (one row per email; linked to a JetNote account once it exists) ─
create table if not exists public.program_participants (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  user_id uuid unique references public.users(id) on delete set null,
  application_id uuid references public.program_applications(id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'paused', 'alumni', 'canceled', 'deactivated')),
  source text not null default 'manual' check (source in ('manual', 'application')),
  paid_at timestamptz,
  payment_note text,
  subscribed_at timestamptz not null default now(),
  expires_at timestamptz,                             -- end of the paid 3 months; then alumni
  profile jsonb not null default '{}'::jsonb,
  profile_completed_at timestamptz,
  -- email state machine
  emails_sent integer not null default 0,
  last_email_on date,                                 -- one email per UTC day
  last_lesson_at timestamptz,
  last_digest_at timestamptz,
  lesson_cursor integer not null default 0,
  email_opt_out boolean not null default false,
  unsubscribe_token uuid not null default gen_random_uuid(),
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists program_participants_email_key on public.program_participants (lower(email));
create index if not exists program_participants_due_idx on public.program_participants (status, last_email_on);

-- ─── Catalog: bazar, investor events, classes, communities ─────────────────
create table if not exists public.program_catalog (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('bazaar', 'investor_event', 'course', 'community', 'other')),
  title text not null,
  description text,
  url text not null unique,
  category text not null default 'general',          -- business type or 'general'
  location text,
  is_online boolean not null default false,
  event_date date,
  registration_deadline date,
  provider text,
  is_free boolean not null default true,
  status text not null default 'fresh' check (status in ('fresh', 'expired', 'hidden')),
  status_changed_at timestamptz,
  is_active boolean not null default true,           -- ALWAYS = (status = 'fresh')
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists program_catalog_status_idx on public.program_catalog (status, type);

-- ─── Lessons (Kelas praktis F&B), sent in rotation ─────────────────────────
create table if not exists public.program_lessons (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  summary text,
  body text,
  url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── Every program email sent ──────────────────────────────────────────────
create table if not exists public.program_email_log (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid references public.program_participants(id) on delete cascade,
  email text not null,
  kind text not null default 'daily' check (kind in ('daily', 'manual', 'notice')),
  subject text not null,
  lesson_id uuid references public.program_lessons(id) on delete set null,
  catalog_ids uuid[] not null default '{}',
  status text not null check (status in ('sent', 'failed')),
  error text,
  sent_at timestamptz not null default now()
);
create index if not exists program_email_log_participant_idx on public.program_email_log (participant_id, sent_at desc);

-- ─── Singleton settings ────────────────────────────────────────────────────
create table if not exists public.program_settings (
  id integer primary key default 1 check (id = 1),
  paused boolean not null default false,                -- kill switch for daily emails
  community_url text,                                    -- WhatsApp group / community link
  community_intro_emails integer not null default 3,
  lesson_every_days integer not null default 2,
  digest_every_days integer not null default 7,
  top_k integer not null default 5,
  membership_days integer not null default 90,
  price_idr integer not null default 149000,
  payment_instructions text,                             -- shown in the acceptance email
  request_messages jsonb not null default '{}'::jsonb,   -- overrides of default decision texts
  last_daily_run_at timestamptz,
  last_daily_result jsonb,
  updated_at timestamptz not null default now()
);
insert into public.program_settings (id) values (1) on conflict (id) do nothing;

-- ─── Help requests from members ────────────────────────────────────────────
create table if not exists public.program_requests (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null references public.program_participants(id) on delete cascade,
  type text not null check (type in ('hiring', 'promo', 'funding', 'other')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  details jsonb not null default '{}'::jsonb,
  admin_message text,
  reviewed_at timestamptz,
  reviewed_by uuid references public.users(id) on delete set null,
  decision_email_sent boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists program_requests_status_idx on public.program_requests (status, created_at desc);
create index if not exists program_requests_participant_idx on public.program_requests (participant_id, created_at desc);

-- ─── Lock down: server (service role) only ─────────────────────────────────
alter table public.program_applications enable row level security;
alter table public.program_participants enable row level security;
alter table public.program_catalog      enable row level security;
alter table public.program_lessons      enable row level security;
alter table public.program_email_log    enable row level security;
alter table public.program_settings     enable row level security;
alter table public.program_requests     enable row level security;

revoke all on public.program_applications, public.program_participants, public.program_catalog,
  public.program_lessons, public.program_email_log, public.program_settings, public.program_requests
  from anon, authenticated;

commit;
