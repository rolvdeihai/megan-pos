'use client';

// POS popup for website bookings: a green card per booking waiting for a
// decision (✓ accept, ✕ reject), then a small confirmation toast. The
// customer is emailed by the server after each decision.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckIcon, XMarkIcon, CalendarDaysIcon } from '@heroicons/react/24/outline';
import { supabase } from '@/lib/supabase';

type PendingBooking = {
  id: string;
  order_number: string;
  order_type: 'dine_in' | 'takeaway' | 'delivery';
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  delivery_address: string | null;
  notes: string | null;
  scheduled_time: string | null;
  created_at: string;
  total_amount: number;
  restaurant_tables: { table_number?: string; table_name?: string | null } | null;
  order_items: Array<{ quantity: number; menu_items?: { name?: string } | null }>;
};

type Toast = { id: number; tone: 'ok' | 'warn' | 'error'; text: string };

const POLL_MS = 10_000;

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

const formatDay = (iso: string) => {
  const date = new Date(iso);
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  if (date.toDateString() === today.toDateString()) return 'hari ini';
  if (date.toDateString() === tomorrow.toDateString()) return 'besok';
  return new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short' }).format(date);
};

const formatRupiah = (n: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(n);

function headline(booking: PendingBooking) {
  if (booking.order_type === 'dine_in' && booking.scheduled_time) {
    return `Booking meja baru pukul ${formatTime(booking.scheduled_time)}`;
  }
  return booking.order_type === 'delivery' ? 'Pesanan delivery baru' : 'Pesanan takeaway baru';
}

export default function BookingRequestWatcher({ ownerId }: { ownerId: string }) {
  const [bookings, setBookings] = useState<PendingBooking[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);
  const inFlight = useRef(false);

  const pushToast = useCallback((tone: Toast['tone'], text: string) => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev, { id, tone, text }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000);
  }, []);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await fetch('/api/bookings', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setBookings(data.bookings || []);
      }
    } catch {
      // network hiccup: the next poll retries
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);

    // Realtime makes the popup instant when it is enabled; polling covers the rest
    const channel = supabase
      .channel(`booking-requests-${ownerId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `user_id=eq.${ownerId}` },
        () => load()
      )
      .subscribe();

    return () => {
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [load, ownerId]);

  const respond = async (booking: PendingBooking, decision: 'accept' | 'reject', reason = '') => {
    setBusyId(booking.id);
    try {
      const res = await fetch(`/api/bookings/${booking.id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        pushToast('error', data.error || 'Gagal memproses booking');
      } else {
        const label = decision === 'accept' ? 'diterima' : 'ditolak';
        if (data.emailSent) {
          pushToast('ok', `Booking ${data.orderNumber} ${label}. Email terkirim ke customer.`);
        } else {
          pushToast('warn', `Booking ${data.orderNumber} ${label}, tapi email ke customer gagal terkirim.`);
        }
        window.dispatchEvent(new Event('megan:bookings-changed'));
      }
      setBookings((prev) => prev.filter((b) => b.id !== booking.id));
      setRejectingId(null);
      setRejectReason('');
    } catch {
      pushToast('error', 'Koneksi bermasalah, coba lagi');
    } finally {
      setBusyId(null);
    }
  };

  const visible = bookings.slice(0, 3);

  return (
    <div className="pointer-events-none fixed right-3 top-20 z-[60] flex w-[calc(100%-1.5rem)] max-w-sm flex-col gap-3 sm:right-5">
      <AnimatePresence initial={false}>
        {visible.map((booking) => {
          const table = booking.restaurant_tables;
          const itemCount = booking.order_items.reduce((sum, item) => sum + (item.quantity || 0), 0);
          const itemSummary = booking.order_items
            .slice(0, 3)
            .map((item) => `${item.menu_items?.name || 'Menu'} ×${item.quantity}`)
            .join(', ');
          const isBusy = busyId === booking.id;
          const isRejecting = rejectingId === booking.id;

          return (
            <motion.div
              key={booking.id}
              layout
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 40 }}
              role="alertdialog"
              aria-label={headline(booking)}
              className="pointer-events-auto overflow-hidden rounded-2xl border border-emerald-600 bg-emerald-600 text-white shadow-2xl shadow-emerald-900/30"
            >
              <div className="flex items-start gap-3 p-4">
                <div className="mt-0.5 rounded-xl bg-white/15 p-2">
                  <CalendarDaysIcon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-bold leading-snug">{headline(booking)}</p>
                  {booking.scheduled_time && (
                    <p className="text-xs text-emerald-100">{formatDay(booking.scheduled_time)}</p>
                  )}
                  <p className="mt-2 text-sm">
                    <span className="font-semibold">{booking.customer_name || 'Tanpa nama'}</span>
                    {booking.customer_phone ? ` · ${booking.customer_phone}` : ''}
                  </p>
                  {table && (
                    <p className="text-sm text-emerald-50">{table.table_name || `Meja ${table.table_number}`}</p>
                  )}
                  {booking.order_type === 'delivery' && booking.delivery_address && (
                    <p className="text-sm text-emerald-50 line-clamp-2">{booking.delivery_address}</p>
                  )}
                  <p className="mt-1 text-xs text-emerald-100 line-clamp-2">
                    {itemCount} item · {itemSummary}
                    {booking.order_items.length > 3 ? ', …' : ''}
                  </p>
                  {booking.notes && <p className="mt-1 text-xs italic text-emerald-100 line-clamp-2">“{booking.notes}”</p>}
                  <p className="mt-1 text-sm font-bold">{formatRupiah(Number(booking.total_amount) || 0)}</p>
                </div>
              </div>

              {isRejecting ? (
                <div className="space-y-2 bg-emerald-700/60 p-3">
                  <input
                    autoFocus
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Alasan ditolak (opsional), mis. meja penuh"
                    maxLength={300}
                    className="w-full rounded-lg border-0 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-white"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRejectingId(null);
                        setRejectReason('');
                      }}
                      disabled={isBusy}
                      className="flex-1 rounded-lg bg-white/15 py-2 text-sm font-semibold hover:bg-white/25"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={() => respond(booking, 'reject', rejectReason)}
                      disabled={isBusy}
                      className="flex-1 rounded-lg bg-red-500 py-2 text-sm font-semibold hover:bg-red-600 disabled:opacity-60"
                    >
                      {isBusy ? 'Memproses…' : 'Tolak booking'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 border-t border-white/20">
                  <button
                    type="button"
                    onClick={() => {
                      setRejectingId(booking.id);
                      setRejectReason('');
                    }}
                    disabled={isBusy}
                    aria-label="Tolak booking"
                    className="flex items-center justify-center gap-1.5 py-3 text-sm font-semibold hover:bg-white/10 disabled:opacity-60"
                  >
                    <XMarkIcon className="h-5 w-5" /> Tolak
                  </button>
                  <button
                    type="button"
                    onClick={() => respond(booking, 'accept')}
                    disabled={isBusy}
                    aria-label="Terima booking"
                    className="flex items-center justify-center gap-1.5 border-l border-white/20 bg-white py-3 text-sm font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-60"
                  >
                    <CheckIcon className="h-5 w-5" /> {isBusy ? 'Memproses…' : 'Terima'}
                  </button>
                </div>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>

      {bookings.length > visible.length && (
        <p className="pointer-events-auto self-end rounded-full bg-emerald-700 px-3 py-1 text-xs font-semibold text-white shadow">
          +{bookings.length - visible.length} booking lain menunggu
        </p>
      )}

      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            role="status"
            className={`pointer-events-auto flex items-start gap-2 self-end rounded-xl px-4 py-2.5 text-sm font-medium shadow-lg ${
              toast.tone === 'ok'
                ? 'bg-slate-900 text-white'
                : toast.tone === 'warn'
                ? 'bg-amber-100 text-amber-900'
                : 'bg-red-100 text-red-800'
            }`}
          >
            {toast.tone === 'ok' && <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />}
            {toast.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
