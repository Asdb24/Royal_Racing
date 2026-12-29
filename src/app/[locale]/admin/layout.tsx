import { AdminNav } from '@/ui/admin/admin-nav';
import { PageTransition } from '@/ui/page-transition';
import { requireAdminPage } from './admin-page-data';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireAdminPage();

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-8 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-12">
        <AdminNav />
        <div className="mt-8">{children}</div>
      </div>
    </PageTransition>
  );
}
