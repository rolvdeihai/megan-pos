// Public invoice for one order. The order id (a random UUID) works like a
// link token: someone who has the link sees that one invoice, and nothing
// else. Online bookings stay hidden until the cashier accepts them.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { findPublicRestaurant, getPublicSettings } from '@/lib/public-storefront';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; orderId: string }> }
) {
  try {
    const { slug, orderId } = await params;
    if (!UUID_PATTERN.test(orderId)) {
      return NextResponse.json({ error: 'Invoice tidak ditemukan' }, { status: 404 });
    }

    const restaurant = await findPublicRestaurant(slug);
    if (!restaurant) return NextResponse.json({ error: 'Restoran tidak ditemukan' }, { status: 404 });

    const { data: order } = await supabaseAdmin
      .from('orders')
      .select(`
        id,
        order_number,
        order_type,
        status,
        payment_status,
        booking_status,
        customer_name,
        customer_phone,
        delivery_address,
        notes,
        subtotal,
        tax_percentage,
        tax_amount,
        service_charge_percentage,
        service_charge_amount,
        delivery_fee,
        discount_percentage,
        discount_amount,
        total_amount,
        created_at,
        restaurant_tables(table_number),
        order_items(
          quantity,
          unit_price,
          total_price,
          special_instructions,
          menu_items(name)
        )
      `)
      .eq('id', orderId)
      .eq('user_id', restaurant.id)
      .maybeSingle();

    if (!order || (order.booking_status && order.booking_status !== 'accepted')) {
      return NextResponse.json({ error: 'Invoice tidak ditemukan' }, { status: 404 });
    }

    const { booking_status: _bookingStatus, ...invoice } = order;
    // orders.created_at is "timestamp without time zone" holding UTC; mark it
    // as UTC so the browser shows the customer's local time.
    if (invoice.created_at && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(invoice.created_at)) {
      invoice.created_at = `${invoice.created_at}Z`;
    }
    const settings = await getPublicSettings(restaurant.id);

    return NextResponse.json(
      { restaurant, settings, order: invoice },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Public invoice error:', error);
    return NextResponse.json({ error: 'Gagal memuat invoice' }, { status: 500 });
  }
}
