'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Card, Empty, api, formatDate, inputClass, useToast } from './ui';

type User = {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  restaurant_name: string | null;
  restaurant_slug: string | null;
  subscription_tier: string | null;
  role: 'admin' | 'user';
  is_active: boolean;
  created_at: string;
};

export default function UsersTab({ selfId }: { selfId: string }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [active, setActive] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ users: User[]; total: number; pageSize: number } | null>(null);

  const load = (p = page) =>
    api(`/api/admin/users?${new URLSearchParams({ q, role, active, page: String(p) })}`)
      .then(setData)
      .catch((e) => toast('err', e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, active, page]);

  const patch = (u: User, body: Partial<User>, label: string) => {
    if (body.role === 'admin' && !confirm(`Jadikan ${u.email} admin? Admin bisa melihat semua data program dan pengguna.`)) return;
    if (body.is_active === false && !confirm(`Nonaktifkan ${u.email}? Akun ini dan semua staf-nya tidak bisa login.`)) return;
    api('/api/admin/users', { method: 'PATCH', body: { id: u.id, ...body } })
      .then(() => {
        toast('ok', label);
        load();
      })
      .catch((e) => toast('err', e.message));
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          load(1);
        }}
      >
        <input className={`${inputClass} max-w-xs`} placeholder="Cari email, nama, restoran" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={`${inputClass} w-auto`} value={role} onChange={(e) => (setPage(1), setRole(e.target.value))}>
          <option value="">Semua role</option>
          <option value="admin">Admin</option>
          <option value="user">User</option>
        </select>
        <select className={`${inputClass} w-auto`} value={active} onChange={(e) => (setPage(1), setActive(e.target.value))}>
          <option value="">Aktif & nonaktif</option>
          <option value="yes">Aktif</option>
          <option value="no">Nonaktif</option>
        </select>
        <Button type="submit" variant="secondary">
          Cari
        </Button>
      </form>

      {!data ? (
        <p className="text-sm text-slate-400">Memuat…</p>
      ) : !data.users.length ? (
        <Empty>Tidak ada pengguna.</Empty>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2">Akun</th>
                <th className="px-4 py-2">Restoran</th>
                <th className="px-4 py-2">Paket</th>
                <th className="px-4 py-2">Daftar</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id} className="border-t border-slate-100">
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-900">{u.full_name || '-'}</div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-2">
                    {u.restaurant_name || '-'}
                    {u.restaurant_slug && <div className="text-xs text-slate-400">/{u.restaurant_slug}</div>}
                  </td>
                  <td className="px-4 py-2">{u.subscription_tier || '-'}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-500">{formatDate(u.created_at)}</td>
                  <td className="space-x-1 px-4 py-2">
                    {u.role === 'admin' && <Badge tone="blue">Admin</Badge>}
                    <Badge tone={u.is_active ? 'green' : 'red'}>{u.is_active ? 'Aktif' : 'Nonaktif'}</Badge>
                  </td>
                  <td className="space-x-1 px-4 py-2 text-right whitespace-nowrap">
                    {u.id === selfId ? (
                      <span className="text-xs text-slate-400">Anda</span>
                    ) : (
                      <>
                        <Button small variant="secondary" onClick={() => patch(u, { role: u.role === 'admin' ? 'user' : 'admin' }, 'Role diubah')}>
                          {u.role === 'admin' ? 'Cabut admin' : 'Jadikan admin'}
                        </Button>
                        <Button small variant={u.is_active ? 'ghost' : 'secondary'} onClick={() => patch(u, { is_active: !u.is_active }, u.is_active ? 'Dinonaktifkan' : 'Diaktifkan')}>
                          {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && pages > 1 && (
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Button small variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            ‹
          </Button>
          Halaman {page} dari {pages} · {data.total} akun
          <Button small variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            ›
          </Button>
        </div>
      )}
    </div>
  );
}
