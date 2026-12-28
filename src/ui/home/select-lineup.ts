import { COATS } from '@/race-sim';
import type { DrawSilkPattern } from '@/race-sim/draw';
import type { Locale } from '@/i18n/routing';
import { resolveProperName } from '@/ui/proper-name';
import type { StageRunnerView } from './home-types';

export interface HorseCandidate {
  slug: string;
  name: string;
  nameJa: string | null;
  active: boolean;
  legend: boolean;
  wins: number;
  silkPattern: DrawSilkPattern;
  silkColorA: string;
  silkColorB: string;
}

const TARGET_ACTIVE_SLOTS = 4;
const ALL_PATTERNS: readonly DrawSilkPattern[] = ['chevron', 'hoop', 'diamond', 'spot'];

function silkSignature(horse: HorseCandidate): string {
  return `${horse.silkPattern}:${horse.silkColorA.toUpperCase()}:${horse.silkColorB.toUpperCase()}`;
}

function appendUnique(
  target: HorseCandidate[],
  pool: readonly HorseCandidate[],
  limit: number,
  seenSlugs: Set<string>,
  seenSilks: Set<string>,
  requireUniqueSilk: boolean,
): void {
  for (const horse of pool) {
    if (target.length >= limit) return;
    if (seenSlugs.has(horse.slug)) continue;
    const sig = silkSignature(horse);
    if (requireUniqueSilk && seenSilks.has(sig)) continue;
    seenSlugs.add(horse.slug);
    seenSilks.add(sig);
    target.push(horse);
  }
}

export function selectRaceLineup(
  horses: readonly HorseCandidate[],
  count = 8,
  locale: Locale = 'en',
): StageRunnerView[] {
  const byWins = [...horses].sort((a, b) => b.wins - a.wins || a.slug.localeCompare(b.slug));
  const activePool = byWins.filter((h) => h.active);
  const retiredPool = byWins.filter((h) => !h.active && h.legend);
  const restPool = byWins.filter((h) => !h.active && !h.legend);

  const chosen: HorseCandidate[] = [];
  const seenSlugs = new Set<string>();
  const seenSilks = new Set<string>();

  const activeGoal = Math.min(TARGET_ACTIVE_SLOTS, Math.ceil(count / 2));
  appendUnique(chosen, activePool, activeGoal, seenSlugs, seenSilks, true);
  appendUnique(chosen, retiredPool, count, seenSlugs, seenSilks, true);
  appendUnique(chosen, activePool, count, seenSlugs, seenSilks, true);
  appendUnique(chosen, restPool, count, seenSlugs, seenSilks, true);
  appendUnique(chosen, byWins, count, seenSlugs, seenSilks, false);

  const usedFinalSilks = new Set<string>();
  return chosen.map((horse, idx) => {
    let pattern = horse.silkPattern;
    let sig = `${pattern}:${horse.silkColorA.toUpperCase()}:${horse.silkColorB.toUpperCase()}`;
    if (usedFinalSilks.has(sig)) {
      for (const alt of ALL_PATTERNS) {
        const altSig = `${alt}:${horse.silkColorA.toUpperCase()}:${horse.silkColorB.toUpperCase()}`;
        if (!usedFinalSilks.has(altSig)) {
          pattern = alt;
          sig = altSig;
          break;
        }
      }
    }
    usedFinalSilks.add(sig);
    const proper = resolveProperName({ nameEn: horse.name, nameJa: horse.nameJa, locale });
    return {
      slug: horse.slug,
      number: idx + 1,
      name: horse.name,
      nameJa: horse.nameJa,
      displayName: proper.primary,
      primaryLang: proper.primaryLang,
      active: horse.active,
      coat: COATS[idx % COATS.length] ?? '#6A3A1F',
      silkPattern: pattern,
      silkColorA: horse.silkColorA,
      silkColorB: horse.silkColorB,
    };
  });
}
