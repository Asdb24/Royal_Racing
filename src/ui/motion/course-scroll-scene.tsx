'use client';

import { useCallback, useEffect, useRef } from 'react';
import { Link } from '@/i18n/navigation';
import { Course, type CourseDirection, type CourseSurface, type StandCode } from '@/ui/course';
import { resolveActiveStep } from './motion-math';
import { useMotionReduced } from './motion-pref';
import { ScrollScene } from './scroll-scene';

export interface CourseSceneStep {
  code: StandCode;
  name: string;
  sentence: string;
  priceText: string;
  href: string;
}

export interface CourseScrollSceneProps {
  surfaces: readonly CourseSurface[];
  direction: CourseDirection;
  courseLabel: string;
  sceneLabel: string;
  heading: string;
  overviewNote: string;
  steps: readonly CourseSceneStep[];
  heightVh?: number;
  className?: string;
}

export function CourseScrollScene({
  surfaces,
  direction,
  courseLabel,
  sceneLabel,
  heading,
  overviewNote,
  steps,
  heightVh = 240,
  className,
}: CourseScrollSceneProps) {
  const reduced = useMotionReduced();
  const bodyRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(-1);

  const setActive = useCallback(
    (next: number) => {
      if (activeRef.current === next) return;
      activeRef.current = next;
      const body = bodyRef.current;
      if (!body) return;
      body.dataset.activeStand = next >= 0 ? (steps[next]?.code ?? '') : '';
      body.querySelectorAll<HTMLLIElement>('ol > li').forEach((li, i) => {
        li.dataset.active = i === next ? 'true' : 'false';
      });
    },
    [steps],
  );

  useEffect(() => {
    if (reduced) setActive(-1);
  }, [reduced, setActive]);

  const handleProgress = useCallback(
    (progress: number) => setActive(resolveActiveStep(progress, steps.length)),
    [steps.length, setActive],
  );

  return (
    <ScrollScene
      heightVh={heightVh}
      label={sceneLabel}
      onProgress={handleProgress}
      className={className}
    >
      <div
        ref={bodyRef}
        data-active-stand=""
        className="rr-course-scene-body mx-auto grid w-full grid-cols-1 items-center gap-6 py-6 min-[960px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] min-[960px]:gap-10"
      >
        <div>
          <h3 className="text-[clamp(1.35rem,2.4vw,2rem)] font-semibold text-ink">
            {heading}
          </h3>
          <p className="rr-prose mt-1.5 text-sm text-muted">{overviewNote}</p>
          <div className="mt-4 overflow-hidden rounded-[6px]">
            <div className="rr-course-scene-stage">
              <Course
                surfaces={surfaces}
                direction={direction}
                size="full"
                label={courseLabel}
                stands={steps.map((s) => ({ code: s.code, href: s.href }))}
                showStandList={false}
              />
            </div>
          </div>
        </div>

        <ol className="rr-course-scene-steps m-0 grid list-none gap-2.5 p-0">
          {steps.map((step, index) => (
            <li
              key={step.code}
              data-active="false"
              className="rr-course-scene-step rounded-r-[6px] border-l-4 border-rule bg-paper px-4 py-3 text-muted"
            >
              <Link
                href={step.href}
                onFocus={() => { if (!reduced) setActive(index); }}
                onMouseEnter={() => { if (!reduced) setActive(index); }}
                className="flex min-h-[44px] flex-col justify-center no-underline"
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-ink">{step.name}</span>
                  <span className="shrink-0 font-semibold text-ink tabular-nums">
                    {step.priceText}
                  </span>
                </span>
                <span className="mt-0.5 text-sm text-muted">{step.sentence}</span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </ScrollScene>
  );
}
