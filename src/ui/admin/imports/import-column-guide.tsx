import { useTranslations } from 'next-intl';
import type { DatasetColumnSpec } from '@/modules/admin';
import { CollapsiblePanel } from '../collapsible-panel';

export function ImportColumnGuide({
  datasetLabel,
  columns,
}: {
  datasetLabel: string;
  columns: readonly DatasetColumnSpec[];
}) {
  const t = useTranslations('admin.import');

  return (
    <CollapsiblePanel title={t('columnGuideTitle', { type: datasetLabel })}>
      <div
        tabIndex={0}
        role="region"
        aria-label={t('columnGuideTitle', { type: datasetLabel })}
        className="overflow-x-auto focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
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
    </CollapsiblePanel>
  );
}
