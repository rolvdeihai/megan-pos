// Daily program emails: at most one email per member per day, only when
// something is due. Safe to call many times; resumable after timeouts.
import { supabaseAdmin } from '@/lib/supabase-admin';
import { sendProgramEmail, appUrl } from '@/lib/email-transport';
import { CATALOG_TYPE_LABELS, profileMissing, type ParticipantProfile } from '@/lib/program/config';
import { topMatches, type CatalogItem } from '@/lib/program/matching';
import { button, card, heading, paragraph, renderEmail, type EmailBlock } from '@/lib/program/email-layout';
import { expireCatalog, expireMemberships, getProgramSettings, type Participant, type ProgramSettings } from '@/lib/program/server';

export type Lesson = { id: string; title: string; summary: string | null; body: string | null; url: string | null; sort_order: number };

type Ctx = { settings: ProgramSettings; lessons: Lesson[]; catalog: CatalogItem[] };

const daysSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : Infinity);
const todayUtc = () => new Date().toISOString().slice(0, 10);

const formatDate = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';

export async function loadContext(): Promise<Ctx> {
  const [settings, lessons, catalog] = await Promise.all([
    getProgramSettings(),
    supabaseAdmin.from('program_lessons').select('id, title, summary, body, url, sort_order').eq('is_active', true).order('sort_order').order('created_at'),
    supabaseAdmin.from('program_catalog').select('*').eq('is_active', true),
  ]);
  return { settings, lessons: (lessons.data || []) as Lesson[], catalog: (catalog.data || []) as CatalogItem[] };
}

export type BuiltEmail = {
  subject: string;
  htmlBody: string;
  textBody: string;
  lessonId: string | null;
  catalogIds: string[];
  includedDigest: boolean;
};

/** null = nothing is due for this member today. `force` (manual send) always includes a lesson. */
export function buildParticipantEmail(p: Participant, ctx: Ctx, sentIds: Set<string>, force = false): BuiltEmail | null {
  const profile = (p.profile || {}) as ParticipantProfile;
  const first = p.emails_sent === 0;
  const base = appUrl();
  const blocks: EmailBlock[] = [];
  let subject = '';

  if (first) {
    subject = 'Selamat datang di Full Support Program';
    blocks.push(
      paragraph('Selamat bergabung! Mulai hari ini tim JetNote ikut membantu usaha Anda: info bazar dan event investor, promosi bareng anggota, bantuan cari karyawan, dan kelas praktis F&B.'),
      paragraph('Email dari kami kadang masuk ke folder Spam atau Promosi. Tandai sebagai "Bukan spam" supaya info bazar dan event tidak terlewat.'),
      paragraph('Butuh sesuatu? Ajukan lewat area anggota: cari karyawan, ikut promosi bareng, jalur investasi, atau tanya apa saja.'),
      button('Buka area anggota', `${base}/dashboard/support`)
    );
  }

  const missing = profileMissing(profile);
  if (missing.length) {
    blocks.push(
      heading('Lengkapi profil usaha Anda'),
      paragraph('Profil yang lengkap membuat info bazar, event, dan pasangan promosi yang kami kirim lebih cocok untuk usaha Anda.'),
      button('Lengkapi profil', `${base}/dashboard/support?tab=profile`)
    );
  }

  const communityUrl = ctx.settings.community_url || process.env.PROGRAM_COMMUNITY_URL || '';
  const includeCommunity = Boolean(communityUrl) && p.emails_sent < ctx.settings.community_intro_emails;
  if (includeCommunity) {
    blocks.push(
      heading('Gabung komunitas anggota'),
      paragraph('Tempat bertanya soal supplier, harga sewa, karyawan, sampai izin usaha. Dijawab oleh sesama pemilik usaha.'),
      button('Gabung komunitas', communityUrl)
    );
  }

  let lesson: Lesson | null = null;
  if (ctx.lessons.length && (first || force || daysSince(p.last_lesson_at) >= ctx.settings.lesson_every_days - 0.1)) {
    lesson = ctx.lessons[p.lesson_cursor % ctx.lessons.length];
    blocks.push(heading(`Kelas: ${lesson.title}`));
    if (lesson.summary) blocks.push(paragraph(lesson.summary));
    if (lesson.body) for (const para of lesson.body.split(/\n{2,}/).slice(0, 8)) blocks.push(paragraph(para.trim()));
    if (lesson.url) blocks.push(button('Buka materi lengkap', lesson.url));
  }

  let picks: CatalogItem[] = [];
  if (first || daysSince(p.last_digest_at) >= ctx.settings.digest_every_days - 0.25) {
    picks = topMatches(ctx.catalog, profile, ctx.settings.top_k, sentIds);
    if (picks.length) {
      blocks.push(heading('Peluang minggu ini untuk usaha Anda'));
      for (const item of picks) {
        const when = item.event_date ? formatDate(item.event_date) : item.registration_deadline ? `Daftar sebelum ${formatDate(item.registration_deadline)}` : '';
        const where = item.is_online ? 'Online' : item.location || '';
        blocks.push(
          card(item.title, [[CATALOG_TYPE_LABELS[item.type], when, where, item.is_free ? 'Gratis' : ''].filter(Boolean).join(' · '), item.description || ''], item.url)
        );
      }
    }
  }

  const hasContent = first || lesson || picks.length || (force && blocks.length);
  if (!hasContent) return null;

  if (!subject) {
    if (picks.length) subject = `${picks.length} peluang dipilih untuk usaha Anda minggu ini`;
    else if (lesson) subject = `Kelas: ${lesson.title}`;
    else if (includeCommunity) subject = 'Gabung komunitas anggota Full Support';
    else subject = 'Kabar dari Full Support Program';
  }

  const name = String(profile.business_name || '').trim();
  const { htmlBody, textBody } = renderEmail({
    preheader: subject,
    greeting: name ? `Halo, tim ${name}!` : 'Halo!',
    blocks,
    unsubscribeToken: p.unsubscribe_token,
  });
  return { subject, htmlBody, textBody, lessonId: lesson?.id ?? null, catalogIds: picks.map((i) => i.id), includedDigest: picks.length > 0 };
}

