import { PageTransition } from '@/ui/page-transition';

export const dynamic = 'force-dynamic';

export default function AccountLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-10 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-14">
        <div className="max-w-[34rem]">{children}</div>
      </div>
    </PageTransition>
  );
}
