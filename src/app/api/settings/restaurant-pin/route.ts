// Restaurant PIN: the first layer of the two-step staff login. Owner only.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getActor } from '@/lib/request-actor';
import { hashPassword } from '@/lib/auth-utils';

const RESTAURANT_PIN_PATTERN = /^\d{6}$/;

export async function GET(request: NextRequest) {
  const actor = await getActor(request);
  if (!actor?.isOwner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabaseAdmin
    .from('restaurant_login_settings')
    .select('restaurant_pin_hash')
    .eq('user_id', actor.ownerId)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ isSet: Boolean(data?.restaurant_pin_hash) });
}

export async function PUT(request: NextRequest) {
  const actor = await getActor(request);
  if (!actor?.isOwner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!RESTAURANT_PIN_PATTERN.test(pin)) {
    return NextResponse.json({ error: 'PIN restoran harus 6 digit angka' }, { status: 400 });
  }

  const { error } = await supabaseAdmin
    .from('restaurant_login_settings')
    .upsert(
      { user_id: actor.ownerId, restaurant_pin_hash: await hashPassword(pin), updated_at: new Date().toISOString() },
      { onConflict: 'user_id' }
    );

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true, isSet: true });
}
