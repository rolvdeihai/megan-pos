// Program email transport: Google Apps Script mailer deployments with failover.
// Each Apps Script deployment sends from one Google account (about 100/day on
// a free account). Several deployments multiply that quota. The transport keeps
// using the deployment that last worked and moves on when one runs out.
//
// Contract (docs/google-apps-script/Code.gs, type "program_email"):
//   POST {type:'program_email', apiKey?, email, subject, htmlBody, textBody}
//   → {success: boolean, error?: string}   (always HTTP 200 from Apps Script)

export interface EmailPayload {
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
}

export interface Attempt {
  script: number;
  error: string;
}

export interface SendResult {
  ok: boolean;
  script: number | null;
  attempts: Attempt[];
}

export function programEmailUrls(): string[] {
  const raw =
    process.env.GAS_PROGRAM_EMAIL_URLS ||
    process.env.GOOGLE_APPS_SCRIPT_EMAIL_URL ||
    process.env.NEXT_PUBLIC_GOOGLE_APPS_SCRIPT_EMAIL_URL ||
    '';
  return [...new Set(raw.split(/[\s,]+/).map((u) => u.trim()).filter((u) => /^https:\/\//.test(u)))];
}

type OneResult = { ok: true } | { ok: false; error: string; transient: boolean };

async function sendVia(url: string, p: EmailPayload): Promise<OneResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'program_email',
        apiKey: process.env.GAS_API_KEY || undefined,
        email: p.to,
        subject: p.subject,
        htmlBody: p.htmlBody,
        textBody: p.textBody,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) return { ok: true };
    return { ok: false, error: String(data.error || data.message || `HTTP ${res.status}`), transient: res.status >= 500 };
  } catch (err) {
    return { ok: false, error: (err as Error).message, transient: true };
  }
}

// Per server instance; a random start spreads load across deployments.
let current = Math.floor(Math.random() * 1000);

/** Current deployment first, then every other one; network/5xx failures get one more pass. */
export async function sendProgramEmail(p: EmailPayload): Promise<SendResult> {
  const urls = programEmailUrls();
  if (!urls.length) {
    return { ok: false, script: null, attempts: [{ script: 0, error: 'GAS_PROGRAM_EMAIL_URLS is not configured' }] };
  }
  const start = current % urls.length;
  const order = urls.map((_, i) => (start + i) % urls.length);
  const attempts: Attempt[] = [];
  const retry: number[] = [];

  for (const pass of [order, retry]) {
    for (const i of pass) {
      const r = await sendVia(urls[i], p);
      if (r.ok) {
        current = i; // stick to the deployment that still has quota
        return { ok: true, script: i + 1, attempts };
      }
      attempts.push({ script: i + 1, error: r.error });
      if (pass === order && r.transient) retry.push(i);
    }
  }
  console.error(`[program-email] every deployment failed for ${p.to}`, attempts);
  return { ok: false, script: null, attempts };
}

export const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export const appUrl = () =>
  (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://www.jetnote.id').replace(/\/$/, '');
