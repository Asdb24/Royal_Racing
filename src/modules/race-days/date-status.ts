export type DateStatus = 'confirmed' | 'tentative';

/**
 * Resolves a race day's date_status from the statuses of its races:
 * confirmed when at least one race on that day is confirmed, otherwise tentative.
 */
export function resolveRaceDayDateStatus(raceStatuses: Iterable<DateStatus>): DateStatus {
  for (const status of raceStatuses) {
    if (status === 'confirmed') {
      return 'confirmed';
    }
  }
  return 'tentative';
}
