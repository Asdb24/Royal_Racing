'use client';

import type { RefObject } from 'react';
import { useTranslations } from 'next-intl';
import type { PackageHoldFormState } from '@/app/[locale]/packages/action-types';
import { Link } from '@/i18n/navigation';
import { localizedHref } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { standNameKey, type TrackDirection } from '@/lib/stand-names';
import type { PackageDetail, PackageSeatState } from '@/modules/packages';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary } from '@/ui/form-error';
import { PackageAlternatives } from './package-alternatives';
import { dayLabelById } from './package-format';

function buildDetailedErrors(
  state: PackageHoldFormState,
  detail: PackageDetail,
  seats: readonly PackageSeatState[],
  direction: TrackDirection,
  locale: Locale,
  t: ReturnType<typeof useTranslations<'packages'>>,
  tCourse: ReturnType<typeof useTranslations<'common.course'>>,
) {
  const code = state.errorCode;
  if (!code) return [];
  const seatLabelById = new Map(seats.map((s) => [s.seatId, `${s.row}${s.number}`]));
  const standNameById = new Map(
    detail.stands.map((s) => [s.standId, tCourse(standNameKey(s.code, direction))]),
  );

  if (code === 'WAITLIST_ACTIVE') {
    const names = state.waitlistStandIds
      .map((id) => standNameById.get(id) ?? `#${id}`)
      .join(locale === 'ja' ? '、' : ', ');
    return [{ message: t('waitlistStandBlocked', { stands: names }) }];
  }
  if (code === 'SEATS_TAKEN' && state.conflicts.length > 0) {
    return state.conflicts.map((c) => ({
      message: t('conflictDetail', {
        seats: c.seatIds.map((id) => seatLabelById.get(id) ?? `#${id}`).join(', '),
        day: dayLabelById(detail.days, [c.raceDayId], locale),
      }),
    }));
  }
  if (code === 'LIMIT_EXCEEDED' && state.limitError) {
    return [
      {
        message: t('limitExceededDetail', {
          have: state.limitError.have,
          limit: state.limitError.limit,
          day: dayLabelById(detail.days, [state.limitError.raceDayId], locale),
        }),
      },
    ];
  }
  return [{ message: t(`errors.${code}`) }];
}

export function PackageErrorAlert({
  state,
  detail,
  standCode,
  seats,
  direction,
  locale,
  summaryRef,
}: {
  state: PackageHoldFormState;
  detail: PackageDetail;
  standCode?: string;
  seats: readonly PackageSeatState[];
  direction: TrackDirection;
  locale: Locale;
  summaryRef: RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations('packages');
  const tCourse = useTranslations('common.course');
  if (state.status !== 'error' || !state.errorCode) {
    return <FormErrorSummary title={t('errorSummaryTitle')} errors={[]} summaryRef={summaryRef} />;
  }
  const errors = buildDetailedErrors(state, detail, seats, direction, locale, t, tCourse);

  return (
    <div className="space-y-3">
      <FormErrorSummary title={t('errorSummaryTitle')} errors={errors} summaryRef={summaryRef} />

      {state.errorCode === 'WAITLIST_ACTIVE' ? (
        <PackageAlternatives
          detail={detail}
          blockedStandIds={state.waitlistStandIds}
          direction={direction}
          locale={locale}
        />
      ) : null}

      {state.errorCode === 'UNAUTHENTICATED' ? (
        <div>
          <Link
            href={`/sign-in?next=${encodeURIComponent(
              localizedHref(
                locale,
                `/packages/${detail.slug}${standCode ? `?stand=${encodeURIComponent(standCode)}` : ''}`,
              ),
            )}`}
            className={buttonClasses('quiet')}
          >
            {t('signInToBook')}
          </Link>
        </div>
      ) : null}

      {state.errorCode === 'EMAIL_NOT_VERIFIED' ? (
        <div>
          <Link href="/verify" className={buttonClasses('quiet')}>
            {t('verifyEmailToBook')}
          </Link>
        </div>
      ) : null}
    </div>
  );
}
