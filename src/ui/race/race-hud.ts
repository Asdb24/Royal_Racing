import type { RaceHudSnapshot } from './race-camera';
import type { FinishTimers } from './race-finish';
import type { createInitialRaceState } from './race-camera';

function ordersEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function syncStageAttrs(stageEl: HTMLElement | null, snap: RaceHudSnapshot): void {
  if (!stageEl) return;
  const lead = String(snap.leadDistance);
  if (stageEl.dataset.leadDistance !== lead) stageEl.dataset.leadDistance = lead;
  const photo = String(snap.isPhotoFinish);
  if (stageEl.dataset.photoFinish !== photo) stageEl.dataset.photoFinish = photo;
  const freezing = String(snap.photoFreezing);
  if (stageEl.dataset.photoFreezing !== freezing) stageEl.dataset.photoFreezing = freezing;
  const margin = snap.finishMargin !== null ? snap.finishMargin.toFixed(1) : '';
  if (stageEl.dataset.finishMargin !== margin) stageEl.dataset.finishMargin = margin;
}

export function createHudPusher(
  stageEl: HTMLElement | null,
  onHudUpdate: (snapshot: RaceHudSnapshot) => void,
  timers: FinishTimers,
) {
  let lastOrder: number[] = [];
  let lastPhoto = false;
  let lastFreezing = false;

  const isUrgent = (state: ReturnType<typeof createInitialRaceState>): boolean => {
    const winner = state.order[0] ?? null;
    const freezing = timers.photoFreezeLeft > 0;
    return (
      state.phase !== timers.phase ||
      winner !== timers.winner ||
      timers.isPhotoFinish !== lastPhoto ||
      freezing !== lastFreezing
    );
  };

  const push = (snap: RaceHudSnapshot, force: boolean) => {
    syncStageAttrs(stageEl, snap);
    const changed =
      force ||
      snap.phase !== timers.phase ||
      snap.winnerIndex !== timers.winner ||
      snap.isPhotoFinish !== lastPhoto ||
      snap.photoFreezing !== lastFreezing ||
      !ordersEqual(snap.order, lastOrder);
    if (!changed) return;
    timers.phase = snap.phase;
    timers.winner = snap.winnerIndex;
    lastPhoto = snap.isPhotoFinish;
    lastFreezing = snap.photoFreezing;
    lastOrder = snap.order;
    onHudUpdate(snap);
  };

  return { isUrgent, push };
}
