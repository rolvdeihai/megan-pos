'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import ApplicationsTab from './ApplicationsTab';
import CatalogTab from './CatalogTab';
import LessonsTab from './LessonsTab';
import OverviewTab from './OverviewTab';
import ParticipantsTab from './ParticipantsTab';
import RequestsTab from './RequestsTab';
import UsersTab from './UsersTab';
import { ToastProvider } from './ui';

const TABS = [
  { id: 'overview', label: 'Ringkasan' },
  { id: 'applications', label: 'Pengajuan' },
  { id: 'participants', label: 'Anggota' },
  { id: 'requests', label: 'Permintaan' },
  { id: 'catalog', label: 'Katalog' },
  { id: 'lessons', label: 'Kelas' },
  { id: 'users', label: 'Pengguna' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function AdminDashboard({ admin }: { admin: { id: string; email: string; full_name: string | null } }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get('tab');
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : 'overview';

  const go = (id: TabId) => router.replace(id === 'overview' ? pathname : `${pathname}?tab=${id}`, { scroll: false });

  return (
    <ToastProvider>
      <div className="min-h-screen bg-slate-50">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
            <div className="mr-auto">
              <div className="text-sm font-semibold text-slate-900">JetNote Admin · Full Support Program</div>
              <div className="text-xs text-slate-500">{admin.full_name || admin.email}</div>
            </div>
            <Link href="/full-support-program" target="_blank" className="text-xs text-slate-500 hover:text-slate-800">
              Landing page ↗
            </Link>
            <Link href="/dashboard" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700">
              Kembali ke dashboard
            </Link>
          </div>
          <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => go(t.id)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap transition ${
                  tab === t.id ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">
          {tab === 'overview' && <OverviewTab />}
          {tab === 'applications' && <ApplicationsTab />}
          {tab === 'participants' && <ParticipantsTab />}
          {tab === 'requests' && <RequestsTab />}
          {tab === 'catalog' && <CatalogTab />}
          {tab === 'lessons' && <LessonsTab />}
          {tab === 'users' && <UsersTab selfId={admin.id} />}
        </main>
      </div>
    </ToastProvider>
  );
}
