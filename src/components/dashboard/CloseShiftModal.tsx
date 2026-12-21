'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  XMarkIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  ArrowTopRightOnSquareIcon,
  ChevronDownIcon,
} from '@heroicons/react/24/outline';

interface PaymentBreakdown {
  method: string;
  count: number;
  total: number;
}

interface CashTransaction {
  id: string;
  transaction_number: string;
  type: 'sale' | 'refund' | 'expense';
  amount: number;
  created_at: string;
  order_number: string | null;
  customer_name: string | null;
  notes: string | null;
}

interface ShiftSummary {
  shiftStart: string;
  shiftEnd: string;
  lastClosing: { closed_by_name: string | null } | null;
  totalTransactions: number;
  totalRevenue: number;
  paymentBreakdown: PaymentBreakdown[];
  cashSales: number;
  cashRefunds: number;
  cashExpenses: number;
  cashTransactions: CashTransaction[];
}

interface CloseShiftModalProps {
  onClose: () => void;
  onClosed?: () => void;
}

const OPENING_CASH_KEY = 'megan_pos_opening_cash';

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Tunai (Cash)',
  qris: 'QRIS',
  card: 'Kartu Debit/Kredit',
  transfer: 'Transfer Bank',
  gopay: 'GoPay',
  ovo: 'OVO',
  dana: 'DANA',
  shopeepay: 'ShopeePay',
};

const TYPE_LABELS: Record<CashTransaction['type'], string> = {
  sale: 'Penjualan',
  refund: 'Refund',
  expense: 'Pengeluaran',
};

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(amount);

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

const parseRupiah = (value: string) => {
  const digits = value.replace(/\D/g, '');
  return digits ? Number(digits) : null;
};

const formatRupiahInput = (value: number | null) =>
  value === null ? '' : new Intl.NumberFormat('id-ID').format(value);

