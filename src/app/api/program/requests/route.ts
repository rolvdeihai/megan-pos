// Member help requests: hiring, co-promotion, investment track, questions.
import { NextRequest, NextResponse, after } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { REQUEST_PENDING_LIMITS, REQUEST_TYPES, REQUEST_TYPE_LABELS, type ParticipantProfile, type RequestType } from '@/lib/program/config';
import { requireMember } from '@/lib/program/member';
import { notifyAdminsOfRequest, sanitizeRequest, sendRequestReceipt } from '@/lib/program/requests';

export async function GET() {
  const member = await requireMember();
  if (member instanceof NextResponse) return member;
  const { data, error } = await supabaseAdmin
    .from('program_requests')
    .select('id, type, status, details, admin_message, reviewed_at, created_at')
    .eq('participant_id', member.participant.id)
    .order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Gagal memuat permintaan' }, { status: 500 });
  return NextResponse.json({ requests: data || [] });
}

export async function POST(request: NextRequest) {
  const member = await requireMember();
  if (member instanceof NextResponse) return member;
  if (member.participant.status !== 'active') {
    return NextResponse.json({ error: 'Permintaan baru hanya untuk anggota aktif. Hubungi tim untuk memperpanjang.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const type = String(body?.type || '') as RequestType;
  if (!REQUEST_TYPES.includes(type)) return NextResponse.json({ error: 'Jenis permintaan tidak dikenal' }, { status: 400 });

  const { details, error: invalid } = sanitizeRequest(type, body?.details);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const { count } = await supabaseAdmin
    .from('program_requests')
    .select('id', { count: 'exact', head: true })
    .eq('participant_id', member.participant.id)
    .eq('type', type)
    .eq('status', 'pending');
  if ((count || 0) >= REQUEST_PENDING_LIMITS[type]) {
    return NextResponse.json(
      { error: `Masih ada ${count} permintaan "${REQUEST_TYPE_LABELS[type]}" yang sedang ditinjau. Tunggu balasan dulu, ya.` },
      { status: 429 }
    );
  }

  const { data, error } = await supabaseAdmin
    .from('program_requests')
    .insert({ participant_id: member.participant.id, type, details })
    .select('id, type, status, details, admin_message, reviewed_at, created_at')
    .single();
  if (error || !data) return NextResponse.json({ error: 'Gagal mengirim permintaan' }, { status: 500 });

  const profile = (member.participant.profile || {}) as ParticipantProfile;
  after(async () => {
    await Promise.all([
      notifyAdminsOfRequest({
        type,
        details,
        memberEmail: member.participant.email,
        businessName: profile.business_name || member.user.restaurant_name || '',
      }),
      sendRequestReceipt({ to: member.participant.email, participantId: member.participant.id, type }),
    ]).catch((err) => console.error('[program] request emails', err));
  });

  return NextResponse.json({ request: data });
}

/** { id, action: 'withdraw' } while the request is still pending. */
export async function PATCH(request: NextRequest) {
  const member = await requireMember();
  if (member instanceof NextResponse) return member;
  const body = await request.json().catch(() => null);
  if (body?.action !== 'withdraw' || typeof body?.id !== 'string') {
    return NextResponse.json({ error: 'Aksi tidak dikenal' }, { status: 400 });
  }
  const { data, error } = await supabaseAdmin
    .from('program_requests')
    .update({ status: 'withdrawn', updated_at: new Date().toISOString() })
    .eq('id', body.id)
    .eq('participant_id', member.participant.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (error) return NextResponse.json({ error: 'Gagal membatalkan' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Permintaan ini sudah ditinjau dan tidak bisa dibatalkan.' }, { status: 409 });
  return NextResponse.json({ ok: true });
}
