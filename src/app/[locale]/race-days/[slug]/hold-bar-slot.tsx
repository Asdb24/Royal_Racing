import type { Locale } from '@/i18n/routing';
import { HoldBar } from '@/ui/seats/hold-bar';
import {
  extendHoldAction,
  releaseHoldAction,
} from './actions';
import { loadActiveHoldForViewer } from './hold-bar-data';
import { checkActiveHoldAction } from './hold-check-action';

export async function HoldBarSlot({ locale }: { locale: Locale }) {
  const initial = await loadActiveHoldForViewer();
  return (
    <HoldBar
      initialOrder={initial.order}
      initialServerTime={initial.serverTime}
      locale={locale}
      onExtendHold={extendHoldAction}
      onReleaseHold={releaseHoldAction}
      onCheckActiveHold={checkActiveHoldAction}
    />
  );
}
