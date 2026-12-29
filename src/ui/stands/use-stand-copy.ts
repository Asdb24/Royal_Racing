import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatNumber } from '@/lib/numbers';
import { standNameKey } from '@/lib/stand-names';
import type { CourseDirection, StandCode } from '@/ui/course';

type ViewKey = 'bend' | 'main' | 'finish' | 'rail';

const VIEW_BY_STAND: Record<StandCode, ViewKey> = {
  bend: 'bend',
  main: 'main',
  finish: 'finish',
  standing: 'rail',
};

export interface StandFacts {
  code: StandCode;
  kind: 'reserved' | 'general';
  capacity: number;
  covered: boolean;
}

export interface StandCopy {
  name: string;
  kind: string;
  capacity: string;
  roof: string;
  view: string;
}

/** One source for how a stand is named and described, so every page calls it the same thing. */
export function useStandCopy(
  direction: CourseDirection,
  isHarness: boolean,
): (stand: StandFacts) => StandCopy {
  const t = useTranslations('raceDay');
  const tCourse = useTranslations('common.course');
  const locale = useLocale() as Locale;
  const isStraight = direction === 'straight';

  return (stand) => {
    const view = VIEW_BY_STAND[stand.code];
    const count = formatNumber(stand.capacity, locale);
    const reserved = stand.kind === 'reserved';
    return {
      name: tCourse(standNameKey(stand.code, direction)),
      kind: t(reserved ? 'standReserved' : 'standGeneral'),
      capacity: t(reserved ? 'standCapacityReserved' : 'standCapacityGeneral', { count }),
      roof: t(stand.covered ? 'coveredYes' : 'coveredNo'),
      view: isStraight
        ? t(`straightViewDescriptions.${view}`)
        : t(`${isHarness ? 'harnessViewDescriptions' : 'viewDescriptions'}.${view}`),
    };
  };
}
