'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useRouter } from '@/i18n/navigation';
import { latestHold, subscribeHold } from '@/ui/seats/hold-store';

const noServerHold = () => null;

/** Another tab can extend, replace or release this order. The page then asks the server again. */
export function useCheckoutHoldSync(orderCode: string, expiresAtIso: string, renderedAtIso: string): void {
  const router = useRouter();
  const newest = useSyncExternalStore(subscribeHold, latestHold, noServerHold);
  const changedElsewhere =
    newest !== null &&
    newest.serverTime > renderedAtIso &&
    (newest.order?.code !== orderCode || newest.order.expiresAt !== expiresAtIso);

  useEffect(() => {
    if (changedElsewhere) router.refresh();
  }, [changedElsewhere, router]);
}
