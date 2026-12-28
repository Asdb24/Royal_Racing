import { describe, expect, it } from 'vitest';
import { rankBiggestRaceDays, type HighlightCandidateRow } from './season-highlights-rank';

function row(overrides: Partial<HighlightCandidateRow>): HighlightCandidateRow {
  return {
    raceDaySlug: 'venue-2027-05-01', onDate: '2027-05-01', venueSlug: 'venue', venueNameEn: 'Venue', venueNameJa: null,
    country: 'US', region: 'Kentucky', status: 'on_sale', dayDateStatus: 'confirmed', raceSlug: 'sample-race',
    raceNameEn: 'Sample Race', raceNameJa: null, grade: 'G1', localGrade: null, obstacle: false,
    dateStatus: 'confirmed', startsAt: null, distanceM: 2000, ...overrides,
  };
}

describe('rankBiggestRaceDays priority and balance', () => {
  it('never lets ungraded races outrank any graded race, even with higher count or country balance', () => {
    const candidates: HighlightCandidateRow[] = [
      row({ raceDaySlug: 'tokyo-2027-06-01', onDate: '2027-06-01', venueSlug: 'tokyo', country: 'JP', grade: 'L', raceSlug: 'jp-listed' }),
      ...Array.from({ length: 20 }, (_, i) =>
        row({ raceDaySlug: 'obihiro-2027-03-01', onDate: '2027-03-01', venueSlug: 'obihiro', country: 'JP', grade: null, localGrade: 'BG1', raceSlug: `banei-${i}` }),
      ),
      row({ raceDaySlug: 'us-1', onDate: '2027-02-01', venueSlug: 'u1', country: 'US', grade: 'G1', raceSlug: 'u1' }),
      row({ raceDaySlug: 'us-2', onDate: '2027-04-01', venueSlug: 'u2', country: 'US', grade: 'G1', raceSlug: 'u2' }),
      row({ raceDaySlug: 'us-3', onDate: '2027-07-01', venueSlug: 'u3', country: 'US', grade: 'G2', raceSlug: 'u3' }),
      row({ raceDaySlug: 'us-4', onDate: '2027-09-01', venueSlug: 'u4', country: 'US', grade: 'G3', raceSlug: 'u4' }),
    ];
    const ranked = rankBiggestRaceDays(candidates, 5);
    expect(ranked).toHaveLength(5);
    expect(ranked.some((d) => d.raceDaySlug === 'obihiro-2027-03-01')).toBe(false);
    expect(ranked.some((d) => d.raceDaySlug === 'tokyo-2027-06-01')).toBe(true);
  });

  it('guarantees at least 2 days per country when both US and JP have enough graded days and orders chronologically', () => {
    const candidates: HighlightCandidateRow[] = [
      row({ raceDaySlug: 'us-bc', onDate: '2027-10-30', venueSlug: 'belmont', country: 'US', grade: 'G1', raceSlug: 'bc-1' }),
      row({ raceDaySlug: 'us-bc', onDate: '2027-10-30', venueSlug: 'belmont', country: 'US', grade: 'G1', raceSlug: 'bc-2' }),
      row({ raceDaySlug: 'us-bc', onDate: '2027-10-30', venueSlug: 'belmont', country: 'US', grade: 'G1', raceSlug: 'bc-3' }),
      row({ raceDaySlug: 'us-derby', onDate: '2027-05-01', venueSlug: 'churchill', country: 'US', grade: 'G1', raceSlug: 'derby-1' }),
      row({ raceDaySlug: 'us-derby', onDate: '2027-05-01', venueSlug: 'churchill', country: 'US', grade: 'G1', raceSlug: 'derby-2' }),
      row({ raceDaySlug: 'us-trav', onDate: '2027-08-28', venueSlug: 'saratoga', country: 'US', grade: 'G1', raceSlug: 'trav-1' }),
      row({ raceDaySlug: 'us-trav', onDate: '2027-08-28', venueSlug: 'saratoga', country: 'US', grade: 'G1', raceSlug: 'trav-2' }),
      row({ raceDaySlug: 'jp-jbc', onDate: '2027-11-03', venueSlug: 'oi', country: 'JP', grade: 'G1', raceSlug: 'jbc-1' }),
      row({ raceDaySlug: 'jp-jbc', onDate: '2027-11-03', venueSlug: 'oi', country: 'JP', grade: 'G1', raceSlug: 'jbc-2' }),
      row({ raceDaySlug: 'jp-tokyo', onDate: '2027-05-30', venueSlug: 'tokyo', country: 'JP', grade: 'G1', raceSlug: 'tokyo-yushun' }),
    ];
    const ranked = rankBiggestRaceDays(candidates, 5);
    expect(ranked).toHaveLength(5);
    expect(ranked.filter((d) => d.country === 'US').length).toBeGreaterThanOrEqual(2);
    expect(ranked.filter((d) => d.country === 'JP').length).toBeGreaterThanOrEqual(2);
    const dates = ranked.map((d) => d.onDate);
    expect(dates).toEqual([...dates].sort());
  });
});

