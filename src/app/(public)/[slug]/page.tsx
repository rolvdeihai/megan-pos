// src/app/(public)/[slug]/page.tsx
// Restaurant landing page (customer side). A booking goes through steps:
//   1. Pilih makanan  2. Book meja / takeaway / delivery  3. Pilih meja (book meja only)
//   4. Data diri, then the cashier accepts or rejects it while the customer waits.

'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import Navbar from '@/components/layout/Navbar';
import { buildTableAvailability, type TableOrderStatus } from '@/lib/table-availability';
import { combineReservationDateTime, getLocalDateInput, getLocalTimeInput } from '@/lib/reservation-datetime';

interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  image_url: string;
  is_available?: boolean;
  effective_is_available?: boolean;
  sold_out_reason?: string | null;
  preparation_time?: number;
}

interface CartItem extends MenuItem {
  quantity: number;
  specialInstructions?: string;
}

type OrderType = 'dine_in' | 'takeaway' | 'delivery';
type Step = 'menu' | 'type' | 'table' | 'details';
type BookingStatus = 'awaiting' | 'accepted' | 'rejected';
type SubmittedBooking = {
  id: string;
  token: string;
  orderNumber: string;
  totalAmount: number;
  orderType: OrderType;
  email: string;
};

const STEP_LABELS: Record<Step, string> = {
  menu: 'Pilih Makanan',
  type: 'Tipe Pesanan',
  table: 'Pilih Meja',
  details: 'Data Diri',
};

const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  dine_in: 'Book Meja',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{7,15}$/;
const POLL_MS = 4000;

const rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

