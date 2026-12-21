'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/auth/AuthProvider';

// Owner sets the restaurant PIN: the first layer of the two-step staff login.
export default function RestaurantPinSettings() {
  const { user } = useAuth();
  const [isSet, setIsSet] = useState<boolean | null>(null);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const isOwner = user?.user_type === 'owner';
  const staffLoginUrl =
    typeof window !== 'undefined' && user?.restaurant_slug
      ? `${window.location.origin}/${user.restaurant_slug}/staff-login`
      : null;

  useEffect(() => {
    if (!isOwner) return;
    fetch('/api/settings/restaurant-pin')
      .then((res) => res.json())
      .then((data) => setIsSet(Boolean(data.isSet)))
      .catch(() => setIsSet(false));
  }, [isOwner]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage(null);
    if (!/^\d{6}$/.test(pin)) {
      setMessage({ type: 'error', text: 'PIN restoran harus 6 digit angka.' });
      return;
    }
    if (pin !== confirmPin) {
      setMessage({ type: 'error', text: 'Konfirmasi PIN tidak sama.' });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/settings/restaurant-pin', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan PIN');
      setIsSet(true);
      setPin('');
      setConfirmPin('');
      setMessage({ type: 'ok', text: 'PIN restoran tersimpan. Beri tahu karyawan yang memakai login 2 lapis.' });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Gagal menyimpan PIN' });
    } finally {
      setSaving(false);
    }
  };

  if (!isOwner) {
    return <p className="text-sm text-gray-600">Hanya Owner yang dapat mengatur PIN restoran.</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-gray-900">Login 2 lapis karyawan</h3>
        <p className="mt-1 text-sm text-gray-600">
          Karyawan dengan role yang punya izin <strong>Wajib Login 2 Lapis</strong> harus memasukkan PIN restoran,
          lalu email dan PIN karyawan mereka. Karyawan lain tetap login dengan PIN saja. Atur izinnya di{' '}
          <Link href="/dashboard/roles" className="font-medium text-primary hover:underline">
            Pegawai → Roles
          </Link>
          .
        </p>
        {staffLoginUrl && (
          <p className="mt-2 text-sm text-gray-600">
            Halaman login karyawan: <span className="font-mono text-gray-900">{staffLoginUrl}</span>
          </p>
        )}
      </div>

      <div className="rounded-lg border p-4">
        <div className="flex items-center justify-between gap-4">
          <h4 className="font-medium text-gray-900">PIN restoran</h4>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              isSet ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}
          >
            {isSet === null ? 'Memuat…' : isSet ? 'Sudah diatur' : 'Belum diatur'}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="restaurant-pin" className="block text-sm font-medium text-gray-700 mb-1">
              {isSet ? 'PIN baru (6 digit)' : 'PIN (6 digit)'}
            </label>
            <input
              id="restaurant-pin"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg tracking-[0.4em] focus:ring-primary/30 focus:border-primary"
            />
          </div>
          <div>
            <label htmlFor="restaurant-pin-confirm" className="block text-sm font-medium text-gray-700 mb-1">
              Ulangi PIN
            </label>
            <input
              id="restaurant-pin-confirm"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={6}
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg tracking-[0.4em] focus:ring-primary/30 focus:border-primary"
            />
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
            {message ? (
              <p className={`text-sm ${message.type === 'ok' ? 'text-emerald-700' : 'text-red-600'}`}>{message.text}</p>
            ) : (
              <span />
            )}
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-3 bg-primary text-white rounded-lg hover:bg-primary/90 font-medium disabled:opacity-60"
            >
              {saving ? 'Menyimpan…' : isSet ? 'Ganti PIN' : 'Simpan PIN'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
