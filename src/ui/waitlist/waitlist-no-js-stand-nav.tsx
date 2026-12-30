import type { Locale } from '@/i18n/routing';
import type { StandCode, StandSummary } from '@/ui/seats/types';
import { getWaitlistLabels } from './labels';

export interface WaitlistNoJsStandNavProps {
  stands: readonly StandSummary[];
  activeStandCode: StandCode;
  basePath: string;
  locale: Locale;
}

export function WaitlistNoJsStandNav({
  stands,
  activeStandCode,
  basePath,
  locale,
}: WaitlistNoJsStandNavProps) {
  const labels = getWaitlistLabels(locale);

  return (
    <noscript>
      <div className="mt-6 border-t border-rule pt-4">
        <p className="rr-prose text-base text-muted">{labels.noJs.standSwitchIntro}</p>
        <nav aria-label={labels.noJs.standLinksAria} className="mt-3 flex flex-wrap gap-2">
          {stands.map((stand) => (
            <a
              key={stand.code}
              href={`${basePath}?stand=${stand.code}`}
              className={`inline-flex min-h-[44px] items-center rounded-[6px] border px-4 text-base font-medium no-underline ${
                stand.code === activeStandCode
                  ? 'border-ink bg-ink text-paper'
                  : 'border-field bg-paper text-ink'
              }`}
            >
              {stand.name}
            </a>
          ))}
        </nav>
      </div>
    </noscript>
  );
}