export default function PublicOrderPage() {
  const [restaurant, setRestaurant] = useState<any>(null);
  const [settings, setSettings] = useState<any>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<Step>('menu');
  const [orderType, setOrderType] = useState<OrderType | null>(null);
  const [tables, setTables] = useState<any[]>([]);
  const [activeTableOrders, setActiveTableOrders] = useState<TableOrderStatus[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateInput());
  const [selectedHour, setSelectedHour] = useState<string>(() => getLocalTimeInput());
  const [stepError, setStepError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [booking, setBooking] = useState<SubmittedBooking | null>(null);
  const [bookingStatus, setBookingStatus] = useState<BookingStatus>('awaiting');
  const [rejectReason, setRejectReason] = useState<string | null>(null);
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const slug = params.slug as string;
  const tableParam = searchParams.get('table');
  const bookingStorageKey = `booking_${slug}`;
  const selectedTime = combineReservationDateTime(selectedDate, selectedHour);
  const effectiveSelectedTime = selectedTime || combineReservationDateTime(getLocalDateInput(), getLocalTimeInput());
  const tableOptions = useMemo(
    () => buildTableAvailability(tables, activeTableOrders, effectiveSelectedTime),
    [tables, activeTableOrders, effectiveSelectedTime]
  );

  const steps: Step[] = orderType === 'dine_in' ? ['menu', 'type', 'table', 'details'] : ['menu', 'type', 'details'];
  const stepIndex = steps.indexOf(step);

  useEffect(() => {
    if (!selectedTable) return;
    const selectedTableOption = tableOptions.find((table) => table.id === selectedTable);
    if (selectedTableOption && !selectedTableOption.is_selectable) {
      setSelectedTable('');
    }
  }, [selectedTable, tableOptions]);

  useEffect(() => {
    if (slug) {
      fetchData();
      loadCartFromStorage();
      restoreBooking();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // QR code on a table: book that table, starting now
  useEffect(() => {
    if (tableParam && tables.length > 0) {
      const matchedTable = tables.find(
        (t) => t.table_number === tableParam || t.table_name === tableParam
      );
      if (matchedTable) {
        setOrderType('dine_in');
        setSelectedTable(matchedTable.id);
        const now = new Date();
        setSelectedDate(getLocalDateInput(now));
        setSelectedHour(getLocalTimeInput(now));
      }
    }
  }, [tableParam, tables]);

  const fetchData = async () => {
    if (!slug) return;

    const applyTheme = (primary?: string | null, secondary?: string | null) => {
      const root = document.documentElement;
      root.style.setProperty('--primary', primary || '#3B82F6');
      root.style.setProperty('--secondary', secondary || '#10B981');
    };

    try {
      const normalizedSlug = slug.trim().toLowerCase();
      const res = await fetch(`/api/public/${encodeURIComponent(normalizedSlug)}/storefront`, { cache: 'no-store' });
      if (res.status === 404) {
        router.push('/');
        return;
      }
      if (!res.ok) throw new Error(`storefront ${res.status}`);
      const data = await res.json();

      setRestaurant(data.restaurant);

      if (data.settings) {
        setSettings(data.settings);
        applyTheme(data.settings.primary_color, data.settings.secondary_color);
      } else {
        setSettings({
          tax_percentage: 10,
          service_charge_percentage: 0,
          enable_online_orders: true,
          enable_table_selection: true,
          enable_delivery: true,
          delivery_fee: 0,
        });
        applyTheme('#3B82F6', '#10B981');
      }

      setMenuItems(data.menuItems || []);
      if (data.settings?.enable_table_selection !== false) {
        setTables(data.tables || []);
      }
      setActiveTableOrders(data.tableOccupancy || []);
    } catch (error) {
      console.error('Error in fetchData:', error);
    } finally {
      setLoading(false);
    }
  };

  // ---------- Cart ----------
  const loadCartFromStorage = () => {
    if (typeof window === 'undefined' || !slug) return;
    const savedCart = localStorage.getItem(`cart_${slug}`);
    if (!savedCart) return;
    try {
      setCart(JSON.parse(savedCart));
    } catch (error) {
      console.error('Error parsing cart from storage:', error);
    }
  };

  const saveCart = (next: CartItem[]) => {
    setCart(next);
    if (typeof window !== 'undefined' && slug) {
      localStorage.setItem(`cart_${slug}`, JSON.stringify(next));
    }
  };

  const addToCart = (item: MenuItem) => {
    if (item.effective_is_available === false) {
      setStepError(item.sold_out_reason || `${item.name} sedang habis`);
      return;
    }
    setStepError('');
    const existing = cart.find((i) => i.id === item.id);
    saveCart(
      existing
        ? cart.map((i) => (i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i))
        : [...cart, { ...item, quantity: 1 }]
    );
  };

  const removeFromCart = (itemId: string) => {
    saveCart(
      cart
        .map((item) => (item.id === itemId ? { ...item, quantity: item.quantity - 1 } : item))
        .filter((item) => item.quantity > 0)
    );
  };

  const quantityOf = (itemId: string) => cart.find((i) => i.id === itemId)?.quantity ?? 0;

  // Estimate only: the server recomputes every price when the booking is sent
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const taxPercentage = settings?.tax_percentage ?? 10;
  const servicePercentage = settings?.service_charge_percentage ?? 0;
  const deliveryFee = orderType === 'delivery' ? settings?.delivery_fee || 0 : 0;
  const total = subtotal + subtotal * (taxPercentage / 100) + subtotal * (servicePercentage / 100) + deliveryFee;
  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  // ---------- Steps ----------
  const validateStep = (current: Step): string => {
    if (current === 'menu') {
      if (cart.length === 0) return 'Pilih minimal 1 menu.';
      const unavailable = cart.find((item) => item.effective_is_available === false);
      if (unavailable) return unavailable.sold_out_reason || `${unavailable.name} sedang habis.`;
    }
    if (current === 'type' && !orderType) return 'Pilih Book Meja, Takeaway, atau Delivery.';
    if (current === 'table') {
      if (!selectedTime) return 'Pilih tanggal dan jam booking.';
      if (new Date(selectedTime).getTime() < Date.now() - 15 * 60 * 1000) return 'Jam booking sudah lewat.';
      if (!selectedTable) return 'Pilih meja.';
    }
    if (current === 'details') {
      if (!customerName.trim()) return 'Nama wajib diisi.';
      if (!PHONE_PATTERN.test(customerPhone.trim())) return 'Nomor telepon tidak valid.';
      if (!EMAIL_PATTERN.test(customerEmail.trim())) return 'Email tidak valid.';
      if (orderType === 'delivery' && !deliveryAddress.trim()) return 'Alamat pengiriman wajib diisi.';
    }
    return '';
  };

  const goNext = () => {
    const error = validateStep(step);
    if (error) {
      setStepError(error);
      return;
    }
    setStepError('');
    const next = steps[stepIndex + 1];
    if (next) {
      setStep(next);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const goBack = () => {
    setStepError('');
    const prev = steps[stepIndex - 1];
    if (prev) {
      setStep(prev);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const goToStep = (target: Step) => {
    const targetIndex = steps.indexOf(target);
    if (targetIndex < 0 || targetIndex >= stepIndex) return; // only jump back
    setStepError('');
    setStep(target);
  };

  // ---------- Booking ----------
  const restoreBooking = () => {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(`booking_${slug}`);
      if (saved) setBooking(JSON.parse(saved));
    } catch {
      localStorage.removeItem(`booking_${slug}`);
    }
  };

  const clearBooking = () => {
    localStorage.removeItem(bookingStorageKey);
    setBooking(null);
    setBookingStatus('awaiting');
    setRejectReason(null);
    setStep('menu');
  };

  const handleSubmitBooking = async () => {
    for (const s of steps) {
      const error = validateStep(s);
      if (error) {
        setStep(s);
        setStepError(error);
        return;
      }
    }

    setSubmitting(true);
    setStepError('');
    try {
      const res = await fetch(`/api/public/${encodeURIComponent(slug)}/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderType,
          tableId: orderType === 'dine_in' ? selectedTable : null,
          scheduledTime: orderType === 'dine_in' && selectedTime ? new Date(selectedTime).toISOString() : null,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          deliveryAddress: orderType === 'delivery' ? deliveryAddress.trim() : '',
          notes: notes.trim(),
          items: cart.map((item) => ({
            menuItemId: item.id,
            quantity: item.quantity,
            specialInstructions: item.specialInstructions || '',
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setStepError(data.error || 'Booking gagal dibuat. Silakan coba lagi.');
        return;
      }

      const submitted: SubmittedBooking = {
        ...data.booking,
        orderType: orderType as OrderType,
        email: customerEmail.trim(),
      };
      localStorage.setItem(bookingStorageKey, JSON.stringify(submitted));
      saveCart([]);
      setBookingStatus('awaiting');
      setRejectReason(null);
      setBooking(submitted);
    } catch {
      setStepError('Koneksi bermasalah. Silakan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  // Wait for the cashier's answer
  const pollBooking = useCallback(async () => {
    if (!booking) return;
    try {
      const res = await fetch(
        `/api/public/bookings/${booking.id}?token=${encodeURIComponent(booking.token)}`,
        { cache: 'no-store' }
      );
      if (res.status === 404) {
        localStorage.removeItem(bookingStorageKey);
        setBooking(null);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      const status = data.booking?.bookingStatus as BookingStatus | undefined;
      if (status) setBookingStatus(status);
      setRejectReason(data.booking?.rejectReason ?? null);
    } catch {
      // try again on the next tick
    }
  }, [booking, bookingStorageKey]);

  useEffect(() => {
    if (!booking || bookingStatus !== 'awaiting') return;
    pollBooking();
    const timer = setInterval(pollBooking, POLL_MS);
    return () => clearInterval(timer);
  }, [booking, bookingStatus, pollBooking]);

  // ---------- Render ----------
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Memuat menu...</p>
        </div>
      </div>
    );
  }

  if (!restaurant || !settings) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-gray-900 mb-4">Restoran tidak ditemukan</h2>
          <button onClick={() => router.push('/')} className="px-4 py-2 bg-blue-600 text-white rounded-lg">
            Kembali ke Halaman Utama
          </button>
        </div>
      </div>
    );
  }

  if (!settings?.enable_online_orders) {
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar mode="public" restaurant={restaurant} settings={settings} showAuthControls={false} />
        <div className="max-w-7xl mx-auto px-4 py-16 text-center">
          <h2 className="text-2xl font-bold text-gray-900 mb-4">Pemesanan Online Sedang Tidak Tersedia</h2>
          <p className="text-gray-600">Silakan kunjungi restoran kami untuk memesan.</p>
        </div>
      </div>
    );
  }

  const selectedTableOption = tableOptions.find((t) => t.id === selectedTable);
  const inputClass =
    'w-full px-4 py-3 border border-gray-200 rounded-2xl bg-white focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary';

  return (
    <div className="min-h-screen bg-[#FAFAFA] pb-28">
      <Navbar mode="public" restaurant={restaurant} settings={settings} showAuthControls={false} />

      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="mb-6">
          <p className="text-sm font-semibold text-primary">Pemesanan Online</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">{restaurant?.restaurant_name}</h1>
        </div>

        {/* Step tabs */}
        <nav aria-label="Langkah pemesanan" className="mb-6 overflow-x-auto">
          <ol className="flex min-w-max gap-2">
            {steps.map((s, index) => {
              const isCurrent = s === step;
              const isDone = index < stepIndex;
              return (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => goToStep(s)}
                    disabled={!isDone}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${
                      isCurrent
                        ? 'bg-primary text-white shadow'
                        : isDone
                        ? 'bg-primary/10 text-primary hover:bg-primary/20'
                        : 'bg-white text-slate-400 border border-slate-200'
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                        isCurrent ? 'bg-white/20' : isDone ? 'bg-primary text-white' : 'bg-slate-100'
                      }`}
                    >
                      {isDone ? '✓' : index + 1}
                    </span>
                    {STEP_LABELS[s]}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Step 1: menu */}
        {step === 'menu' && (
          <section className="bg-white rounded-[2rem] border border-gray-100 shadow-sm p-5 sm:p-7">
            <div className="mb-6 flex items-end justify-between gap-3">
              <div>
                <h2 className="text-2xl font-extrabold text-gray-900">Pilih Makanan</h2>
                <p className="mt-1 text-sm text-gray-500">Tambahkan menu ke pesanan Anda.</p>
              </div>
              <span className="rounded-full bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary">
                {menuItems.length} menu
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {menuItems.map((item) => {
                const qty = quantityOf(item.id);
                const soldOut = item.effective_is_available === false;
                return (
                  <div
                    key={item.id}
                    className={`flex h-full flex-col overflow-hidden rounded-[1.5rem] border transition ${
                      soldOut ? 'border-red-200 bg-red-50/40' : qty > 0 ? 'border-primary ring-1 ring-primary bg-white' : 'border-gray-100 bg-[#FFFDFC]'
                    }`}
                  >
                    {item.image_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.image_url} alt={item.name} className="h-36 w-full object-cover" loading="lazy" />
                    )}
                    <div className="flex flex-1 flex-col p-4">
                      <h3 className="font-semibold text-gray-900">{item.name}</h3>
                      {item.description && <p className="mt-1 text-sm leading-6 text-gray-600 line-clamp-2">{item.description}</p>}
                      <p className="mt-2 text-lg font-bold text-primary">{rupiah(item.price)}</p>
                      {soldOut && <p className="text-xs text-red-600 mt-1">{item.sold_out_reason || 'Menu ini sedang habis'}</p>}
                      <div className="mt-auto flex items-center justify-between gap-3 pt-4">
                        <span className="text-sm text-gray-500">
                          {item.preparation_time ? `⏱️ ${item.preparation_time} menit` : ''}
                        </span>
                        {qty > 0 ? (
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => removeFromCart(item.id)}
                              aria-label={`Kurangi ${item.name}`}
                              className="h-9 w-9 rounded-full bg-gray-100 text-lg font-bold text-gray-700 hover:bg-gray-200"
                            >
                              −
                            </button>
                            <span className="w-5 text-center font-semibold">{qty}</span>
                            <button
                              type="button"
                              onClick={() => addToCart(item)}
                              aria-label={`Tambah ${item.name}`}
                              className="h-9 w-9 rounded-full bg-primary text-lg font-bold text-white hover:bg-primary/90"
                            >
                              +
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => addToCart(item)}
                            disabled={soldOut}
                            className={`rounded-full px-4 py-2 text-sm font-semibold ${
                              soldOut ? 'bg-gray-200 text-gray-400 cursor-not-allowed' : 'bg-primary/10 text-primary hover:bg-primary/20'
                            }`}
                          >
                            {soldOut ? 'Habis' : '+ Tambah'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Step 2: order type */}
        {step === 'type' && (
          <section className="bg-white rounded-[2rem] border border-gray-100 shadow-sm p-5 sm:p-7">
            <h2 className="text-2xl font-extrabold text-gray-900">Mau pesan untuk apa?</h2>
            <p className="mt-1 mb-6 text-sm text-gray-500">Pilih salah satu.</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {(
                [
                  settings?.enable_table_selection !== false && { value: 'dine_in', icon: '🍽️', hint: 'Pesan meja dan makan di tempat' },
                  { value: 'takeaway', icon: '🥡', hint: 'Ambil sendiri di restoran' },
                  settings?.enable_delivery && { value: 'delivery', icon: '🚚', hint: 'Diantar ke alamat Anda' },
                ].filter(Boolean) as Array<{ value: OrderType; icon: string; hint: string }>
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setOrderType(option.value);
                    setStepError('');
                  }}
                  aria-pressed={orderType === option.value}
                  className={`p-6 rounded-2xl border-2 flex flex-col items-center text-center transition-colors ${
                    orderType === option.value
                      ? 'border-primary bg-primary/5 text-primary shadow-glow'
                      : 'border-gray-200 hover:border-primary/50 hover:bg-gray-50'
                  }`}
                >
                  <div className="text-3xl mb-2">{option.icon}</div>
                  <h3 className="font-semibold text-gray-900">{ORDER_TYPE_LABELS[option.value]}</h3>
                  <p className="text-sm text-gray-600 mt-1">{option.hint}</p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Step 3: table (book meja only) */}
        {step === 'table' && (
          <section className="bg-white rounded-[2rem] border border-gray-100 shadow-sm p-5 sm:p-7 space-y-6">
            <div>
              <h2 className="text-2xl font-extrabold text-gray-900">Pilih Meja</h2>
              <p className="mt-1 text-sm text-gray-500">Pilih jam dulu, lalu meja yang kosong di jam itu. Satu booking berlaku 2 jam.</p>
            </div>
            <div className="grid grid-cols-1 gap-4 rounded-[1.5rem] border border-gray-100 bg-[#FFFDFC] p-4 sm:grid-cols-2">
              <div>
                <label htmlFor="booking-date" className="block text-sm font-medium text-gray-700 mb-2">Tanggal</label>
                <input
                  id="booking-date"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className={inputClass}
                  min={getLocalDateInput()}
                />
              </div>
              <div>
                <label htmlFor="booking-time" className="block text-sm font-medium text-gray-700 mb-2">Jam</label>
                <input
                  id="booking-time"
                  type="time"
                  value={selectedHour}
                  onChange={(e) => setSelectedHour(e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>

            {tableOptions.length === 0 ? (
              <div className="p-3 bg-red-50 text-red-700 rounded-md text-sm border border-red-200">
                Tidak ada meja yang tersedia. Harap hubungi restoran.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {tableOptions.map((table) => {
                  const isSelected = selectedTable === table.id;
                  return (
                    <button
                      key={table.id}
                      type="button"
                      onClick={() => {
                        if (!table.is_selectable) return;
                        setSelectedTable(table.id);
                        setStepError('');
                      }}
                      disabled={!table.is_selectable}
                      aria-pressed={isSelected}
                      className={`rounded-[1.5rem] border p-4 text-left transition-all duration-200 ${
                        isSelected
                          ? 'border-primary bg-primary/5 ring-1 ring-primary shadow-sm'
                          : table.is_selectable
                          ? 'border-slate-200 bg-white hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-sm'
                          : 'border-amber-200 bg-amber-50/70 opacity-90 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold text-slate-900">{table.table_name || `Meja ${table.table_number}`}</p>
                          <p className="text-xs text-slate-500">Kapasitas {table.capacity} orang</p>
                        </div>
                        <span
                          className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                            table.is_selectable ? 'bg-green-50 text-green-600' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {table.availability_label}
                        </span>
                      </div>
                      <p className="mt-3 text-sm font-medium text-slate-900">{table.selected_slot_label}</p>
                      {table.availability_hint && (
                        <p className="mt-1 text-xs leading-relaxed text-slate-600">{table.availability_hint}</p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Step 4: customer details + summary */}
        {step === 'details' && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <section className="bg-white rounded-[2rem] border border-gray-100 shadow-sm p-5 sm:p-7 space-y-5">
              <div>
                <h2 className="text-2xl font-extrabold text-gray-900">Data Diri</h2>
                <p className="mt-1 text-sm text-gray-500">Semua wajib diisi. Konfirmasi booking dikirim ke email Anda.</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="md:col-span-2">
                  <label htmlFor="customer-name" className="block text-sm font-medium text-gray-700 mb-2">Nama *</label>
                  <input
                    id="customer-name"
                    type="text"
                    autoComplete="name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className={inputClass}
                    placeholder="Nama lengkap"
                    maxLength={120}
                  />
                </div>
                <div>
                  <label htmlFor="customer-phone" className="block text-sm font-medium text-gray-700 mb-2">No. Telepon *</label>
                  <input
                    id="customer-phone"
                    type="tel"
                    autoComplete="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className={inputClass}
                    placeholder="08xxxxxxxxxx"
                    maxLength={20}
                  />
                </div>
                <div>
                  <label htmlFor="customer-email" className="block text-sm font-medium text-gray-700 mb-2">Email *</label>
                  <input
                    id="customer-email"
                    type="email"
                    autoComplete="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className={inputClass}
                    placeholder="nama@gmail.com"
                    maxLength={160}
                  />
                </div>
                {orderType === 'delivery' && (
                  <div className="md:col-span-2">
                    <label htmlFor="delivery-address" className="block text-sm font-medium text-gray-700 mb-2">Alamat Pengiriman *</label>
                    <textarea
                      id="delivery-address"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      className={inputClass}
                      rows={3}
                      placeholder="Alamat lengkap untuk pengiriman"
                      maxLength={500}
                    />
                  </div>
                )}
                <div className="md:col-span-2">
                  <label htmlFor="booking-notes" className="block text-sm font-medium text-gray-700 mb-2">Catatan (opsional)</label>
                  <textarea
                    id="booking-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className={inputClass}
                    rows={2}
                    placeholder="Contoh: tidak pedas, kursi bayi, dll."
                    maxLength={500}
                  />
                </div>
              </div>
            </section>

            <aside className="bg-white rounded-[2rem] border border-gray-100 shadow-sm p-5 sm:p-7 h-fit lg:sticky lg:top-24">
              <h2 className="text-xl font-extrabold text-gray-900">Ringkasan</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">Tipe</dt>
                  <dd className="font-medium text-gray-900">{orderType ? ORDER_TYPE_LABELS[orderType] : '-'}</dd>
                </div>
                {orderType === 'dine_in' && (
                  <>
                    <div className="flex justify-between gap-3">
                      <dt className="text-gray-500">Meja</dt>
                      <dd className="font-medium text-gray-900">
                        {selectedTableOption ? selectedTableOption.table_name || `Meja ${selectedTableOption.table_number}` : '-'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-gray-500">Waktu</dt>
                      <dd className="font-medium text-gray-900">
                        {selectedTime
                          ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(selectedTime))
                          : '-'}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
              <ul className="mt-4 space-y-2 border-t pt-4 text-sm">
                {cart.map((item) => (
                  <li key={item.id} className="flex justify-between gap-3">
                    <span className="text-gray-700">{item.name} ×{item.quantity}</span>
                    <span className="font-medium">{rupiah(item.price * item.quantity)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 space-y-1.5 border-t pt-4 text-sm">
                <div className="flex justify-between"><span className="text-gray-600">Subtotal</span><span>{rupiah(subtotal)}</span></div>
                {taxPercentage > 0 && (
                  <div className="flex justify-between"><span className="text-gray-600">Pajak ({taxPercentage}%)</span><span>{rupiah(subtotal * (taxPercentage / 100))}</span></div>
                )}
                {servicePercentage > 0 && (
                  <div className="flex justify-between"><span className="text-gray-600">Service ({servicePercentage}%)</span><span>{rupiah(subtotal * (servicePercentage / 100))}</span></div>
                )}
                {deliveryFee > 0 && (
                  <div className="flex justify-between"><span className="text-gray-600">Ongkir</span><span>{rupiah(deliveryFee)}</span></div>
                )}
                <div className="flex justify-between pt-2 text-lg font-bold"><span>Total</span><span>{rupiah(total)}</span></div>
              </div>
              <p className="mt-3 text-xs text-gray-500">Pembayaran dilakukan di restoran. Total akhir mengikuti harga di restoran.</p>
            </aside>
          </div>
        )}
      </main>

      {/* Bottom bar: back / next */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 py-3 sm:px-6 lg:px-8">
          {stepError && (
            <p role="alert" className="mb-2 text-sm font-medium text-red-600">{stepError}</p>
          )}
          <div className="flex items-center gap-3">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={goBack}
                className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                ← Kembali
              </button>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs text-slate-500">{itemCount} item</p>
              <p className="font-bold text-slate-900">{rupiah(total)}</p>
            </div>
            {step === 'details' ? (
              <button
                type="button"
                onClick={handleSubmitBooking}
                disabled={submitting}
                className="rounded-xl bg-primary px-6 py-3 font-bold text-white hover:bg-primary/90 disabled:opacity-60"
              >
                {submitting ? 'Mengirim…' : 'Kirim Booking'}
              </button>
            ) : (
              <button
                type="button"
                onClick={goNext}
                className="rounded-xl bg-primary px-6 py-3 font-bold text-white hover:bg-primary/90"
              >
                Lanjut →
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Waiting for the cashier / result */}
      {booking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-live="polite" className="w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-2xl">
            {bookingStatus === 'awaiting' && (
              <>
                <div className="mx-auto mb-6 h-16 w-16 animate-spin rounded-full border-4 border-primary/20 border-t-primary" />
                <h2 className="text-2xl font-bold text-gray-900">Booking sedang diproses</h2>
                <p className="mt-2 text-gray-600">
                  Menunggu konfirmasi dari kasir {restaurant?.restaurant_name}. Jangan tutup halaman ini.
                </p>
                <div className="mt-6 h-2 overflow-hidden rounded-full bg-primary/10">
                  <div className="h-full w-1/3 animate-[booking-progress_1.4s_ease-in-out_infinite] rounded-full bg-primary" />
                </div>
                <p className="mt-4 text-sm text-gray-500">
                  No. booking <span className="font-semibold text-gray-800">{booking.orderNumber}</span>. Hasilnya juga
                  dikirim ke {booking.email}.
                </p>
              </>
            )}

            {bookingStatus === 'accepted' && (
              <>
                <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-100">
                  <svg className="h-10 w-10 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <h2 className="text-2xl font-bold text-gray-900">Booking diterima!</h2>
                <p className="mt-2 text-gray-600">
                  {booking.orderType === 'dine_in'
                    ? 'Meja Anda sudah disiapkan.'
                    : booking.orderType === 'delivery'
                    ? 'Pesanan Anda sedang disiapkan untuk diantar.'
                    : 'Pesanan Anda sedang disiapkan.'}{' '}
                  Konfirmasi dikirim ke {booking.email}.
                </p>
                <p className="mt-4 text-sm text-gray-500">
                  No. booking <span className="font-semibold text-gray-800">{booking.orderNumber}</span> · {rupiah(booking.totalAmount)}, bayar di restoran
                </p>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
                  <button
                    type="button"
                    onClick={() => router.push(`/${slug}/invoice/${booking.id}`)}
                    className="rounded-xl border border-gray-300 px-5 py-3 font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Lihat Pesanan
                  </button>
                  <button
                    type="button"
                    onClick={clearBooking}
                    className="rounded-xl bg-primary px-5 py-3 font-semibold text-white hover:bg-primary/90"
                  >
                    Selesai
                  </button>
                </div>
              </>
            )}

            {bookingStatus === 'rejected' && (
              <>
                <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-red-100">
                  <svg className="h-10 w-10 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </div>
                <h2 className="text-2xl font-bold text-gray-900">Booking belum bisa diterima</h2>
                <p className="mt-2 text-gray-600">
                  {rejectReason ? `Alasan: ${rejectReason.trim().replace(/[.!?]*$/, "")}.` : 'Restoran belum bisa menerima booking ini.'} Silakan coba jam atau
                  meja lain.
                </p>
                <button
                  type="button"
                  onClick={clearBooking}
                  className="mt-6 rounded-xl bg-primary px-5 py-3 font-semibold text-white hover:bg-primary/90"
                >
                  Buat booking baru
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
