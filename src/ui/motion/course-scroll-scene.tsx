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
  priceText: string | null;
  href: string;
}

export interface CourseScrollSceneProps {
  surfaces: readonly CourseSurface[];
  surfaceOrder?: readonly CourseSurface[];
  direction: CourseDirection;
  courseLabel: string;
  sceneLabel: string;
  heading: string;
  headingAs?: 'h2' | 'h3';
  headingId?: string;
  overviewNote: string;
  steps: readonly CourseSceneStep[];
  heightVh?: number;
  className?: string;
}

export function CourseScrollScene({
  surfaces,
  surfaceOrder,
  direction,
  courseLabel,
  sceneLabel,
  heading,
  headingAs = 'h3',
  headingId,
  overviewNote,
  steps,
  heightVh = 240,
  className,
}: CourseScrollSceneProps) {
  const HeadingTag = headingAs;
  const reduced = useMotionReduced();
  const bodyRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(-1);

  const setActive = useCallback(
    (next: number) => {
      const body = bodyRef.current;
      const nextCode = next >= 0 ? (steps[next]?.code ?? '') : '';
      if (activeRef.current === next && body?.dataset.activeStand === nextCode) return;
      activeRef.current = next;
      if (!body) return;
      body.dataset.activeStand = nextCode;
      body.querySelectorAll<HTMLLIElement>('ol > li').forEach((li, i) => {
        li.dataset.active = i === next ? 'true' : 'false';
      });
    },
    [steps],
  );

  useEffect(() => {
    setActive(reduced ? -1 : activeRef.current);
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
        className="rr-course-scene-body mx-auto grid w-full min-w-0 grid-cols-1 items-center gap-6 py-6"
      >
        <div className="min-w-0">
          <HeadingTag id={headingId} className="text-[clamp(1.35rem,2.4vw,2rem)] font-semibold text-ink">
            {heading}
          </HeadingTag>
          <p className="rr-prose mt-1.5 text-[max(16px,0.94rem)] text-muted">{overviewNote}</p>
          <div className="mt-4 overflow-hidden rounded-[6px]">
            <div className="rr-course-scene-stage">
              <Course
                surfaces={surfaces}
                surfaceOrder={surfaceOrder}
                direction={direction}
                size="full"
                label={courseLabel}
                stands={steps.map((s) => ({ code: s.code, href: s.href }))}
                showStandList={false}
              />
            </div>
          </div>
        </div>

        <ol className="rr-course-scene-steps m-0 grid min-w-0 list-none gap-2.5 p-0">
          {steps.map((step, index) => (
            <li
              key={step.code}
              className="rr-course-scene-step min-w-0 rounded-r-[6px] border-l-4 border-rule bg-paper px-4 py-3 text-muted"
            >
              <Link
                href={step.href}
                onFocus={() => { if (!reduced) setActive(index); }}
                onMouseEnter={() => { if (!reduced) setActive(index); }}
                className="flex min-h-[44px] min-w-0 flex-col justify-center no-underline"
              >
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="min-w-0 font-semibold text-ink">{step.name}</span>
                  {step.priceText !== null ? (
                    <span className="shrink-0 font-semibold text-ink tabular-nums">
                      {step.priceText}
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 min-w-0 text-[max(16px,0.94rem)] text-muted">{step.sentence}</span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </ScrollScene>
  );
}
