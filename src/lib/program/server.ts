// Full Support Program: server-only helpers (service role).
import type { NextRequest } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase-admin';
import type { CatalogStatus, ParticipantStatus } from '@/lib/program/config';

export type ProgramSettings = {
  id: number;
  paused: boolean;
  community_url: string | null;
  community_intro_emails: number;
  lesson_every_days: number;
  digest_every_days: number;
  top_k: number;
  membership_days: number;
  price_idr: number;
  payment_instructions: string | null;
  request_messages: Record<string, Record<string, string>>;
  last_daily_run_at: string | null;
  last_daily_result: unknown;
  updated_at: string;
};

export type Participant = {
  id: string;
  email: string;
  user_id: string | null;
  application_id: string | null;
  status: ParticipantStatus;
  source: 'manual' | 'application';
  paid_at: string | null;
  payment_note: string | null;
  subscribed_at: string;
  expires_at: string | null;
  profile: Record<string, unknown>;
  profile_completed_at: string | null;
  emails_sent: number;
  last_email_on: string | null;
  last_lesson_at: string | null;
  last_digest_at: string | null;
  lesson_cursor: number;
  email_opt_out: boolean;
  unsubscribe_token: string;
  admin_notes: string | null;
  created_at: string;
  updated_at: string;
};

export async function getProgramSettings(): Promise<ProgramSettings> {
  const { data, error } = await supabaseAdmin.from('program_settings').select('*').eq('id', 1).maybeSingle();
  if (error) throw error;
  if (data) return data as ProgramSettings;
  const { data: created, error: insertError } = await supabaseAdmin
    .from('program_settings')
    .insert({ id: 1 })
    .select('*')
    .single();
  if (insertError) throw insertError;
  return created as ProgramSettings;
}

/** Server-to-server auth for the Apps Script triggers: Bearer PROGRAM_CRON_SECRET. */
export function isAuthorizedCron(request: NextRequest): boolean {
  const secret = process.env.PROGRAM_CRON_SECRET;
  if (!secret) return false; // not configured → always refuse
  const given = request.headers.get('authorization') || '';
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Case-insensitive exact match for .ilike(): escape the LIKE wildcards. */
export const ilikeExact = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Idempotent enrollment, keyed by email. An existing row is reactivated and
 * keeps its profile and history. The membership runs `membership_days` from
 * now (or from the later of now and the current expiry, when renewing).
 */
export async function enrollParticipant(opts: {
  email: string;
  source: 'manual' | 'application';
  applicationId?: string | null;
  paidAt?: string | null;
  paymentNote?: string | null;
  profile?: Record<string, unknown>;
}): Promise<Participant> {
  const email = normalizeEmail(opts.email);
  const settings = await getProgramSettings();
  const now = new Date();

  const { data: account } = await supabaseAdmin.from('users').select('id').ilike('email', ilikeExact(email)).maybeSingle();
  const { data: existing } = await supabaseAdmin
    .from('program_participants')
    .select('*')
    .ilike('email', ilikeExact(email))
    .maybeSingle();

  const base = existing?.expires_at && new Date(existing.expires_at) > now ? new Date(existing.expires_at) : now;
  const expiresAt = new Date(base.getTime() + settings.membership_days * 86_400_000).toISOString();

  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('program_participants')
      .update({
        status: 'active',
        expires_at: expiresAt,
        paid_at: opts.paidAt ?? existing.paid_at,
        payment_note: opts.paymentNote ?? existing.payment_note,
        application_id: opts.applicationId ?? existing.application_id,
        user_id: existing.user_id ?? account?.id ?? null,
        profile: { ...(opts.profile || {}), ...(existing.profile || {}) },
        updated_at: now.toISOString(),
      })
      .eq('id', existing.id)
      .select('*')
      .single();
    if (error) throw error;
    return data as Participant;
  }

  const { data, error } = await supabaseAdmin
    .from('program_participants')
    .insert({
      email,
      user_id: account?.id ?? null,
      application_id: opts.applicationId ?? null,
      source: opts.source,
      status: 'active',
      paid_at: opts.paidAt ?? null,
      payment_note: opts.paymentNote ?? null,
      subscribed_at: now.toISOString(),
      expires_at: expiresAt,
      profile: opts.profile || {},
    })
    .select('*')
    .single();
  if (error) throw error;
  return data as Participant;
}

/**
 * The member row for a JetNote owner account. Members are enrolled by email,
 * possibly before they have an account, so the row is linked on first sight.
 */
export async function getParticipantForUser(user: { id: string; email?: string | null }): Promise<Participant | null> {
  const { data: linked } = await supabaseAdmin
    .from('program_participants')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();
  if (linked) return linked as Participant;
  if (!user.email) return null;

  const { data: byEmail } = await supabaseAdmin
    .from('program_participants')
    .select('*')
    .ilike('email', ilikeExact(normalizeEmail(user.email)))
    .is('user_id', null)
    .maybeSingle();
  if (!byEmail) return null;

  const { data: updated } = await supabaseAdmin
    .from('program_participants')
    .update({ user_id: user.id, updated_at: new Date().toISOString() })
    .eq('id', byEmail.id)
    .is('user_id', null)
    .select('*')
    .maybeSingle();
  return (updated || { ...byEmail, user_id: user.id }) as Participant;
}

/** Paid period over → alumni (they keep the community and the member area). */
export async function expireMemberships(): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from('program_participants')
    .update({ status: 'alumni', updated_at: new Date().toISOString() })
    .eq('status', 'active')
    .lt('expires_at', new Date().toISOString())
    .select('id');
  if (error) {
    console.error('[program] expireMemberships', error);
    return 0;
  }
  return data?.length || 0;
}

/** Past events / deadlines leave the email pool. */
export async function expireCatalog(): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const fields = catalogStatusFields('expired');
  const [a, b] = await Promise.all([
    supabaseAdmin.from('program_catalog').update(fields).eq('status', 'fresh').lt('event_date', today).select('id'),
    supabaseAdmin
      .from('program_catalog')
      .update(fields)
      .eq('status', 'fresh')
      .is('event_date', null)
      .lt('registration_deadline', today)
      .select('id'),
  ]);
  return (a.data?.length || 0) + (b.data?.length || 0);
}

/** Always write catalog status through here so is_active never drifts. */
export function catalogStatusFields(status: CatalogStatus, nowIso = new Date().toISOString()) {
  return { status, is_active: status === 'fresh', status_changed_at: nowIso, updated_at: nowIso };
}

/** Admin users plus PROGRAM_ADMIN_EMAILS: who hears about new applications and requests. */
export async function programAdminEmails(): Promise<string[]> {
  const { data } = await supabaseAdmin.from('users').select('email').eq('role', 'admin').eq('is_active', true);
  const extra = (process.env.PROGRAM_ADMIN_EMAILS || '').split(/[\s,]+/).filter(Boolean);
  return [...new Set([...(data || []).map((u) => u.email as string), ...extra].map((e) => e.trim().toLowerCase()).filter(Boolean))];
}