async function sentCatalogIds(participantId: string): Promise<Set<string>> {
  const { data } = await supabaseAdmin
    .from('program_email_log')
    .select('catalog_ids')
    .eq('participant_id', participantId)
    .eq('status', 'sent');
  return new Set((data || []).flatMap((r) => (r.catalog_ids as string[]) || []));
}

export type SendOutcome = 'sent' | 'failed' | 'skipped';

export async function sendToParticipant(p: Participant, ctx: Ctx, kind: 'daily' | 'manual'): Promise<{ outcome: SendOutcome; error?: string }> {
  const today = todayUtc();
  const built = buildParticipantEmail(p, ctx, await sentCatalogIds(p.id), kind === 'manual');

  if (!built) {
    // Mark the day as handled, or the batch loop would never advance.
    await supabaseAdmin.from('program_participants').update({ last_email_on: today }).eq('id', p.id);
    return { outcome: 'skipped' };
  }

  const result = await sendProgramEmail({ to: p.email, subject: built.subject, htmlBody: built.htmlBody, textBody: built.textBody });
  const error = result.ok ? null : result.attempts.map((a) => `#${a.script}: ${a.error}`).join('; ').slice(0, 1000);

  await supabaseAdmin.from('program_email_log').insert({
    participant_id: p.id,
    email: p.email,
    kind,
    subject: built.subject,
    lesson_id: built.lessonId,
    catalog_ids: result.ok ? built.catalogIds : [],
    status: result.ok ? 'sent' : 'failed',
    error,
  });

  // Set even on failure, so a broken mailer cannot cause a retry storm.
  const update: Record<string, unknown> = { last_email_on: today, updated_at: new Date().toISOString() };
  if (result.ok) {
    update.emails_sent = p.emails_sent + 1;
    if (built.lessonId) {
      update.lesson_cursor = p.lesson_cursor + 1;
      update.last_lesson_at = new Date().toISOString();
    }
    if (built.includedDigest) update.last_digest_at = new Date().toISOString();
  }
  await supabaseAdmin.from('program_participants').update(update).eq('id', p.id);
  return result.ok ? { outcome: 'sent' } : { outcome: 'failed', error: error || 'send failed' };
}

