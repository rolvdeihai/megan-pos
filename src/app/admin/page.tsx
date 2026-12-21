import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getAdminUser } from '@/lib/admin';
import AdminDashboard from '@/components/admin/AdminDashboard';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Admin · JetNote', robots: { index: false, follow: false } };

export default async function AdminPage() {
  const admin = await getAdminUser();
  // Middleware already sends signed-out visitors to /login; signed-in non-admins go back to their dashboard
  if (!admin) redirect('/dashboard');
  return (
    <Suspense>
      <AdminDashboard admin={admin} />
    </Suspense>
  );
}
