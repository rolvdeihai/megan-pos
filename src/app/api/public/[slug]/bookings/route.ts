// Website booking (customer side). Creates an order that waits for the
// cashier to accept or reject it. Prices, tax and fees are computed here from
// the database; nothing money-related is taken from the browser. Payment
// happens at the restaurant, never online and never stored as a balance.
import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { sendNewOrderOwnerEmail } from '@/lib/booking-email';

const BOOKING_DURATION_MS = 2 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{7,15}$/;
const MAX_ITEMS = 50;
const MAX_QTY = 99;

type IncomingItem = { menuItemId?: unknown; quantity?: unknown; specialInstructions?: unknown };

const clean = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const roundMoney = (n: number) => Math.round(n * 100) / 100;

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 });

    const orderType = body.orderType;
    if (!['dine_in', 'takeaway', 'delivery'].includes(orderType)) {
      return NextResponse.json({ error: 'Pilih book meja, takeaway, atau delivery' }, { status: 400 });
    }

    const customerName = clean(body.customerName, 120);
    const customerPhone = clean(body.customerPhone, 20);
    const customerEmail = clean(body.customerEmail, 160).toLowerCase();
    const deliveryAddress = clean(body.deliveryAddress, 500);
    const notes = clean(body.notes, 500);

    if (!customerName) return NextResponse.json({ error: 'Nama wajib diisi' }, { status: 400 });
    if (!PHONE_PATTERN.test(customerPhone)) {
      return NextResponse.json({ error: 'Nomor telepon tidak valid' }, { status: 400 });
    }
    if (!EMAIL_PATTERN.test(customerEmail)) {
      return NextResponse.json({ error: 'Email tidak valid' }, { status: 400 });
    }
    if (orderType === 'delivery' && !deliveryAddress) {
      return NextResponse.json({ error: 'Alamat pengiriman wajib diisi' }, { status: 400 });
    }

    // --- Restaurant and its settings ---
    const { data: restaurant } = await supabaseAdmin
      .from('users')
      .select('id, email, restaurant_name')
      .ilike('restaurant_slug', String(slug || '').trim().toLowerCase())
      .maybeSingle();
    if (!restaurant) return NextResponse.json({ error: 'Restoran tidak ditemukan' }, { status: 404 });

    const { data: settings } = await supabaseAdmin
      .from('restaurant_settings')
      .select('tax_percentage, service_charge_percentage, enable_online_orders, enable_table_selection, enable_delivery, delivery_fee')
      .eq('user_id', restaurant.id)
      .maybeSingle();

    if (settings?.enable_online_orders === false) {
      return NextResponse.json({ error: 'Pemesanan online sedang tidak tersedia' }, { status: 403 });
    }
    if (orderType === 'dine_in' && settings?.enable_table_selection === false) {
      return NextResponse.json({ error: 'Booking meja sedang tidak tersedia' }, { status: 403 });
    }
    if (orderType === 'delivery' && settings?.enable_delivery === false) {
      return NextResponse.json({ error: 'Delivery sedang tidak tersedia' }, { status: 403 });
    }

    // --- Items: merge duplicates, then price them from the menu ---
    const rawItems: IncomingItem[] = Array.isArray(body.items) ? body.items.slice(0, MAX_ITEMS) : [];
    const wanted = new Map<string, { quantity: number; specialInstructions: string }>();
    for (const item of rawItems) {
      const id = typeof item.menuItemId === 'string' ? item.menuItemId : '';
      const qty = Math.floor(Number(item.quantity));
      if (!id || !Number.isFinite(qty) || qty < 1) continue;
      const prev = wanted.get(id);
      wanted.set(id, {
        quantity: Math.min(MAX_QTY, (prev?.quantity ?? 0) + qty),
        specialInstructions: prev?.specialInstructions || clean(item.specialInstructions, 200),
      });
    }
    if (wanted.size === 0) return NextResponse.json({ error: 'Pilih minimal 1 menu' }, { status: 400 });

    const { data: menuRows, error: menuError } = await supabaseAdmin
      .from('menu_items')
      .select('id, name, price, is_available')
      .eq('user_id', restaurant.id)
      .in('id', [...wanted.keys()]);
    if (menuError) throw menuError;

    const menuById = new Map((menuRows || []).map((row) => [row.id, row]));
    for (const id of wanted.keys()) {
      const row = menuById.get(id);
      if (!row) return NextResponse.json({ error: 'Ada menu yang tidak ditemukan. Muat ulang halaman.' }, { status: 400 });
      if (row.is_available === false) {
        return NextResponse.json({ error: `${row.name} sedang tidak tersedia` }, { status: 409 });
      }
    }

    // --- Table and time (book meja only) ---
    let tableId: string | null = null;
    let scheduledTime: string | null = null;
    if (orderType === 'dine_in') {
      tableId = typeof body.tableId === 'string' ? body.tableId : null;
      const parsed = typeof body.scheduledTime === 'string' ? Date.parse(body.scheduledTime) : NaN;
      if (!tableId) return NextResponse.json({ error: 'Pilih meja' }, { status: 400 });
      if (!Number.isFinite(parsed)) return NextResponse.json({ error: 'Pilih tanggal dan jam booking' }, { status: 400 });
      if (parsed < Date.now() - 15 * 60 * 1000) {
        return NextResponse.json({ error: 'Jam booking sudah lewat' }, { status: 400 });
      }
      scheduledTime = new Date(parsed).toISOString();

      const { data: table } = await supabaseAdmin
        .from('restaurant_tables')
        .select('id')
        .eq('id', tableId)
        .eq('user_id', restaurant.id)
        .maybeSingle();
      if (!table) return NextResponse.json({ error: 'Meja tidak ditemukan' }, { status: 400 });

      // Same 2-hour rule as the table picker
      const { data: tableOrders } = await supabaseAdmin
        .from('orders')
        .select('scheduled_time, created_at')
        .eq('user_id', restaurant.id)
        .eq('table_id', tableId)
        .not('status', 'in', '("completed","cancelled")');
      const start = parsed;
      const end = parsed + BOOKING_DURATION_MS;
      const clash = (tableOrders || []).some((o) => {
        const s = Date.parse(o.scheduled_time || o.created_at || '');
        return Number.isFinite(s) && s < end && start < s + BOOKING_DURATION_MS;
      });
      if (clash) {
        return NextResponse.json({ error: 'Meja sudah dibooking di jam tersebut. Pilih jam atau meja lain.' }, { status: 409 });
      }
    }

    // --- Totals ---
    const lines = [...wanted.entries()].map(([id, w]) => {
      const row = menuById.get(id)!;
      const unit = Number(row.price) || 0;
      return { id, name: row.name as string, quantity: w.quantity, unit, total: roundMoney(unit * w.quantity), specialInstructions: w.specialInstructions };
    });
    const subtotal = roundMoney(lines.reduce((sum, l) => sum + l.total, 0));
    const taxPercentage = Number(settings?.tax_percentage ?? 10);
    const servicePercentage = Number(settings?.service_charge_percentage ?? 0);
    const deliveryFee = orderType === 'delivery' ? Number(settings?.delivery_fee ?? 0) : 0;
    const taxAmount = roundMoney(subtotal * (taxPercentage / 100));
    const serviceAmount = roundMoney(subtotal * (servicePercentage / 100));
    const totalAmount = roundMoney(subtotal + taxAmount + serviceAmount + deliveryFee);

    const orderNumber = `WEB-${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString('hex').toUpperCase()}`;
    const bookingToken = randomBytes(24).toString('hex');

    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: restaurant.id,
        order_number: orderNumber,
        table_id: tableId,
        order_type: orderType,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        delivery_address: orderType === 'delivery' ? deliveryAddress : null,
        status: 'pending',
        subtotal,
        tax_percentage: taxPercentage,
        tax_amount: taxAmount,
        service_charge_percentage: servicePercentage,
        service_charge_amount: serviceAmount,
        delivery_fee: deliveryFee,
        total_amount: totalAmount,
        payment_status: 'pending',
        notes: notes || null,
        scheduled_time: scheduledTime,
        order_source: 'online',
        booking_status: 'awaiting',
        booking_token: bookingToken,
      })
      .select('id, order_number, total_amount')
      .single();
    if (orderError) throw orderError;

    const { error: itemsError } = await supabaseAdmin.from('order_items').insert(
      lines.map((l) => ({
        order_id: order.id,
        menu_item_id: l.id,
        quantity: l.quantity,
        unit_price: l.unit,
        total_price: l.total,
        special_instructions: l.specialInstructions || null,
      }))
    );
    if (itemsError) {
      await supabaseAdmin.from('orders').delete().eq('id', order.id);
      throw itemsError;
    }

    if (restaurant.email) {
      await sendNewOrderOwnerEmail({
        email: restaurant.email,
        orderNumber: order.order_number,
        customerName,
        totalAmount,
        items: lines.map((l) => `${l.name} x${l.quantity}`),
      });
    }

    return NextResponse.json({
      success: true,
      booking: {
        id: order.id,
        token: bookingToken,
        orderNumber: order.order_number,
        totalAmount: Number(order.total_amount),
      },
    });
  } catch (error: any) {
    console.error('Public booking error:', error);
    return NextResponse.json({ error: 'Booking gagal dibuat. Silakan coba lagi.' }, { status: 500 });
  }
}
