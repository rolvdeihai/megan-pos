'use client';

import { useState, useEffect, useRef, use, type FormEvent } from 'react';

interface PageProps {
  params: Promise<{ slug: string }>;
}

// Mapping permission ke path tujuan
const permissionToPath: Record<string, string> = {
  manage_orders: '/dashboard/orders',
  manage_menu: '/dashboard/menu',
  'tables.manage': '/dashboard/tables',
  view_reports: '/dashboard/transactions',
  manage_staff: '/dashboard/employees',
  manage_settings: '/dashboard/settings',
  manage_billing: '/dashboard/billing',
  manage_inventory: '/dashboard/inventory',
};

// Prioritas halaman berdasarkan permission
const pathPriority = [
  'manage_orders',
  'manage_menu',
  'tables.manage',
  'view_reports',
  'manage_staff',
  'manage_settings',
  'manage_billing',
  'manage_inventory',
];

// quick: PIN karyawan saja. restaurant + employee: login 2 lapis.
type Step = 'quick' | 'restaurant' | 'employee';

function redirectAfterLogin(permissions: string[]) {
  let redirectPath = '/dashboard';
  if (!permissions.includes('*')) {
    const matched = pathPriority.find((p) => permissions.includes(p));
    if (matched) redirectPath = permissionToPath[matched];
  }
  window.location.href = redirectPath;
}

function PinBoxes({ length, value, active }: { length: number; value: string; active: boolean }) {
  return (
    <div className="flex justify-center gap-2 sm:gap-3 mb-6">
      {Array.from({ length }, (_, index) => (
        <div
          key={index}
          className={`w-11 h-14 sm:w-14 sm:h-16 rounded-xl border-2 flex items-center justify-center text-2xl font-bold transition-all duration-200 ${
            active && value.length === index
              ? 'border-indigo-600 ring-2 ring-indigo-100'
              : value.length > index
              ? 'border-slate-300 bg-slate-50'
              : 'border-slate-200'
          }`}
        >
          <span className={value.length > index ? 'text-slate-800' : 'text-transparent'}>•</span>
        </div>
      ))}
    </div>
  );
}

