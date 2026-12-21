// app/api/shifts/route.ts
// Close Shift (Tutup Shift): summarise sales since the last closed shift and
// record the cash reconciliation (expected vs counted cash).
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getActor } from '@/lib/request-actor';

// transactions.created_at is "timestamp without time zone" holding UTC values
const toUtcIso = (value: string) => (/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);

type TxRow = {
  id: string;
  transaction_number: string;
  type: 'sale' | 'refund' | 'expense';
  amount: number;
  payment_method: string;
  status: string | null;
  notes: string | null;
  created_at: string;
  order_id: string | null;
  orders: { order_number: string; customer_name: string | null } | null;
};

async function fetchShiftTransactions(ownerId: string, start: string, end: string) {
  const pageSize = 1000;
  const rows: TxRow[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabaseAdmin
      .from('transactions')
      .select('id, transaction_number, type, amount, payment_method, status, notes, created_at, order_id, orders(order_number, customer_name)')
      .eq('user_id', ownerId)
      .gte('created_at', start)
      .lt('created_at', end)
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as TxRow[]));
    if (!data || data.length < pageSize) break;
  }
  return rows.filter((t) => (t.status ?? 'completed') === 'completed');
}

async function getShiftStart(ownerId: string, fallbackStart: string | null) {
  const { data, error } = await supabaseAdmin
    .from('shift_closings')
    .select('id, shift_end, actual_cash, closed_by_name, discrepancy')
    .eq('user_id', ownerId)
    .order('shift_end', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;

  if (data?.shift_end) return { shiftStart: new Date(data.shift_end).toISOString(), lastClosing: data };

  const fallback = fallbackStart && !Number.isNaN(Date.parse(fallbackStart))
    ? new Date(fallbackStart)
    : (() => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d; })();
  return { shiftStart: fallback.toISOString(), lastClosing: null };
}

function summarise(rows: TxRow[]) {
  const sales = rows.filter((t) => t.type === 'sale');
  const byMethod = new Map<string, { method: string; count: number; total: number }>();
  for (const t of sales) {
    const method = (t.payment_method || 'cash').toLowerCase();
    const entry = byMethod.get(method) ?? { method, count: 0, total: 0 };
    entry.count += 1;
    entry.total += Number(t.amount) || 0;
    byMethod.set(method, entry);
  }
  const sumCash = (type: TxRow['type']) => rows
    .filter((t) => t.type === type && (t.payment_method || 'cash').toLowerCase() === 'cash')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  const paymentBreakdown = [...byMethod.values()].sort((a, b) =>
    a.method === 'cash' ? -1 : b.method === 'cash' ? 1 : b.total - a.total
  );

  return {
    totalTransactions: sales.length,
    totalRevenue: sales.reduce((sum, t) => sum + (Number(t.amount) || 0), 0),
    paymentBreakdown,
    cashSales: byMethod.get('cash')?.total ?? 0,
    cashRefunds: sumCash('refund'),
    cashExpenses: sumCash('expense'),
    cashTransactions: rows
      .filter((t) => (t.payment_method || 'cash').toLowerCase() === 'cash')
      .map((t) => ({
        id: t.id,
        transaction_number: t.transaction_number,
        type: t.type,
        amount: Number(t.amount) || 0,
        created_at: toUtcIso(t.created_at),
        order_number: t.orders?.order_number ?? null,
        customer_name: t.orders?.customer_name ?? null,
        notes: t.notes,
      })),
  };
}

const roundMoney = (n: number) => Math.round(n * 100) / 100;

export async function GET(request: NextRequest) {
  const actor = await getActor(request);
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { shiftStart, lastClosing } = await getShiftStart(
      actor.ownerId,
      request.nextUrl.searchParams.get('fallback_start')
    );
    const shiftEnd = new Date().toISOString();
    const rows = await fetchShiftTransactions(actor.ownerId, shiftStart, shiftEnd);

    return NextResponse.json({ shiftStart, shiftEnd, lastClosing, ...summarise(rows) });
  } catch (error: any) {
    console.error('Shift summary error:', error);
    return NextResponse.json({ error: error.message || 'Gagal memuat ringkasan shift' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const actor = await getActor(request);
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await request.json();
    const actualCash = Number(body.actualCash);
    const openingCash = Number(body.openingCash) || 0;
    const includeCashExpenses = body.includeCashExpenses !== false;
    const shiftEnd = typeof body.shiftEnd === 'string' && !Number.isNaN(Date.parse(body.shiftEnd))
      ? new Date(body.shiftEnd).toISOString()
      : null;

    if (!Number.isFinite(actualCash) || actualCash < 0) {
      return NextResponse.json({ error: 'Jumlah uang tunai tidak valid' }, { status: 400 });
    }
    if (!shiftEnd || Date.parse(shiftEnd) > Date.now() + 60_000) {
      return NextResponse.json({ error: 'Waktu akhir shift tidak valid' }, { status: 400 });
    }

    // Recompute server-side from the snapshot window the user reviewed
    const { shiftStart } = await getShiftStart(actor.ownerId, body.shiftStart ?? null);
    if (Date.parse(shiftEnd) <= Date.parse(shiftStart)) {
      return NextResponse.json({ error: 'Shift ini sudah ditutup. Muat ulang ringkasan.' }, { status: 409 });
    }

    const summary = summarise(await fetchShiftTransactions(actor.ownerId, shiftStart, shiftEnd));
    const expectedCash = roundMoney(
      openingCash + summary.cashSales - summary.cashRefunds - (includeCashExpenses ? summary.cashExpenses : 0)
    );

    let closedByName: string | null = null;
    if (actor.employeeId) {
      const { data } = await supabaseAdmin.from('employees').select('full_name').eq('id', actor.employeeId).maybeSingle();
      closedByName = data?.full_name ?? null;
    } else {
      const { data } = await supabaseAdmin.from('users').select('full_name').eq('id', actor.ownerId).maybeSingle();
      closedByName = data?.full_name ?? 'Owner';
    }

    const { data: closing, error } = await supabaseAdmin
      .from('shift_closings')
      .insert({
        user_id: actor.ownerId,
        closed_by_employee_id: actor.employeeId,
        closed_by_name: closedByName,
        shift_start: shiftStart,
        shift_end: shiftEnd,
        total_transactions: summary.totalTransactions,
        total_revenue: roundMoney(summary.totalRevenue),
        opening_cash: roundMoney(openingCash),
        cash_sales: roundMoney(summary.cashSales),
        cash_refunds: roundMoney(summary.cashRefunds),
        cash_expenses: roundMoney(includeCashExpenses ? summary.cashExpenses : 0),
        expected_cash: expectedCash,
        actual_cash: roundMoney(actualCash),
        discrepancy: roundMoney(actualCash - expectedCash),
        payment_breakdown: summary.paymentBreakdown,
        notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
      })
      .select()
      .single();

    if (error) throw error;
    return NextResponse.json({ success: true, closing });
  } catch (error: any) {
    console.error('Close shift error:', error);
    return NextResponse.json({ error: error.message || 'Gagal menutup shift' }, { status: 500 });
  }
}
