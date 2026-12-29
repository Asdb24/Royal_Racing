import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { AdminHorseRow, AdminJockeyRow, AdminVenueEventRow, AdminVenueRow } from '@/modules/admin';
import { buttonClasses } from '@/ui/button';

export function VenuesList({ items }: { items: readonly AdminVenueRow[] }) {
  const t = useTranslations('admin.content');
  if (items.length === 0) return <p className="border-y border-rule py-6 text-base text-muted">{t('noResults')}</p>;
  return (
    <ul className="list-none divide-y divide-rule border-y border-rule p-0">
      {items.map((venue) => (
        <li key={venue.id} className="flex flex-col gap-3 py-4 min-[768px]:flex-row min-[768px]:items-center min-[768px]:justify-between">
          <div className="min-w-0">
            <p className="text-base font-semibold text-ink" dir="auto">{venue.nameEn}{venue.nameJa ? <span className="ml-2 font-normal text-muted" lang="ja">{venue.nameJa}</span> : null}</p>
            <p className="mt-0.5 text-base text-muted">{venue.slug} · {venue.country} · {venue.region} · {t(`options.venueStatus.${venue.status}`)}</p>
          </div>
          <Link href={`/admin/venues/${venue.slug}`} className={buttonClasses('quiet')}>{t('editLink')}</Link>
        </li>
      ))}
    </ul>
  );
}

export function VenueEventsList({ venueSlug, items }: { venueSlug: string; items: readonly AdminVenueEventRow[] }) {
  const t = useTranslations('admin.content');
  if (items.length === 0) return <p className="border-y border-rule py-6 text-base text-muted">{t('noEvents')}</p>;
  return (
    <ul className="list-none divide-y divide-rule border-y border-rule p-0">
      {items.map((ev) => (
        <li key={ev.id} className="flex flex-col gap-3 py-4 min-[768px]:flex-row min-[768px]:items-center min-[768px]:justify-between">
          <div className="min-w-0">
            <p className="text-base font-semibold text-ink tabular-nums" dir="auto">{ev.year} · {ev.titleEn}</p>
            <p className="mt-0.5 text-base text-muted">{t(`options.eventKind.${ev.kind}`)}{ev.featured ? ` · ${t('fields.featured')}` : ''}</p>
          </div>
          <Link href={`/admin/venues/${venueSlug}/events/${ev.id}`} className={buttonClasses('quiet')}>{t('editLink')}</Link>
        </li>
      ))}
    </ul>
  );
}

export function HorsesList({ items }: { items: readonly AdminHorseRow[] }) {
  const t = useTranslations('admin.content');
  if (items.length === 0) return <p className="border-y border-rule py-6 text-base text-muted">{t('noResults')}</p>;
  return (
    <ul className="list-none divide-y divide-rule border-y border-rule p-0">
      {items.map((horse) => (
        <li key={horse.id} className="flex flex-col gap-3 py-4 min-[768px]:flex-row min-[768px]:items-center min-[768px]:justify-between">
          <div className="min-w-0">
            <p className="text-base font-semibold text-ink" dir="auto">{horse.name}{horse.nameJa ? <span className="ml-2 font-normal text-muted" lang="ja">{horse.nameJa}</span> : null}</p>
            <p className="mt-0.5 text-base text-muted tabular-nums">{horse.slug} · {horse.country} · {horse.foaledYear} · {horse.wins}/{horse.starts}</p>
          </div>
          <Link href={`/admin/horses/${horse.slug}`} className={buttonClasses('quiet')}>{t('editLink')}</Link>
        </li>
      ))}
    </ul>
  );
}

export function JockeysList({ items }: { items: readonly AdminJockeyRow[] }) {
  const t = useTranslations('admin.content');
  if (items.length === 0) return <p className="border-y border-rule py-6 text-base text-muted">{t('noResults')}</p>;
  return (
    <ul className="list-none divide-y divide-rule border-y border-rule p-0">
      {items.map((jockey) => (
        <li key={jockey.id} className="flex flex-col gap-3 py-4 min-[768px]:flex-row min-[768px]:items-center min-[768px]:justify-between">
          <div className="min-w-0">
            <p className="text-base font-semibold text-ink" dir="auto">{jockey.name}{jockey.nameJa ? <span className="ml-2 font-normal text-muted" lang="ja">{jockey.nameJa}</span> : null}</p>
            <p className="mt-0.5 text-base text-muted">{jockey.slug} · {jockey.country}</p>
          </div>
          <Link href={`/admin/jockeys/${jockey.slug}`} className={buttonClasses('quiet')}>{t('editLink')}</Link>
        </li>
      ))}
    </ul>
  );
}
