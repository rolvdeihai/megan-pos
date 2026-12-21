// Cashier accepts or rejects a website booking, then the customer is emailed.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getActorWithPermission } from '@/lib/request-actor';
import { PERMISSIONS } from '@/lib/permissions';
import { sendBookingStatusEmail } from '@/lib/booking-email';

const ORDER_TYPE_LABELS: Record<string, string> = {
  dine_in: 'Book meja',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

function formatSchedule(iso: string | null) {
  if (!iso) return null;
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(iso));
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActorWithPermission(request, PERMISSIONS.MANAGE_ORDERS);
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const decision = body.decision;
  if (decision !== 'accept' && decision !== 'reject') {
    return NextResponse.json({ error: 'Keputusan tidak valid' }, { status: 400 });
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

  const accepted = decision === 'accept';
  const update: Record<string, unknown> = {
    booking_status: accepted ? 'accepted' : 'rejected',
    booking_responded_at: new Date().toISOString(),
    booking_responded_by: actor.employeeId,
    booking_reject_reason: accepted ? null : reason || null,
    updated_at: new Date().toISOString(),
  };
  if (!accepted) update.status = 'cancelled';

  // Only an awaiting booking can be decided: a second click or a second
  // cashier gets a 409 instead of a second email.
  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .update(update)
    .eq('id', id)
    .eq('user_id', actor.ownerId)
    .eq('booking_status', 'awaiting')
    .select(
      'id, order_number, order_type, customer_name, customer_email, scheduled_time, total_amount, restaurant_tables(table_number, table_name), order_items(quantity, menu_items(name))'
    )
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!order) {
    return NextResponse.json({ error: 'Booking sudah diproses atau tidak ditemukan' }, { status: 409 });
  }

  const { data: restaurant } = await supabaseAdmin
    .from('users')
    .select('restaurant_name')
    .eq('id', actor.ownerId)
    .maybeSingle();

  const table = order.restaurant_tables as { table_number?: string; table_name?: string | null } | null;
  const items = ((order.order_items || []) as Array<{ quantity: number; menu_items?: { name?: string } | null }>).map(
    (item) => `${item.menu_items?.name || 'Menu'} x${item.quantity}`
  );

  let emailSent = false;
  let emailError: string | undefined;
  if (order.customer_email) {
    const result = await sendBookingStatusEmail({
      email: order.customer_email,
      accepted,
      restaurantName: restaurant?.restaurant_name || 'Restoran',
      customerName: order.customer_name || 'Pelanggan',
      orderNumber: order.order_number,
      orderTypeLabel: ORDER_TYPE_LABELS[order.order_type] || order.order_type,
      tableLabel: table ? table.table_name || `Meja ${table.table_number}` : null,
      scheduleLabel: formatSchedule(order.scheduled_time),
      totalAmount: Number(order.total_amount) || 0,
      items,
      reason: accepted ? null : reason || null,
    });
    emailSent = result.success;
    emailError = result.error;
    if (!result.success) console.error('[bookings] email to customer failed:', order.order_number, result.error);
  }

  return NextResponse.json({
    success: true,
    bookingStatus: accepted ? 'accepted' : 'rejected',
    orderNumber: order.order_number,
    emailSent,
    emailError,
  });
}
