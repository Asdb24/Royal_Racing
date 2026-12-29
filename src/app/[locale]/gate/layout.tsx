import { PageTransition } from '@/ui/page-transition';
import { requireGatePage } from './gate-page-data';

export const dynamic = 'force-dynamic';

export default async function GateLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireGatePage();

  return (
    <PageTransition>
      <div className="mx-auto w-full max-w-[600px] min-w-0 px-4 py-5 min-[520px]:py-8">
        {children}
      </div>
    </PageTransition>
  );
}