export default function StaffLoginPage({ params }: PageProps) {
  const { slug } = use(params);
  const inputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>('quick');
  const [pin, setPin] = useState('');
  const [restaurantPin, setRestaurantPin] = useState('');
  const [email, setEmail] = useState('');
  const [employeePin, setEmployeePin] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, [step]);

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/staff/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.success, data };
  };

  const goToTwoStep = (message = '') => {
    setStep('restaurant');
    setRestaurantPin('');
    setEmployeePin('');
    setError('');
    setNotice(message);
  };

  const handleQuickPin = async (value: string) => {
    const numericValue = value.replace(/\D/g, '').slice(0, 4);
    setPin(numericValue);
    setError('');
    if (numericValue.length < 4) return;

    setLoading(true);
    try {
      const { ok, data } = await post({ mode: 'pin', pin: numericValue });
      if (ok) {
        redirectAfterLogin(data.user?.permissions || []);
        return;
      }
      setPin('');
      if (data.requires_two_step) {
        goToTwoStep(data.error);
      } else {
        setError(data.error || 'PIN salah');
      }
    } catch {
      setError('Terjadi kesalahan');
      setPin('');
    }
    setLoading(false);
    setTimeout(() => inputRef.current?.focus(), 100);
  };

  const handleRestaurantPin = async (value: string) => {
    const numericValue = value.replace(/\D/g, '').slice(0, 6);
    setRestaurantPin(numericValue);
    setError('');
    if (numericValue.length < 6) return;

    setLoading(true);
    try {
      const { ok, data } = await post({ mode: 'verify_restaurant', restaurantPin: numericValue });
      if (ok) {
        setStep('employee');
        setNotice('');
      } else {
        setError(data.error || 'PIN restoran salah');
        setRestaurantPin('');
      }
    } catch {
      setError('Terjadi kesalahan');
      setRestaurantPin('');
    }
    setLoading(false);
  };

  const handleEmployeeLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || employeePin.length < 4) {
      setError('Isi email dan PIN karyawan');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { ok, data } = await post({ mode: 'two_step', restaurantPin, email, pin: employeePin });
      if (ok) {
        redirectAfterLogin(data.user?.permissions || []);
        return;
      }
      setError(data.error || 'Email atau PIN salah');
      setEmployeePin('');
      // Restaurant PIN changed in the meantime: start the two-step login again
      if (/PIN restoran/i.test(data.error || '')) goToTwoStep(data.error);
    } catch {
      setError('Terjadi kesalahan');
    }
    setLoading(false);
  };

  return (
    <div
      className="min-h-screen bg-white flex items-center justify-center p-4"
      onClick={() => step !== 'employee' && inputRef.current?.focus()}
    >
      <div className="text-center w-full max-w-sm">
        <div className="w-16 h-16 bg-indigo-600 rounded-2xl flex items-center justify-center mx-auto mb-6">
          <span className="text-3xl">👨‍🍳</span>
        </div>

        {step !== 'quick' && (
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600 mb-1">
            Login 2 lapis · Langkah {step === 'restaurant' ? '1' : '2'} dari 2
          </p>
        )}
        <h1 className="text-2xl font-bold text-slate-900 mb-2">
          {step === 'quick' ? 'Staff Login' : step === 'restaurant' ? 'PIN Restoran' : 'Akun Karyawan'}
        </h1>
        <p className="text-slate-500 mb-6">
          {step === 'quick'
            ? 'Masukkan PIN Anda'
            : step === 'restaurant'
            ? 'Masukkan 6 digit PIN restoran dari Owner'
            : 'Masukkan email dan PIN karyawan Anda'}
        </p>

        {notice && (
          <p className="mb-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{notice}</p>
        )}

        {step === 'quick' && (
          <>
            <PinBoxes length={4} value={pin} active={!loading} />
            <input
              ref={inputRef}
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={4}
              value={pin}
              onChange={(e) => handleQuickPin(e.target.value)}
              className="sr-only"
              disabled={loading}
              autoFocus
              aria-label="PIN karyawan"
            />
          </>
        )}

        {step === 'restaurant' && (
          <>
            <PinBoxes length={6} value={restaurantPin} active={!loading} />
            <input
              ref={inputRef}
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={restaurantPin}
              onChange={(e) => handleRestaurantPin(e.target.value)}
              className="sr-only"
              disabled={loading}
              autoFocus
              aria-label="PIN restoran"
            />
          </>
        )}

        {step === 'employee' && (
          <form onSubmit={handleEmployeeLogin} className="space-y-4 text-left">
            <div>
              <label htmlFor="staff-email" className="block text-sm font-medium text-slate-700 mb-1">
                Email karyawan
              </label>
              <input
                id="staff-email"
                ref={inputRef}
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-4 py-3 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                placeholder="nama@email.com"
                disabled={loading}
              />
            </div>
            <div>
              <label htmlFor="staff-pin" className="block text-sm font-medium text-slate-700 mb-1">
                PIN karyawan
              </label>
              <input
                id="staff-pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="current-password"
                maxLength={4}
                value={employeePin}
                onChange={(e) => setEmployeePin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="w-full rounded-xl border border-slate-300 px-4 py-3 tracking-[0.5em] focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                placeholder="••••"
                disabled={loading}
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-indigo-600 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {loading ? 'Memverifikasi...' : 'Masuk'}
            </button>
          </form>
        )}

        {error && <p className="mt-4 text-red-500 text-sm">{error}</p>}
        {loading && step !== 'employee' && <p className="text-indigo-600 text-sm">Memverifikasi...</p>}

        <div className="mt-8">
          {step === 'quick' ? (
            <button
              type="button"
              onClick={() => goToTwoStep()}
              className="text-sm font-medium text-indigo-600 hover:text-indigo-800"
            >
              Login 2 lapis (PIN restoran + email)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setStep('quick');
                setPin('');
                setError('');
                setNotice('');
              }}
              className="text-sm font-medium text-slate-500 hover:text-slate-700"
            >
              ← Kembali ke login PIN
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
