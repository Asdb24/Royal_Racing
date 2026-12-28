'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { isMotionReduced } from '@/ui/motion';
import { computeFlipDeltas, consumeFlipPositions } from './catalog-flip-store';
import './catalog-motion.css';

export type CatalogCadence = 'rail' | 'silk' | 'ledger';

export interface CatalogFlipListProps {
  listId: string;
  itemKeys: readonly string[];
  variant: CatalogCadence;
  className?: string;
  children: ReactNode;
}

const FLIP_EASING = 'cubic-bezier(.22, 1, .36, 1)';
const MAX_ENTER_STAGGER = 6;

function cancelActiveAnimations(el: HTMLElement): void {
  if (typeof el.getAnimations !== 'function') return;
  for (const anim of el.getAnimations()) {
    if (anim.id?.startsWith('rr-flip-')) anim.cancel();
  }
}

export function CatalogFlipList({
  listId,
  itemKeys,
  variant,
  className,
  children,
}: CatalogFlipListProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const prevPositionsRef = useRef<Map<string, number> | null>(null);
  const keysSignature = itemKeys.join('|');

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const currentItems = new Map<string, HTMLElement>();
    const currentTops = new Map<string, number>();
    list.querySelectorAll<HTMLElement>(':scope > [data-flip-key]').forEach((el) => {
      const key = el.dataset.flipKey;
      if (!key) return;
      currentItems.set(key, el);
      currentTops.set(key, el.getBoundingClientRect().top);
    });

    const consumed = consumeFlipPositions(listId);
    const prevTops = consumed ?? prevPositionsRef.current;
    const isUpdate = prevTops !== null && (consumed !== null || prevPositionsRef.current !== null);

    if (isUpdate && prevTops && !isMotionReduced()) {
      const deltas = computeFlipDeltas(prevTops, currentTops);
      for (const [key, deltaY] of deltas.entries()) {
        const el = currentItems.get(key);
        if (!el || typeof el.animate !== 'function') continue;
        cancelActiveAnimations(el);
        const anim = el.animate(
          [{ transform: `translateY(${deltaY}px)` }, { transform: 'translateY(0)' }],
          { duration: 360, easing: FLIP_EASING },
        );
        anim.id = 'rr-flip-move';
      }

      let enterIndex = 0;
      for (const [key, el] of currentItems.entries()) {
        if (prevTops.has(key) || typeof el.animate !== 'function') continue;
        cancelActiveAnimations(el);
        const delay = Math.min(enterIndex, MAX_ENTER_STAGGER - 1) * 35;
        enterIndex += 1;
        const anim = el.animate(
          [
            { opacity: 0.35, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 260, delay, easing: FLIP_EASING, fill: 'backwards' },
        );
        anim.id = 'rr-flip-enter';
      }
    }

    prevPositionsRef.current = currentTops;
  }, [listId, keysSignature]);

  return (
    <ul
      ref={listRef}
      data-flip-list={listId}
      data-catalog-cadence={variant}
      className={className}
    >
      {children}
    </ul>
  );
}