export type DailyResult = {
  paused: boolean;
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
  remaining: 0 | 1;
  expiredMembers: number;
  expiredCatalog: number;
};

/** One bounded batch. Callers loop while `remaining` is 1. */
export async function runDailyProgramEmails(limit = 15): Promise<DailyResult> {
  const [expiredMembers, expiredCatalog] = await Promise.all([expireMemberships(), expireCatalog()]);
  const ctx = await loadContext();
  const empty = { processed: 0, sent: 0, failed: 0, skipped: 0, remaining: 0 as const, expiredMembers, expiredCatalog };
  if (ctx.settings.paused) return { paused: true, ...empty };

  const today = todayUtc();
  const { data, error } = await supabaseAdmin
    .from('program_participants')
    .select('*')
    .eq('status', 'active')
    .eq('email_opt_out', false)
    .or(`last_email_on.is.null,last_email_on.lt.${today}`)
    .order('created_at')
    .limit(limit + 1);
  if (error) throw error;

  const due = (data || []) as Participant[];
  const batch = due.slice(0, limit);
  const counts = { sent: 0, failed: 0, skipped: 0 };

  // Deactivated JetNote accounts get nothing
  const userIds = batch.map((p) => p.user_id).filter(Boolean) as string[];
  const inactive = new Set<string>();
  if (userIds.length) {
    const { data: users } = await supabaseAdmin.from('users').select('id, is_active').in('id', userIds);
    for (const u of users || []) if (u.is_active === false) inactive.add(u.id);
  }

  for (let i = 0; i < batch.length; i += 4) {
    const outcomes = await Promise.all(
      batch.slice(i, i + 4).map(async (p) => {
        if (p.user_id && inactive.has(p.user_id)) {
          await supabaseAdmin.from('program_participants').update({ last_email_on: today }).eq('id', p.id);
          return 'skipped' as const;
        }
        try {
          return (await sendToParticipant(p, ctx, 'daily')).outcome;
        } catch (err) {
          console.error('[program] daily send', p.id, err);
          await supabaseAdmin.from('program_participants').update({ last_email_on: today }).eq('id', p.id);
          return 'failed' as const;
        }
      })
    );
    for (const o of outcomes) counts[o] += 1;
  }

  const result: DailyResult = {
    paused: false,
    processed: batch.length,
    ...counts,
    remaining: due.length > limit ? 1 : 0,
    expiredMembers,
    expiredCatalog,
  };
  await supabaseAdmin
    .from('program_settings')
    .update({ last_daily_run_at: new Date().toISOString(), last_daily_result: result })
    .eq('id', 1);
  return result;
}

/** Send a one-off notice (decisions, receipts) to any address, logged when it belongs to a member. */
export async function sendNotice(opts: {
  to: string;
  subject: string;
  greeting: string;
  blocks: EmailBlock[];
  participantId?: string | null;
}): Promise<boolean> {
  const { htmlBody, textBody } = renderEmail({ preheader: opts.subject, greeting: opts.greeting, blocks: opts.blocks });
  const result = await sendProgramEmail({ to: opts.to, subject: opts.subject, htmlBody, textBody });
  if (opts.participantId) {
    await supabaseAdmin.from('program_email_log').insert({
      participant_id: opts.participantId,
      email: opts.to,
      kind: 'notice',
      subject: opts.subject,
      status: result.ok ? 'sent' : 'failed',
      error: result.ok ? null : result.attempts.map((a) => a.error).join('; ').slice(0, 1000),
    });
  }
  return result.ok;
}
