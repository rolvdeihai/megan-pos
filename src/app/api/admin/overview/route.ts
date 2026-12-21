// Admin → Ringkasan: headline stats, program settings, run-now, email log.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { clampInt, cleanText, cleanUrl } from '@/lib/program/config';
import { runDailyProgramEmails, type DailyResult } from '@/lib/program/emails';
import { getProgramSettings } from '@/lib/program/server';
import { programEmailUrls } from '@/lib/email-transport';

export const maxDuration = 300;

const count = async (table: string, filter?: (q: any) => any) => {
  let q = supabaseAdmin.from(table).select('id', { count: 'exact', head: true });
  if (filter) q = filter(q);
  const { count: n } = await q;
  return n || 0;
};

export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const [settings, stats, log] = await Promise.all([
    getProgramSettings(),
    Promise.all([
      count('users'),
      count('program_applications', (q) => q.eq('status', 'pending')),
      count('program_applications', (q) => q.eq('status', 'accepted')),
      count('program_participants', (q) => q.eq('status', 'active')),
      count('program_participants', (q) => q.eq('status', 'alumni')),
      count('program_requests', (q) => q.eq('status', 'pending')),
      count('program_catalog', (q) => q.eq('status', 'fresh')),
      count('program_lessons', (q) => q.eq('is_active', true)),
    ]),
    supabaseAdmin
      .from('program_email_log')
      .select('id, email, kind, subject, status, error, sent_at')
      .order('sent_at', { ascending: false })
      .limit(50),
  ]);

  const [users, pendingApplications, awaitingPayment, activeMembers, alumni, pendingRequests, freshCatalog, lessons] = stats;
  return NextResponse.json({
    stats: { users, pendingApplications, awaitingPayment, activeMembers, alumni, pendingRequests, freshCatalog, lessons },
    settings,
    mailers: programEmailUrls().length,
    cronConfigured: Boolean(process.env.PROGRAM_CRON_SECRET),
    log: log.data || [],
  });
}

export async function PUT(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 });

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if ('paused' in body) update.paused = Boolean(body.paused);
  if ('community_url' in body) {
    const url = cleanText(body.community_url, 500) ? cleanUrl(body.community_url) : null;
    if (cleanText(body.community_url, 500) && !url) return NextResponse.json({ error: 'Link komunitas tidak valid' }, { status: 400 });
    update.community_url = url;
  }
  if ('community_intro_emails' in body) update.community_intro_emails = clampInt(body.community_intro_emails, 0, 30, 3);
  if ('lesson_every_days' in body) update.lesson_every_days = clampInt(body.lesson_every_days, 1, 60, 2);
  if ('digest_every_days' in body) update.digest_every_days = clampInt(body.digest_every_days, 1, 60, 7);
  if ('top_k' in body) update.top_k = clampInt(body.top_k, 1, 15, 5);
  if ('membership_days' in body) update.membership_days = clampInt(body.membership_days, 7, 730, 90);
  if ('price_idr' in body) update.price_idr = clampInt(body.price_idr, 0, 100_000_000, 149000);
  if ('payment_instructions' in body) update.payment_instructions = cleanText(body.payment_instructions, 2000) || null;

  const { data, error } = await supabaseAdmin.from('program_settings').update(update).eq('id', 1).select('*').single();
  if (error) return dbError(error);
  return NextResponse.json({ settings: data });
}

/** { action: 'send_daily' }: run today's batches now, for up to 240 s. */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  if (body?.action !== 'send_daily') return NextResponse.json({ error: 'Aksi tidak dikenal' }, { status: 400 });

  const started = Date.now();
  const totals = { batches: 0, sent: 0, failed: 0, skipped: 0, paused: false, remaining: 0 as 0 | 1 };
  try {
    while (Date.now() - started < 240_000) {
      const r: DailyResult = await runDailyProgramEmails(15);
      totals.batches += 1;
      totals.sent += r.sent;
      totals.failed += r.failed;
      totals.skipped += r.skipped;
      totals.paused = r.paused;
      totals.remaining = r.remaining;
      if (r.paused || !r.remaining) break;
    }
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message || 'Gagal menjalankan email harian', totals }, { status: 500 });
  }
  return NextResponse.json({ totals });
}
