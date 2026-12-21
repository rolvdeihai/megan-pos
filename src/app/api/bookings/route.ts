// Cashier side: website bookings waiting for a decision (feeds the POS popup).
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getActorWithPermission } from '@/lib/request-actor';
import { PERMISSIONS } from '@/lib/permissions';

export async function GET(request: NextRequest) {
  const actor = await getActorWithPermission(request, PERMISSIONS.MANAGE_ORDERS);
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabaseAdmin
    .from('orders')
    .select(
      'id, order_number, order_type, customer_name, customer_phone, customer_email, delivery_address, notes, scheduled_time, created_at, total_amount, restaurant_tables(table_number, table_name), order_items(quantity, menu_items(name))'
    )
    .eq('user_id', actor.ownerId)
    .eq('booking_status', 'awaiting')
    .order('created_at', { ascending: true })
    .limit(20);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ bookings: data || [] });
}
