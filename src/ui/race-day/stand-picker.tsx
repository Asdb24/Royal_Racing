'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Course, type CourseDirection, type CourseSurface, type StandCode, sourcedSurfaceOrder } from '@/ui/course';
import { useMotionReduced } from '@/ui/motion/motion-pref';
import { CourseTrackOverlay } from './course-track-overlay';

export interface StandPickerItem {
  code: StandCode;
  label: string;
  priceText: string;
  typeText: string;
  capacityText: string;
  roofText: string;
  viewText: string;
}

export interface StandPickerProps {
  stands: readonly StandPickerItem[];
  surfaces: readonly CourseSurface[];
  direction: CourseDirection;
  venueSlug: string;
  selected?: StandCode | null;
  onSelect?: (code: StandCode) => void;
  hrefFor?: (code: StandCode) => string;
  selectedLabel: string;
  listAriaLabel: string;
  seatMapSlotLabel?: string;
  children?: ReactNode;
}

function useStandScrollSync(
  stageRef: React.RefObject<HTMLDivElement | null>,
  hovered: StandCode | null,
  selectedStand: StandCode | null,
  reduced: boolean,
  standCount: number,
  scrollStandRef: React.MutableRefObject<StandCode | null>,
) {
  const hoveredRef = useRef<StandCode | null>(hovered);
  const selectedRef = useRef<StandCode | null>(selectedStand);

  useEffect(() => {
    hoveredRef.current = hovered;
    selectedRef.current = selectedStand;
    const stage = stageRef.current;
    if (!stage) return;
    if (hovered) stage.dataset.highlightStand = hovered;
    else if (selectedStand) stage.dataset.highlightStand = selectedStand;
    else if (scrollStandRef.current && !reduced) stage.dataset.highlightStand = scrollStandRef.current;
    else delete stage.dataset.highlightStand;
  }, [stageRef, hovered, selectedStand, reduced, scrollStandRef]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || reduced) {
      scrollStandRef.current = null;
      if (stage) delete stage.dataset.scrollStand;
      return;
    }
    const items = [...stage.querySelectorAll<HTMLLIElement>('li[data-stand-item]')];
    if (items.length === 0) return;

    const ratios = new Map<StandCode, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const code = (entry.target as HTMLElement).dataset.standItem as StandCode | undefined;
          if (!code) continue;
          if (entry.isIntersecting) ratios.set(code, entry.intersectionRatio);
          else ratios.delete(code);
        }
        let bestCode: StandCode | null = null;
        let bestRatio = 0;
        for (const [code, ratio] of ratios) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestCode = code;
          }
        }
        scrollStandRef.current = bestCode;
        if (hoveredRef.current) return;
        if (bestCode) {
          stage.dataset.scrollStand = bestCode;
          stage.dataset.highlightStand = bestCode;
        } else {
          delete stage.dataset.scrollStand;
          if (selectedRef.current) stage.dataset.highlightStand = selectedRef.current;
          else delete stage.dataset.highlightStand;
        }
      },
      { rootMargin: '-28% 0px -32% 0px', threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const li of items) io.observe(li);
    return () => io.disconnect();
  }, [stageRef, reduced, standCount, scrollStandRef]);
}