describe('rankBiggestRaceDays merging and headline selection', () => {
  it('merges consecutive days at the same venue with matching bestGrade into one card with date range', () => {
    const candidates: HighlightCandidateRow[] = [
      row({ raceDaySlug: 'belmont-2027-10-29', onDate: '2027-10-29', venueSlug: 'belmont', venueNameEn: 'Belmont Park', country: 'US', grade: 'G1', raceSlug: 'bc-juvenile', raceNameEn: 'BC Juvenile' }),
      row({ raceDaySlug: 'belmont-2027-10-30', onDate: '2027-10-30', venueSlug: 'belmont', venueNameEn: 'Belmont Park', country: 'US', grade: 'G1', raceSlug: 'bc-classic-1', raceNameEn: 'BC Classic' }),
      row({ raceDaySlug: 'belmont-2027-10-30', onDate: '2027-10-30', venueSlug: 'belmont', venueNameEn: 'Belmont Park', country: 'US', grade: 'G1', raceSlug: 'bc-classic-2', raceNameEn: 'BC Turf' }),
      row({ raceDaySlug: 'belmont-2027-11-05', onDate: '2027-11-05', venueSlug: 'belmont', venueNameEn: 'Belmont Park', country: 'US', grade: 'G1', raceSlug: 'other-g1' }),
      row({ raceDaySlug: 'belmont-2027-10-31', onDate: '2027-10-31', venueSlug: 'belmont', venueNameEn: 'Belmont Park', country: 'US', grade: 'G2', raceSlug: 'g2-sunday' }),
    ];
    const ranked = rankBiggestRaceDays(candidates, 5);
    const merged = ranked.find((d) => d.onDate === '2027-10-29');
    expect(merged?.endDate).toBe('2027-10-30');
    expect(merged?.daySlugs).toEqual(['belmont-2027-10-29', 'belmont-2027-10-30']);
    expect(merged?.g1Count).toBe(3);
    expect(merged?.raceCount).toBe(3);
    expect(merged?.raceDaySlug).toBe('belmont-2027-10-30');
    expect(merged?.headlineRace.slug).toBe('bc-classic-1');
    expect(ranked.some((d) => d.raceDaySlug === 'belmont-2027-11-05')).toBe(true);
    expect(ranked.some((d) => d.raceDaySlug === 'belmont-2027-10-31')).toBe(true);
  });

  it('prefers flat G1 over obstacle G1 and graded over ungraded as headline', () => {
    const candidates: HighlightCandidateRow[] = [
      row({ raceDaySlug: 'd1', grade: null, localGrade: 'BG1', raceSlug: 'aaa-local' }),
      row({ raceDaySlug: 'd1', grade: 'G1', obstacle: true, raceSlug: 'aaa-jump' }),
      row({ raceDaySlug: 'd1', grade: 'G1', obstacle: false, raceSlug: 'zzz-flat' }),
    ];
    expect(rankBiggestRaceDays(candidates, 5)[0]?.headlineRace.slug).toBe('zzz-flat');
  });

  it('does not let alphabetical country order pick a lower grade over a higher grade for limit=1 or limit=3', () => {
    const candidates: HighlightCandidateRow[] = [
      row({ raceDaySlug: 'jp-1', onDate: '2027-05-30', venueSlug: 'tokyo', country: 'JP', grade: 'G1', raceSlug: 'jp-g1' }),
      row({ raceDaySlug: 'jp-2', onDate: '2027-06-30', venueSlug: 'tokyo', country: 'JP', grade: 'G3', raceSlug: 'jp-g3' }),
      row({ raceDaySlug: 'us-1', onDate: '2027-05-01', venueSlug: 'churchill', country: 'US', grade: 'G1', raceSlug: 'us-g1-a' }),
      row({ raceDaySlug: 'us-2', onDate: '2027-06-05', venueSlug: 'belmont', country: 'US', grade: 'G1', raceSlug: 'us-g1-b' }),
    ];
    expect(rankBiggestRaceDays(candidates, 1).map((d) => d.raceDaySlug)).toEqual(['us-1']);
    expect(rankBiggestRaceDays(candidates, 3).map((d) => d.raceDaySlug)).toEqual(['us-1', 'jp-1', 'us-2']);
  });
});

describe('rankBiggestRaceDays headlineDate matching', () => {
  it('L11: exposes exact headlineDate and raceDaySlug matching the named headline race when merging consecutive days', () => {
    const candidates: HighlightCandidateRow[] = [
      row({
        raceDaySlug: 'nakayama-2027-04-17',
        onDate: '2027-04-17',
        venueSlug: 'nakayama',
        venueNameEn: 'Nakayama Racecourse',
        country: 'JP',
        grade: 'G1',
        obstacle: true,
        raceSlug: 'nakayama-grand-jump',
        raceNameEn: 'Nakayama Grand Jump',
      }),
      row({
        raceDaySlug: 'nakayama-2027-04-18',
        onDate: '2027-04-18',
        venueSlug: 'nakayama',
        venueNameEn: 'Nakayama Racecourse',
        country: 'JP',
        grade: 'G1',
        obstacle: false,
        raceSlug: 'satsuki-sho',
        raceNameEn: 'Satsuki Sho',
      }),
    ];
    const [merged] = rankBiggestRaceDays(candidates, 5);
    expect(merged?.onDate).toBe('2027-04-17');
    expect(merged?.endDate).toBe('2027-04-18');
    expect(merged?.headlineRace.nameEn).toBe('Satsuki Sho');
    expect(merged?.headlineDate).toBe('2027-04-18');
    expect(merged?.raceDaySlug).toBe('nakayama-2027-04-18');
  });
});