export default function CloseShiftModal({ onClose, onClosed }: CloseShiftModalProps) {
  const [summary, setSummary] = useState<ShiftSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openingCash, setOpeningCash] = useState<number | null>(null);
  const [actualCash, setActualCash] = useState<number | null>(null);
  const [includeCashExpenses, setIncludeCashExpenses] = useState(true);
  const [notes, setNotes] = useState('');
  const [showCashTransactions, setShowCashTransactions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [closed, setClosed] = useState<{ discrepancy: number; actual_cash: number; expected_cash: number } | null>(null);

  const loadSummary = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // First shift ever falls back to local midnight
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      const res = await fetch(`/api/shifts?fallback_start=${encodeURIComponent(midnight.toISOString())}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memuat ringkasan shift');
      setSummary(data);
    } catch (error: any) {
      setLoadError(error.message || 'Gagal memuat ringkasan shift');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSummary();
    try {
      const stored = window.localStorage.getItem(OPENING_CASH_KEY);
      if (stored) setOpeningCash(parseRupiah(stored));
    } catch {
      // ignore
    }
  }, []);

  const expectedCash = useMemo(() => {
    if (!summary) return 0;
    return (openingCash ?? 0)
      + summary.cashSales
      - summary.cashRefunds
      - (includeCashExpenses ? summary.cashExpenses : 0);
  }, [summary, openingCash, includeCashExpenses]);

  const discrepancy = actualCash === null ? null : actualCash - expectedCash;
  const status = discrepancy === null ? null : discrepancy === 0 ? 'match' : discrepancy < 0 ? 'short' : 'over';

  const transactionsHref = summary
    ? `/dashboard/transactions?payment_method=cash&start=${encodeURIComponent(summary.shiftStart)}&end=${encodeURIComponent(summary.shiftEnd)}`
    : '/dashboard/transactions';

  const handleCloseShift = async () => {
    if (!summary || actualCash === null) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shiftStart: summary.shiftStart,
          shiftEnd: summary.shiftEnd,
          openingCash: openingCash ?? 0,
          actualCash,
          includeCashExpenses,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menutup shift');
      try {
        window.localStorage.setItem(OPENING_CASH_KEY, String(openingCash ?? 0));
      } catch {
        // ignore
      }
      setClosed({
        discrepancy: Number(data.closing.discrepancy),
        actual_cash: Number(data.closing.actual_cash),
        expected_cash: Number(data.closing.expected_cash),
      });
      onClosed?.();
    } catch (error: any) {
      alert(error.message || 'Gagal menutup shift');
    } finally {
      setSubmitting(false);
    }
  };

  const renderBody = () => {
    if (loading) {
      return (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => <div key={i} className="h-24 bg-slate-100 rounded-xl animate-pulse" />)}
        </div>
      );
    }

    if (loadError || !summary) {
      return (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
          <p className="font-medium">{loadError || 'Gagal memuat ringkasan shift'}</p>
          <button type="button" onClick={loadSummary} className="mt-3 text-sm font-semibold underline">
            Coba lagi
          </button>
        </div>
      );
    }

    if (closed) {
      const ok = closed.discrepancy === 0;
      return (
        <div className="flex flex-col items-center text-center py-8">
          <CheckCircleIcon className="w-16 h-16 text-emerald-500" />
          <h3 className="mt-4 text-2xl font-bold text-gray-900">Shift berhasil ditutup</h3>
          <p className="mt-2 text-gray-600">
            Uang dihitung {formatCurrency(closed.actual_cash)} dari ekspektasi {formatCurrency(closed.expected_cash)}
          </p>
          <p className={`mt-3 text-lg font-semibold ${ok ? 'text-emerald-600' : closed.discrepancy < 0 ? 'text-red-600' : 'text-amber-600'}`}>
            {ok ? 'Kas pas, tidak ada selisih' : `Selisih ${closed.discrepancy > 0 ? '+' : '−'}${formatCurrency(Math.abs(closed.discrepancy))}`}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="mt-8 px-8 py-3 bg-primary text-white rounded-xl font-semibold hover:bg-primary/90"
          >
            Selesai
          </button>
        </div>
      );
    }

    return (
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Order breakdown */}
        <section className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Total Transaksi</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{summary.totalTransactions}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Total Pendapatan</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{formatCurrency(summary.totalRevenue)}</p>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-gray-200">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Metode</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Jumlah</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {summary.paymentBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-6 text-center text-gray-500">
                      Belum ada penjualan di shift ini.
                    </td>
                  </tr>
                ) : (
                  summary.paymentBreakdown.map((row) => (
                    <tr key={row.method} className={row.method === 'cash' ? 'bg-emerald-50/50' : ''}>
                      <td className="px-4 py-3 font-medium text-gray-900">
                        {PAYMENT_LABELS[row.method] || row.method.toUpperCase()}
                      </td>
                      <td className="px-4 py-3 text-right text-gray-700">{row.count}</td>
                      <td className="px-4 py-3 text-right font-semibold text-gray-900">{formatCurrency(row.total)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {summary.paymentBreakdown.length > 0 && (
                <tfoot className="bg-gray-50 font-semibold">
                  <tr>
                    <td className="px-4 py-3 text-gray-900">Total</td>
                    <td className="px-4 py-3 text-right text-gray-900">{summary.totalTransactions}</td>
                    <td className="px-4 py-3 text-right text-gray-900">{formatCurrency(summary.totalRevenue)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Expected cash calculation */}
          <div className="rounded-xl border border-gray-200 p-4 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="opening-cash" className="text-gray-600">Modal awal di laci</label>
              <div className="relative w-40">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">Rp</span>
                <input
                  id="opening-cash"
                  inputMode="numeric"
                  value={formatRupiahInput(openingCash)}
                  onChange={(e) => setOpeningCash(parseRupiah(e.target.value))}
                  placeholder="0"
                  className="w-full pl-9 pr-3 py-1.5 text-right border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
                />
              </div>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Penjualan tunai</span>
              <span className="text-gray-900">+{formatCurrency(summary.cashSales)}</span>
            </div>
            {summary.cashRefunds > 0 && (
              <div className="flex justify-between">
                <span className="text-gray-600">Refund tunai</span>
                <span className="text-gray-900">−{formatCurrency(summary.cashRefunds)}</span>
              </div>
            )}
            {summary.cashExpenses > 0 && (
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-gray-600">
                  <input
                    type="checkbox"
                    checked={includeCashExpenses}
                    onChange={(e) => setIncludeCashExpenses(e.target.checked)}
                    className="rounded border-gray-300 text-primary focus:ring-primary/30"
                  />
                  Pengeluaran tunai dari laci
                </label>
                <span className={includeCashExpenses ? 'text-gray-900' : 'text-gray-400 line-through'}>
                  −{formatCurrency(summary.cashExpenses)}
                </span>
              </div>
            )}
            <div className="flex justify-between border-t pt-2 text-base font-bold">
              <span className="text-gray-900">Uang tunai seharusnya</span>
              <span className="text-gray-900">{formatCurrency(expectedCash)}</span>
            </div>
          </div>
        </section>

        {/* Cash count & reconciliation */}
        <section className="space-y-4">
          <div>
            <label htmlFor="actual-cash" className="block text-lg font-semibold text-gray-900 mb-2">
              Berapa uang tunai yang Anda hitung?
            </label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-semibold text-gray-400">Rp</span>
              <input
                id="actual-cash"
                inputMode="numeric"
                autoFocus
                value={formatRupiahInput(actualCash)}
                onChange={(e) => setActualCash(parseRupiah(e.target.value))}
                placeholder="0"
                className="w-full pl-16 pr-4 py-4 text-3xl font-bold text-right border-2 border-gray-300 rounded-xl focus:ring-4 focus:ring-primary/15 focus:border-primary"
              />
            </div>
          </div>

          {status && discrepancy !== null && (
            <div
              className={`rounded-xl border-2 p-4 ${
                status === 'match'
                  ? 'border-emerald-300 bg-emerald-50'
                  : status === 'short'
                    ? 'border-red-300 bg-red-50'
                    : 'border-amber-300 bg-amber-50'
              }`}
            >
              <div className="flex items-start gap-3">
                {status === 'match' ? (
                  <CheckCircleIcon className="w-7 h-7 shrink-0 text-emerald-600" />
                ) : (
                  <ExclamationTriangleIcon className={`w-7 h-7 shrink-0 ${status === 'short' ? 'text-red-600' : 'text-amber-600'}`} />
                )}
                <div className="min-w-0">
                  <p className={`text-xl font-bold ${
                    status === 'match' ? 'text-emerald-700' : status === 'short' ? 'text-red-700' : 'text-amber-700'
                  }`}>
                    {status === 'match'
                      ? 'Kas pas!'
                      : status === 'short'
                        ? `Kurang ${formatCurrency(Math.abs(discrepancy))}`
                        : `Lebih ${formatCurrency(discrepancy)}`}
                  </p>
                  <p className="mt-1 text-sm text-gray-700">
                    {status === 'match'
                      ? 'Uang tunai sesuai dengan penjualan. Shift siap ditutup.'
                      : status === 'short'
                        ? 'Uang di laci kurang dari seharusnya. Cek apakah ada transaksi yang salah dicatat sebagai tunai, padahal dibayar via QRIS/transfer.'
                        : 'Uang di laci lebih dari seharusnya. Cek apakah ada pembayaran tunai yang tercatat sebagai QRIS/transfer.'}
                  </p>
                  {status !== 'match' && (
                    <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
                      <button
                        type="button"
                        onClick={() => setShowCashTransactions((prev) => !prev)}
                        className={`inline-flex items-center gap-1 underline ${status === 'short' ? 'text-red-700' : 'text-amber-700'}`}
                      >
                        Lihat transaksi cash ({summary.cashTransactions.length})
                        <ChevronDownIcon className={`w-4 h-4 transition-transform ${showCashTransactions ? 'rotate-180' : ''}`} />
                      </button>
                      <Link
                        href={transactionsHref}
                        target="_blank"
                        className="inline-flex items-center gap-1 text-gray-700 underline"
                      >
                        Buka halaman Transaksi
                        <ArrowTopRightOnSquareIcon className="w-4 h-4" />
                      </Link>
                    </div>
                  )}
                </div>
              </div>

              {status !== 'match' && showCashTransactions && (
                <div className="mt-4 max-h-64 overflow-y-auto rounded-lg border border-gray-200 bg-white divide-y divide-gray-100">
                  {summary.cashTransactions.length === 0 ? (
                    <p className="p-3 text-sm text-gray-500">Tidak ada transaksi tunai di shift ini.</p>
                  ) : (
                    summary.cashTransactions.map((tx) => (
                      <div key={tx.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900 truncate">
                            {tx.order_number ? `#${tx.order_number}` : tx.transaction_number}
                            {tx.customer_name ? ` · ${tx.customer_name}` : ''}
                          </p>
                          <p className="text-xs text-gray-500">
                            {formatTime(tx.created_at)} · {TYPE_LABELS[tx.type]}
                          </p>
                        </div>
                        <span className={`shrink-0 font-semibold ${tx.type === 'sale' ? 'text-gray-900' : 'text-red-600'}`}>
                          {tx.type === 'sale' ? '' : '−'}{formatCurrency(tx.amount)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {status && status !== 'match' && (
            <div>
              <label htmlFor="shift-notes" className="block text-sm font-medium text-gray-700 mb-1">
                Catatan selisih (opsional)
              </label>
              <textarea
                id="shift-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Mis. uang kembalian kurang, transaksi #42 sebenarnya QRIS"
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
              />
            </div>
          )}

          <button
            type="button"
            onClick={handleCloseShift}
            disabled={actualCash === null || submitting}
            className={`w-full py-4 rounded-xl text-lg font-bold text-white transition disabled:opacity-50 disabled:cursor-not-allowed ${
              status === 'short' ? 'bg-red-600 hover:bg-red-700' : 'bg-primary hover:bg-primary/90'
            }`}
          >
            {submitting
              ? 'Menutup shift...'
              : status && status !== 'match'
                ? 'Tutup Shift dengan Selisih'
                : 'Tutup Shift'}
          </button>
          {actualCash === null && (
            <p className="text-center text-xs text-gray-500">Masukkan jumlah uang tunai yang Anda hitung untuk menutup shift.</p>
          )}
        </section>
      </div>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className="fixed inset-0 z-50 bg-black/50 flex items-stretch sm:items-center justify-center sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.24, ease: 'easeOut' }}
        className="bg-white w-full max-w-6xl sm:rounded-2xl shadow-2xl flex flex-col max-h-full sm:max-h-[94vh] overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 sm:px-8 sm:py-5 border-b">
          <div>
            <h2 className="text-3xl sm:text-4xl font-bold text-gray-900">Tutup Shift</h2>
            {summary && (
              <p className="mt-1 text-sm text-gray-600">
                {formatDateTime(summary.shiftStart)} – {formatDateTime(summary.shiftEnd)}
                {!summary.lastClosing && ' · shift pertama, dihitung sejak awal hari'}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="p-2 hover:bg-gray-100 rounded-full shrink-0" aria-label="Tutup">
            <XMarkIcon className="w-6 h-6 text-gray-500" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-8 sm:py-6">
          {renderBody()}
        </div>
      </motion.div>
    </motion.div>
  );
}
