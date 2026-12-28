'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import type { VenueDetail } from '@/modules/catalog';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { Reveal, useMotionReduced } from '@/ui/motion';
import { useStandCopy, type StandCopy } from '@/ui/stands';
import { computeStandShowcaseStep } from './stand-showcase-math';
import './catalog-motion.css';

export interface VenueStandShowcaseProps {
  venue: VenueDetail;
}

function StandShowcaseItem({
  stand,
  index,
  copy,
  reduced,
  onSelect,
}: {
  stand: VenueDetail['stands'][number];
  index: number;
  copy: StandCopy;
  reduced: boolean;
  onSelect: (index: number) => void;
}) {
  return (
    <li
      id={`venue-stand-${stand.code}`}
      data-active="false"
      className="rr-course-scene-step rounded-r-[6px] border-l-4 border-rule bg-paper px-4 py-3 text-muted"
    >
      <button
        type="button"
        aria-pressed="false"
        onFocus={() => onSelect(index)}
        onMouseEnter={() => { if (!reduced) onSelect(index); }}
        onClick={() => onSelect(index)}
        className="flex min-h-[44px] w-full cursor-pointer flex-col justify-center bg-transparent p-0 text-left"
      >
        <span className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[1.05rem] font-semibold text-ink">
            {copy.name}
          </span>
          <span className="shrink-0 text-[0.9rem] font-semibold text-ink tabular-nums">
            {copy.capacity}
          </span>
        </span>
        <span className="mt-1 text-[0.9rem] text-muted">{copy.view}</span>
        <span className="mt-1 text-[0.9rem] text-muted">
          {copy.kind} · {copy.roof}
        </span>
      </button>
    </li>
  );
}

export function VenueStandShowcase({ venue }: VenueStandShowcaseProps) {
  const reduced = useMotionReduced();
  const sectionRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const stepElsRef = useRef<HTMLLIElement[]>([]);
  const buttonElsRef = useRef<HTMLButtonElement[]>([]);
  const activeRef = useRef(-1);
  const t = useTranslations('courses');
  const describe = useStandCopy(venue.direction, venue.discipline === 'harness');
  const stands = venue.stands;

  const setActive = useCallback(
    (next: number) => {
      const prev = activeRef.current;
      if (prev === next) return;
      activeRef.current = next;
      const body = bodyRef.current;
      if (!body) return;
      body.dataset.activeStand = next >= 0 ? (stands[next]?.code ?? '') : '';
      const stepEls = stepElsRef.current;
      const buttonEls = buttonElsRef.current;
      if (prev >= 0) {
        if (stepEls[prev]) stepEls[prev]!.dataset.active = 'false';
        if (buttonEls[prev]) buttonEls[prev]!.setAttribute('aria-pressed', 'false');
      }
      if (next >= 0) {
        if (stepEls[next]) stepEls[next]!.dataset.active = 'true';
        if (buttonEls[next]) buttonEls[next]!.setAttribute('aria-pressed', 'true');
      }
    },
    [stands],
  );

  useEffect(() => {
    const list = listRef.current;
    stepElsRef.current = list ? Array.from(list.querySelectorAll<HTMLLIElement>(':scope > li')) : [];
    buttonElsRef.current = list ? Array.from(list.querySelectorAll<HTMLButtonElement>(':scope > li > button')) : [];
  }, [stands.length]);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || stands.length === 0) return;
    if (reduced) {
      setActive(-1);
      return;
    }

    let sectionTop = 0;
    let sectionHeight = 0;
    let rafId = 0;
    let lastScrollY = -1;

    const measure = () => {
      const rect = section.getBoundingClientRect();
      sectionTop = rect.top + window.scrollY;
      sectionHeight = rect.height;
      lastScrollY = -1;
    };

    const sync = () => {
      rafId = 0;
      const y = window.scrollY;
      if (y === lastScrollY) return;
      lastScrollY = y;
      const next = computeStandShowcaseStep({
        scrollY: y,
        viewportHeight: window.innerHeight,
        sectionTop,
        sectionHeight,
        standCount: stands.length,
      });
      setActive(next);
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    };
    const onResize = () => {
      measure();
      schedule();
    };

    measure();
    sync();
    const ro = new ResizeObserver(onResize);
    ro.observe(section);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', onResize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [reduced, stands.length, setActive]);

  if (stands.length === 0) return null;

  return (
    <section
      ref={sectionRef}
      data-testid="venue-stand-showcase"
      aria-labelledby="venue-stands-heading"
      className="border-t border-rule py-8 min-[900px]:py-10"
    >
      <div className="grid w-full grid-cols-1 items-center gap-6 min-[960px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] min-[960px]:gap-10">
        <div className="min-w-0">
          <h2 id="venue-stands-heading" className="text-[1.6rem] font-semibold text-ink">
            {t('standsHeading')}
          </h2>
          <p className="rr-prose mt-2 text-base text-muted">{t('standsIntro')}</p>
          <Reveal variant="settle" className="mt-4 overflow-hidden rounded-[6px]">
            <div ref={bodyRef} data-active-stand="" className="rr-course-scene-body">
              <Course
                surfaceOrder={sourcedSurfaceOrder(venue.slug)}
                surfaces={venue.surface}
                direction={venue.direction}
                size="full"
                stands={stands.map((s) => ({ code: s.code, href: `#venue-stand-${s.code}` }))}
                showStandList={false}
              />
            </div>
          </Reveal>
        </div>

        <ol ref={listRef} className="rr-course-scene-steps m-0 grid list-none gap-2.5 p-0">
          {stands.map((stand, index) => (
            <StandShowcaseItem
              key={stand.code}
              stand={stand}
              index={index}
              copy={describe(stand)}
              reduced={reduced}
              onSelect={setActive}
            />
          ))}
        </ol>
      </div>
    </section>
  );
}
