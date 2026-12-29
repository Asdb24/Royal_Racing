import type {
  AdminHorseRow,
  AdminJockeyRow,
  AdminVenueEventRow,
  AdminVenueRow,
} from '@/modules/admin';
import type { AdminTranslator } from './admin-content-errors';

export interface StaleValueEntry {
  label: string;
  value: string;
}

function yesNo(value: boolean, tContent: AdminTranslator): string {
  return value ? tContent('options.bool.yes') : tContent('options.bool.no');
}

function optText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  const str = String(value).trim();
  return str.length > 0 ? str : '-';
}

export function formatHorseLatestValues(row: AdminHorseRow, tContent: AdminTranslator): StaleValueEntry[] {
  return [
    { label: tContent('fields.name'), value: row.name },
    { label: tContent('fields.name_ja'), value: optText(row.nameJa) },
    { label: tContent('fields.country'), value: tContent(`options.country.${row.country}`) },
    { label: tContent('fields.foaled_year'), value: String(row.foaledYear) },
    { label: tContent('fields.sex'), value: tContent(`options.sex.${row.sex}`) },
    { label: tContent('fields.starts'), value: String(row.starts) },
    { label: tContent('fields.wins'), value: String(row.wins) },
    { label: tContent('fields.record_as_of'), value: optText(row.recordAsOf) },
    { label: tContent('fields.active'), value: yesNo(row.active, tContent) },
    { label: tContent('fields.legend'), value: yesNo(row.legend, tContent) },
    { label: tContent('fields.silk_pattern'), value: tContent(`options.silk.${row.silkPattern}`) },
    { label: tContent('fields.silk_color_a'), value: row.silkColorA },
    { label: tContent('fields.silk_color_b'), value: row.silkColorB },
    { label: tContent('fields.source_url'), value: row.sourceUrl },
  ];
}

export function formatJockeyLatestValues(row: AdminJockeyRow, tContent: AdminTranslator): StaleValueEntry[] {
  return [
    { label: tContent('fields.name'), value: row.name },
    { label: tContent('fields.name_ja'), value: optText(row.nameJa) },
    { label: tContent('fields.country'), value: tContent(`options.country.${row.country}`) },
    { label: tContent('fields.note_en'), value: row.noteEn },
    { label: tContent('fields.note_ja'), value: row.noteJa },
    { label: tContent('fields.note_vi'), value: row.noteVi },
    { label: tContent('fields.source_url'), value: row.sourceUrl },
  ];
}

export function formatVenueLatestValues(row: AdminVenueRow, tContent: AdminTranslator): StaleValueEntry[] {
  return [
    { label: tContent('fields.name_en'), value: row.nameEn },
    { label: tContent('fields.name_ja'), value: optText(row.nameJa) },
    { label: tContent('fields.country'), value: tContent(`options.country.${row.country}`) },
    { label: tContent('fields.region'), value: row.region },
    { label: tContent('fields.timezone'), value: row.timezone },
    { label: tContent('fields.lat'), value: String(row.lat) },
    { label: tContent('fields.lng'), value: String(row.lng) },
    { label: tContent('fields.surface'), value: row.surface.map((s) => tContent(`options.surface.${s}`)).join(', ') },
    { label: tContent('fields.direction'), value: tContent(`options.direction.${row.direction}`) },
    { label: tContent('fields.discipline'), value: row.disciplines.map((d) => tContent(`options.discipline.${d}`)).join(', ') },
    { label: tContent('fields.organiser'), value: tContent(`options.organiser.${row.organiser}`) },
    { label: tContent('fields.status'), value: tContent(`options.venueStatus.${row.status}`) },
    { label: tContent('fields.circumference_m'), value: optText(row.circumferenceM) },
    { label: tContent('fields.source_url'), value: row.sourceUrl },
  ];
}

export function formatEventLatestValues(row: AdminVenueEventRow, tContent: AdminTranslator): StaleValueEntry[] {
  return [
    { label: tContent('fields.year'), value: String(row.year) },
    { label: tContent('fields.on_date'), value: optText(row.onDate) },
    { label: tContent('fields.kind'), value: tContent(`options.eventKind.${row.kind}`) },
    { label: tContent('fields.title_en'), value: row.titleEn },
    { label: tContent('fields.title_ja'), value: row.titleJa },
    { label: tContent('fields.title_vi'), value: row.titleVi },
    { label: tContent('fields.summary_en'), value: row.summaryEn },
    { label: tContent('fields.summary_ja'), value: row.summaryJa },
    { label: tContent('fields.summary_vi'), value: row.summaryVi },
    { label: tContent('fields.body_en'), value: row.bodyEn },
    { label: tContent('fields.body_ja'), value: row.bodyJa },
    { label: tContent('fields.body_vi'), value: row.bodyVi },
    { label: tContent('fields.featured'), value: yesNo(row.featured, tContent) },
    { label: tContent('fields.horse_slugs'), value: row.horseSlugs.length > 0 ? row.horseSlugs.join('; ') : '-' },
    { label: tContent('fields.source_url'), value: row.sourceUrl },
  ];
}
