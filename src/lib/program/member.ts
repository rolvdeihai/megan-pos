// Resolve the signed-in member (owner account + program_participants row).
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { readOwnerSession } from '@/lib/session';
import { MEMBER_AREA_STATUSES } from '@/lib/program/config';
import { getParticipantForUser, type Participant } from '@/lib/program/server';

export type MemberContext = {
  user: { id: string; email: string; full_name: string | null; restaurant_name: string | null };
  participant: Participant;
};

export async function requireMember(): Promise<MemberContext | NextResponse> {
  const session = await readOwnerSession(await cookies());
  if (!session) {
    return NextResponse.json({ error: 'Silakan login dengan akun pemilik usaha.' }, { status: 401 });
  }
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, email, full_name, restaurant_name, is_active')
    .eq('id', session.userId)
    .maybeSingle();
  if (!user || user.is_active === false) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const participant = await getParticipantForUser(user);
  if (!participant || !MEMBER_AREA_STATUSES.includes(participant.status)) {
    return NextResponse.json({ error: 'Akun ini belum terdaftar sebagai anggota Full Support Program.', notMember: true }, { status: 403 });
  }
  const { is_active: _active, ...rest } = user;
  return { user: rest, participant };
}
