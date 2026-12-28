'use client';

import { useState, type ReactNode } from 'react';
import { Course, type CourseDirection, type CourseSurface, type StandCode } from '@/ui/course';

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

  const isControlled = controlledSelected !== undefined;
  const selectedStand = isControlled ? controlledSelected : internalSelected;

  function handleSelect(code: StandCode) {
    if (!isControlled) {
      setInternalSelected(code);
    }
    onSelect?.(code);
  }

  return (
    <div className="mt-6">
      <div className="grid grid-cols-1 gap-8 min-[960px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] min-[960px]:items-start">
        <div className="min-w-0 min-[960px]:sticky min-[960px]:top-6">
          <Course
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
        </div>

        <ul
          aria-label={listAriaLabel}
          className="list-none divide-y divide-rule border-y border-rule p-0"
        >
          {stands.map((stand) => {
            const isSelected = selectedStand === stand.code;
            const isActive = hovered === stand.code;
            return (
              <li
                key={stand.code}
                id={`stand-${stand.code}`}
                className="scroll-mt-6"
                data-selected={isSelected ? 'true' : 'false'}
                data-active={isActive ? 'true' : 'false'}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onMouseEnter={() => setHovered(stand.code)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(stand.code)}
                  onBlur={() => setHovered(null)}
                  onClick={() => handleSelect(stand.code)}
                  className={`block min-h-[44px] w-full cursor-pointer px-4 py-5 text-left transition-colors ${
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
                          isSelected
                            ? 'border-ink bg-ink text-paper'
                            : 'border-field bg-surface'
                        }`}
                      >
                        {isSelected ? (
                          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 8.5l3 3 7-7" />
                          </svg>
                        ) : null}
                      </span>
                      <span className="min-w-0 text-[1.15rem] font-semibold text-ink">
                        {stand.label}
                      </span>
                    </span>

                    <span className="shrink-0 text-[1.15rem] font-semibold text-ink tabular-nums">
                      {stand.priceText}
                    </span>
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
                  <p className="mt-1.5 pl-7 text-[0.95rem] leading-snug text-ink">
                    {stand.viewText}
                  </p>
                </button>
              </li>
            );
          })}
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
