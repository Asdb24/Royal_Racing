const snapshots = new Map<string, Map<string, number>>();

export function saveFlipPositions(listId: string, positions: ReadonlyMap<string, number>): void {
  snapshots.set(listId, new Map(positions));
}

export function captureFlipPositions(listId: string): void {
  if (typeof document === 'undefined') return;
  const list = document.querySelector<HTMLElement>(`[data-flip-list="${listId}"]`);
  if (!list) return;
  const positions = new Map<string, number>();
  list.querySelectorAll<HTMLElement>(':scope > [data-flip-key]').forEach((item) => {
    const key = item.dataset.flipKey;
    if (key) positions.set(key, item.getBoundingClientRect().top);
  });
  if (positions.size > 0) saveFlipPositions(listId, positions);
}

export function consumeFlipPositions(listId: string): Map<string, number> | null {
  const existing = snapshots.get(listId);
  if (!existing) return null;
  snapshots.delete(listId);
  return existing;
}

export function clearFlipPositions(): void {
  snapshots.clear();
}

export function computeFlipDeltas(
  prev: ReadonlyMap<string, number>,
  next: ReadonlyMap<string, number>,
): Map<string, number> {
  const deltas = new Map<string, number>();
  for (const [key, nextTop] of next.entries()) {
    const prevTop = prev.get(key);
    if (prevTop === undefined) continue;
    const deltaY = prevTop - nextTop;
    if (Math.abs(deltaY) > 1) {
      deltas.set(key, deltaY);
    }
  }
  return deltas;
}
