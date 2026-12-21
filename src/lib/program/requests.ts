// Member help requests: field whitelists, default decision texts, emails.
import { appUrl } from '@/lib/email-transport';
import {
  DEFAULT_DECISION_MESSAGES,
  REQUEST_TYPE_LABELS,
  cleanText,
  cleanUrl,
  type RequestDecision,
  type RequestType,
} from '@/lib/program/config';
import { button, paragraph, quote } from '@/lib/program/email-layout';
import { sendNotice } from '@/lib/program/emails';
import { getProgramSettings, programAdminEmails } from '@/lib/program/server';

import { REQUEST_FIELDS } from '@/lib/program/request-fields';
export { REQUEST_FIELDS };

export function sanitizeRequest(type: RequestType, details: unknown): { details: Record<string, string>; error?: string } {
  const src = (details && typeof details === 'object' ? details : {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const f of REQUEST_FIELDS[type]) {
    let v = cleanText(src[f.key], f.max);
    if (v && f.url) {
      const u = cleanUrl(v);
      if (!u) return { details: out, error: `${f.label}: link tidak valid` };
      v = u;
    }
    if (v && f.options && !f.options.includes(v)) v = '';
    if (!v && f.required) return { details: out, error: `${f.label} wajib diisi` };
    if (v) out[f.key] = v;
  }
  return { details: out };
}

export function requestSummaryLines(type: RequestType, details: Record<string, unknown>): string[] {
  return REQUEST_FIELDS[type]
    .filter((f) => details[f.key])
    .map((f) => `${f.label}: ${String(details[f.key])}`);
}

/** Built-in texts with the admin's overrides on top (only overrides are stored). */
export async function getDecisionMessages(): Promise<Record<RequestType, Record<RequestDecision, string>>> {
  const settings = await getProgramSettings();
  const overrides = (settings.request_messages || {}) as Record<string, Record<string, string>>;
  const merged = {} as Record<RequestType, Record<RequestDecision, string>>;
  for (const type of Object.keys(DEFAULT_DECISION_MESSAGES) as RequestType[]) {
    merged[type] = {
      approved: overrides[type]?.approved || DEFAULT_DECISION_MESSAGES[type].approved,
      rejected: overrides[type]?.rejected || DEFAULT_DECISION_MESSAGES[type].rejected,
    };
  }
  return merged;
}

export async function notifyAdminsOfRequest(opts: {
  type: RequestType;
  details: Record<string, unknown>;
  memberEmail: string;
  businessName: string;
}) {
  const admins = await programAdminEmails();
  const link = `${appUrl()}/admin?tab=requests`;
  await Promise.all(
    admins.map((to) =>
      sendNotice({
        to,
        subject: `[Full Support] ${REQUEST_TYPE_LABELS[opts.type]}: ${opts.businessName || opts.memberEmail}`,
        greeting: 'Halo tim,',
        blocks: [
          paragraph(`Permintaan baru dari ${opts.businessName || opts.memberEmail} (${opts.memberEmail}).`),
          quote(requestSummaryLines(opts.type, opts.details).join('\n')),
          button('Tinjau di admin', link),
        ],
      })
    )
  );
}

export async function sendRequestReceipt(opts: { to: string; participantId: string; type: RequestType }) {
  await sendNotice({
    to: opts.to,
    participantId: opts.participantId,
    subject: `Permintaan diterima: ${REQUEST_TYPE_LABELS[opts.type]}`,
    greeting: 'Halo!',
    blocks: [
      paragraph(`Permintaan "${REQUEST_TYPE_LABELS[opts.type]}" Anda sudah kami terima. Tim kami akan meninjau dan membalas lewat email ini, biasanya dalam 3 hari kerja.`),
      button('Lihat status permintaan', `${appUrl()}/dashboard/support?tab=requests`),
    ],
  });
}

export async function sendRequestDecision(opts: {
  to: string;
  participantId: string;
  type: RequestType;
  decision: RequestDecision;
  message: string;
}): Promise<boolean> {
  const approved = opts.decision === 'approved';
  return sendNotice({
    to: opts.to,
    participantId: opts.participantId,
    subject: `${approved ? 'Disetujui' : 'Belum bisa diproses'}: ${REQUEST_TYPE_LABELS[opts.type]}`,
    greeting: 'Halo!',
    blocks: [
      paragraph(`Kabar untuk permintaan "${REQUEST_TYPE_LABELS[opts.type]}" Anda:`),
      quote(opts.message),
      button('Buka area anggota', `${appUrl()}/dashboard/support?tab=requests`),
    ],
  });
}
