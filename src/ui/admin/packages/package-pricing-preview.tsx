import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { PackageAdminDetail } from '@/modules/packages';
import { computeSavingsMinor } from '@/ui/packages/package-format';

export function AdminPackagePricingPreview({
  pkg,
  locale,
}: {
  pkg: PackageAdminDetail;
  locale: Locale;
}) {
  const t = useTranslations('admin.packages');
  const tStands = useTranslations('admin.stands');
  if (pkg.stands.length === 0) return null;

  return (
    <section aria-labelledby="pkg-pricing-heading" className="space-y-4 border-t border-rule pt-8">
      <h2 id="pkg-pricing-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('sections.pricingPreview')}
      </h2>
      <div tabIndex={0} role="group" aria-labelledby="pkg-pricing-heading" className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-2 pr-4 font-semibold text-ink">{t('pricingColStand')}</th>
              <th scope="col" className="py-2 pr-4 text-right font-semibold text-ink">{t('pricingColSingle')}</th>
              <th scope="col" className="py-2 pr-4 text-right font-semibold text-ink">{t('pricingColBundle')}</th>
              <th scope="col" className="py-2 text-right font-semibold text-ink">{t('pricingColSavings')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {pkg.stands.map((stand) => (
              <tr key={stand.standId}>
                <td className="py-3 pr-4 font-medium text-ink">{tStands(stand.code)}</td>
                <td className="py-3 pr-4 text-right text-muted tabular-nums">
                  {formatMoney(stand.totalOriginalMinor, stand.currency, locale)}
                </td>
                <td className="py-3 pr-4 text-right font-semibold text-ink tabular-nums">
                  {formatMoney(stand.totalDiscountedMinor, stand.currency, locale)}
                </td>
                <td className="py-3 text-right text-turf tabular-nums">
                  {formatMoney(computeSavingsMinor(stand.totalOriginalMinor, stand.totalDiscountedMinor), stand.currency, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
