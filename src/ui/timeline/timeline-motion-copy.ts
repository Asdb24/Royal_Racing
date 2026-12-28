import type { Locale } from '@/i18n/routing';

export interface TimelineMotionCopy {
  yearBarLabel: string;
  currentYearPrefix: string;
  shockMark: string;
}

export const TIMELINE_MOTION_COPY: Record<Locale, TimelineMotionCopy> = {
  en: {
    yearBarLabel: 'Timeline year jump bar',
    currentYearPrefix: 'Viewing',
    shockMark: 'turning point',
  },
  ja: {
    yearBarLabel: '年表の年ジャンプバー',
    currentYearPrefix: '表示中',
    shockMark: '転機',
  },
  vi: {
    yearBarLabel: 'Thanh năm dòng thời gian',
    currentYearPrefix: 'Đang xem',
    shockMark: 'chấn động',
  },
};
