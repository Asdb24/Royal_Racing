import { useTranslations } from 'next-intl';
import type { DatasetColumnSpec } from '@/modules/admin';

export function ImportColumnGuide({
  datasetType,
  columns,
}: {
  datasetType: string;
  columns: readonly DatasetColumnSpec[];
}) {
  const t = useTranslations('admin.import');

  return (
    <details className="rounded-[6px] border border-rule bg-surface p-4">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-base font-semibold text-ink">
        {t('columnGuideTitle', { type: datasetType })}
      </summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b border-rule text-muted">
              <th scope="col" className="py-2 pr-4 font-semibold">{t('colName')}</th>
              <th scope="col" className="py-2 pr-4 font-semibold">{t('colRequired')}</th>
              <th scope="col" className="py-2 pr-4 font-semibold">{t('colDescription')}</th>
              <th scope="col" className="py-2 font-semibold">{t('colExample')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {columns.map((col) => (
              <tr key={col.name}>
                <td className="py-2 pr-4 font-mono text-ink">{col.name}</td>
                <td className="py-2 pr-4 text-ink">{col.required ? t('yes') : t('no')}</td>
                <td className="py-2 pr-4 text-muted">{t(`columns.${col.name}` as 'columns.slug')}</td>
                <td className="py-2 font-mono text-muted">{col.example || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
