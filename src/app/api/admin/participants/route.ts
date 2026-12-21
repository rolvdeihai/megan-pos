// Admin → Anggota: list, manual enroll by email, edit, remove.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { appUrl } from '@/lib/email-transport';
import { clampInt, cleanText, isEmail, profileMissing, type ParticipantProfile } from '@/lib/program/config';
import { button, paragraph } from '@/lib/program/email-layout';
import { sendNotice } from '@/lib/program/emails';
import { enrollParticipant } from '@/lib/program/server';

const STATUSES = ['active', 'paused', 'alumni', 'canceled', 'deactivated'];

export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const status = request.nextUrl.searchParams.get('status') || '';
  const q = cleanText(request.nextUrl.searchParams.get('q'), 80).replace(/[%,()]/g, ' ');

  let query = supabaseAdmin
    .from('program_participants')
    .select('*, users(id, full_name, restaurant_name, restaurant_slug, is_active)')
    .order('created_at', { ascending: false })
    .limit(300);
  if (STATUSES.includes(status)) query = query.eq('status', status);
  if (q) query = query.ilike('email', `%${q}%`);
  const { data, error } = await query;
  if (error) return dbError(error);

  const ids = (data || []).map((p) => p.id);
  const pending = new Map<string, number>();
  if (ids.length) {
    const { data: reqs } = await supabaseAdmin.from('program_requests').select('participant_id').eq('status', 'pending').in('participant_id', ids);
    for (const r of reqs || []) pending.set(r.participant_id, (pending.get(r.participant_id) || 0) + 1);
  }

  return NextResponse.json({
    participants: (data || []).map((p) => ({
      ...p,
      profile_missing: profileMissing(p.profile as ParticipantProfile),
      pending_requests: pending.get(p.id) || 0,
    })),
  });
}

/** Manual enroll by email (bank transfer, partners, comped members). */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  const email = cleanText(body?.email, 254);
  if (!isEmail(email)) return NextResponse.json({ error: 'Email tidak valid' }, { status: 400 });

  try {
    const participant = await enrollParticipant({
      email,
      source: 'manual',
      paidAt: body?.markPaid === false ? null : new Date().toISOString(),
      paymentNote: cleanText(body?.paymentNote, 300) || null,
      profile: cleanText(body?.businessName, 80) ? { business_name: cleanText(body?.businessName, 80) } : undefined,
    });
    let emailSent: boolean | null = null;
    if (body?.sendWelcome !== false) {
      const hasAccount = Boolean(participant.user_id);
      emailSent = await sendNotice({
        to: participant.email,
        participantId: participant.id,
        subject: 'Anda resmi anggota Full Support Program',
        greeting: 'Halo!',
        blocks: [
          paragraph('Akses anggota JetNote Full Support Program Anda sudah aktif.'),
          paragraph(
            hasAccount
              ? 'Login ke JetNote dengan email ini, lalu buka menu "Full Support" di dashboard.'
              : `Buat akun JetNote dengan email ini (${participant.email}), lalu buka menu "Full Support" di dashboard.`
          ),
          button(hasAccount ? 'Login ke JetNote' : 'Buat akun JetNote', `${appUrl()}/${hasAccount ? 'login' : 'register'}`),
        ],
      });
    }
    return NextResponse.json({ participant, emailSent });
  } catch (error) {
    return dbError(error as { message?: string });
  }
}

/** PATCH { id, status?, email_opt_out?, admin_notes?, expires_at?, extend_days? } */
export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!body || !id) return NextResponse.json({ error: 'id diperlukan' }, { status: 400 });

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if ('status' in body) {
    if (!STATUSES.includes(String(body.status))) return NextResponse.json({ error: 'Status tidak dikenal' }, { status: 400 });
    update.status = body.status;
  }
  if ('email_opt_out' in body) update.email_opt_out = Boolean(body.email_opt_out);
  if ('admin_notes' in body) update.admin_notes = cleanText(body.admin_notes, 3000) || null;
  if ('expires_at' in body) {
    const d = new Date(String(body.expires_at));
    if (Number.isNaN(d.getTime())) return NextResponse.json({ error: 'Tanggal tidak valid' }, { status: 400 });
    update.expires_at = d.toISOString();
  }
  if ('extend_days' in body) {
    const { data: current } = await supabaseAdmin.from('program_participants').select('expires_at').eq('id', id).maybeSingle();
    const from = current?.expires_at && new Date(current.expires_at) > new Date() ? new Date(current.expires_at) : new Date();
    update.expires_at = new Date(from.getTime() + clampInt(body.extend_days, 1, 730, 90) * 86_400_000).toISOString();
    if (!('status' in body)) update.status = 'active';
  }

  const { data, error } = await supabaseAdmin.from('program_participants').update(update).eq('id', id).select('*').maybeSingle();
  if (error) return dbError(error);
  if (!data) return NextResponse.json({ error: 'Anggota tidak ditemukan' }, { status: 404 });
  return NextResponse.json({ participant: data });
}

export async function DELETE(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const id = request.nextUrl.searchParams.get('id') || '';
  if (!id) return NextResponse.json({ error: 'id diperlukan' }, { status: 400 });
  const { error } = await supabaseAdmin.from('program_participants').delete().eq('id', id);
  if (error) return dbError(error);
  return NextResponse.json({ ok: true });
}