function StandRow({
  stand,
  isSelected,
  isActive,
  selectedLabel,
  onHover,
  onSelect,
}: {
  stand: StandPickerItem;
  isSelected: boolean;
  isActive: boolean;
  selectedLabel: string;
  onHover: (code: StandCode | null) => void;
  onSelect: (code: StandCode) => void;
}) {
  return (
    <li
      id={`stand-${stand.code}`}
      data-stand-item={stand.code}
      className="scroll-mt-24"
      data-selected={isSelected ? 'true' : 'false'}
      data-active={isActive ? 'true' : 'false'}
    >
      <button
        type="button"
        aria-pressed={isSelected}
        onMouseEnter={() => onHover(stand.code)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(stand.code)}
        onBlur={() => onHover(null)}
        onClick={() => onSelect(stand.code)}
        className={`rr-stand-button block min-h-[44px] w-full cursor-pointer px-4 py-5 text-left min-[960px]:py-7 ${
          isSelected
            ? 'border-l-[5px] border-ink bg-mist'
            : isActive
              ? 'border-l-[5px] border-field bg-surface'
              : 'border-l-[5px] border-transparent bg-paper hover:bg-surface'
        }`}
      >
        <div className="flex flex-nowrap items-start justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                isSelected ? 'border-ink bg-ink text-paper' : 'border-field bg-surface'
              }`}
            >
              {isSelected ? (
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 8.5l3 3 7-7" />
                </svg>
              ) : null}
            </span>
            <span className="min-w-0 text-[1.15rem] font-semibold text-ink">{stand.label}</span>
          </span>
          {stand.priceText ? (
            <span className="shrink-0 text-[1.15rem] font-semibold text-ink tabular-nums">{stand.priceText}</span>
          ) : null}
        </div>
        {isSelected ? (
          <p className="mt-1.5 pl-7">
            <span className="inline-flex items-center rounded-[4px] border border-ink bg-surface px-2 py-0.5 text-[0.9rem] font-semibold text-ink">
              {selectedLabel}
            </span>
          </p>
        ) : null}
        <p className="mt-2 pl-7 text-[0.92rem] text-muted tabular-nums">
          {stand.typeText} · {stand.capacityText} · {stand.roofText}
        </p>
        <p className="mt-1.5 pl-7 text-[0.95rem] leading-snug text-ink">{stand.viewText}</p>
      </button>
    </li>
  );
}

export function StandPicker({
  stands,
  surfaces,
  direction,
  venueSlug,
  selected: controlledSelected,
  onSelect,
  hrefFor,
  selectedLabel,
  listAriaLabel,
  seatMapSlotLabel,
  children,
}: StandPickerProps) {
  const [internalSelected, setInternalSelected] = useState<StandCode | null>(
    stands[0]?.code ?? null,
  );
  const [hovered, setHovered] = useState<StandCode | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const scrollStandRef = useRef<StandCode | null>(null);
  const reduced = useMotionReduced();
  const isControlled = controlledSelected !== undefined;
  const selectedStand = isControlled ? controlledSelected : internalSelected;

  useStandScrollSync(stageRef, hovered, selectedStand, reduced, stands.length, scrollStandRef);

  function handleSelect(code: StandCode) {
    scrollStandRef.current = null;
    if (stageRef.current) {
      delete stageRef.current.dataset.scrollStand;
      stageRef.current.dataset.highlightStand = code;
    }
    if (!isControlled) setInternalSelected(code);
    onSelect?.(code);
  }

  return (
    <div ref={stageRef} data-highlight-stand={selectedStand ?? undefined} className="rr-stand-stage mt-4">
      <div className="grid grid-cols-1 gap-6 min-[960px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] min-[960px]:items-stretch min-[960px]:gap-8">
        <div className="min-w-0">
          <div className="rr-stand-diagram-sticky relative mx-auto max-w-[490px]">
            <Course
              surfaceOrder={sourcedSurfaceOrder(venueSlug)}
              surfaces={surfaces}
              direction={direction}
              size="full"
              showStandList={false}
              transitionSlug={venueSlug}
              activeStand={hovered}
              selectedStand={selectedStand}
              onStandHover={setHovered}
              onStandSelect={handleSelect}
              standHrefFor={hrefFor ?? ((code) => `#stand-${code}`)}
              stands={stands.map((stand) => ({
                code: stand.code,
                href: hrefFor ? hrefFor(stand.code) : `#stand-${stand.code}`,
                label: stand.label,
                priceText: stand.priceText,
              }))}
            />
            <CourseTrackOverlay direction={direction} hasStands={stands.length > 0} />
          </div>
        </div>
        <ul aria-label={listAriaLabel} className="list-none divide-y divide-rule border-y border-rule p-0">
          {stands.map((stand) => (
            <StandRow
              key={stand.code}
              stand={stand}
              isSelected={selectedStand === stand.code}
              isActive={hovered === stand.code}
              selectedLabel={selectedLabel}
              onHover={setHovered}
              onSelect={handleSelect}
            />
          ))}
        </ul>
      </div>
      {children ? (
        <section aria-label={seatMapSlotLabel} className="mt-8 border-t border-rule pt-8">
          {children}
        </section>
      ) : null}
    </div>
  );
}
