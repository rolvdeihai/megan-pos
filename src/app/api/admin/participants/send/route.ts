// Admin → Anggota → preview the next email / send it now / email history.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { buildParticipantEmail, loadContext, sendToParticipant } from '@/lib/program/emails';
import type { Participant } from '@/lib/program/server';

async function loadParticipant(id: string) {
  const { data, error } = await supabaseAdmin.from('program_participants').select('*').eq('id', id).maybeSingle();
  return { participant: data as Participant | null, error };
}

/** GET ?id= → { preview: {subject, htmlBody} | null, log } */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const id = request.nextUrl.searchParams.get('id') || '';
  const { participant, error } = await loadParticipant(id);
  if (error) return dbError(error);
  if (!participant) return NextResponse.json({ error: 'Anggota tidak ditemukan' }, { status: 404 });

  const [ctx, log] = await Promise.all([
    loadContext(),
    supabaseAdmin
      .from('program_email_log')
      .select('id, kind, subject, status, error, sent_at, catalog_ids')
      .eq('participant_id', id)
      .order('sent_at', { ascending: false })
      .limit(50),
  ]);
  const sentIds = new Set((log.data || []).filter((r) => r.status === 'sent').flatMap((r) => (r.catalog_ids as string[]) || []));
  const built = buildParticipantEmail(participant, ctx, sentIds, true);
  return NextResponse.json({
    preview: built ? { subject: built.subject, htmlBody: built.htmlBody } : null,
    log: log.data || [],
  });
}

/** POST { id } → send the next email now (ignores today's lock). */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  const { participant, error } = await loadParticipant(typeof body?.id === 'string' ? body.id : '');
  if (error) return dbError(error);
  if (!participant) return NextResponse.json({ error: 'Anggota tidak ditemukan' }, { status: 404 });

  const result = await sendToParticipant(participant, await loadContext(), 'manual');
  if (result.outcome === 'failed') return NextResponse.json({ error: result.error || 'Gagal mengirim' }, { status: 502 });
  return NextResponse.json({ outcome: result.outcome });
}
