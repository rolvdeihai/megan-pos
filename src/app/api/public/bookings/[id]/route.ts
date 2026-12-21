// Customer polls this while waiting for the cashier. Needs the secret token
// returned when the booking was created, so order ids alone reveal nothing.
import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

function tokensMatch(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = request.nextUrl.searchParams.get('token') || '';
  if (!token) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('id, order_number, booking_status, booking_token, booking_reject_reason, status, scheduled_time, order_type, total_amount')
    .eq('id', id)
    .maybeSingle();

  if (!order?.booking_token || !tokensMatch(order.booking_token, token)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({
    booking: {
      id: order.id,
      orderNumber: order.order_number,
      bookingStatus: order.booking_status,
      rejectReason: order.booking_reject_reason,
      orderType: order.order_type,
      scheduledTime: order.scheduled_time,
      totalAmount: Number(order.total_amount),
    },
  });
}
