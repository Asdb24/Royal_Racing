import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  diffDays,
  projectTentativeDate,
  US_HOLIDAYS_2027,
} from './lib/tentative-date.mjs';

test('date arithmetic helpers work in UTC without DST drift', () => {
  assert.equal(addDays('2026-10-12', 364), '2027-10-11');
  assert.equal(addDays('2025-08-03', 728), '2027-08-01');
  assert.equal(addDays('2024-09-21', 1092), '2027-09-18');
  assert.equal(addDays('2026-03-07', 364), '2027-03-06');
  assert.equal(diffDays('2026-10-12', '2027-10-11'), 364);
  assert.equal(diffDays('2027-12-25', '2027-12-26'), 1);
  assert.equal(diffDays('2027-10-11', '2026-10-12'), -364);
});

test('projects 2026, 2025, and 2024 base dates by multiples of 364 days', () => {
  assert.equal(projectTentativeDate('2026-06-20'), '2027-06-19');
  assert.equal(projectTentativeDate('2026-10-12'), '2027-10-11');
  assert.equal(projectTentativeDate('2025-08-03'), '2027-08-01');
  assert.equal(projectTentativeDate('2024-09-21'), '2027-09-18');
  // 2026-12-31 + 364 = 2027-12-30 (stays inside 2027)
  assert.equal(projectTentativeDate('2026-12-31'), '2027-12-30');
});

test('shifts US races falling on Christmas Day (2027-12-25) to 2027-12-26', () => {
  assert.equal(
    projectTentativeDate('2026-12-26', { country: 'US' }),
    '2027-12-26',
  );
  // 2025-12-27 + 728 = 2027-12-25 -> shifted to 2027-12-26
  assert.equal(
    projectTentativeDate('2025-12-27', { country: 'US' }),
    '2027-12-26',
  );
  // 2026-12-25 + 364 = 2027-12-24 (not Christmas Day, stays 2027-12-24)
  assert.equal(
    projectTentativeDate('2026-12-25', { country: 'US' }),
    '2027-12-24',
  );
  // Japan does NOT shift Christmas Day (Nakayama Daishogai runs Dec 25, 2027)
  assert.equal(
    projectTentativeDate('2026-12-26', { country: 'JP' }),
    '2027-12-25',
  );
});

test('maps US holiday-linked races to the exact 2027 holiday date', () => {
  assert.equal(US_HOLIDAYS_2027.memorial_day, '2027-05-31');
  assert.equal(US_HOLIDAYS_2027.independence_day, '2027-07-04');
  assert.equal(US_HOLIDAYS_2027.labor_day, '2027-09-06');
  assert.equal(US_HOLIDAYS_2027.thanksgiving, '2027-11-25');

  // Auto-detects 2026 US holiday base dates
  assert.equal(
    projectTentativeDate('2026-05-25', { country: 'US' }),
    '2027-05-31',
  );
  assert.equal(
    projectTentativeDate('2026-07-04', { country: 'US' }),
    '2027-07-04',
  );
  assert.equal(
    projectTentativeDate('2026-09-07', { country: 'US' }),
    '2027-09-06',
  );
  assert.equal(
    projectTentativeDate('2026-11-26', { country: 'US' }),
    '2027-11-25',
  );
  // Also respects explicit holiday key
  assert.equal(
    projectTentativeDate('2026-11-27', { country: 'US', holiday: 'thanksgiving' }),
    '2027-11-25',
  );
  // Explicit holiday offset (e.g., Black Friday = thanksgiving + 1, Thanksgiving Saturday = +2)
  assert.equal(
    projectTentativeDate('2026-11-27', { country: 'US', holiday: 'thanksgiving', holidayOffset: 1 }),
    '2027-11-26',
  );
});

test('snaps US tentative date outside official 2027 meet window to nearest same-weekday meeting date', () => {
  const meetWindows = [
    { start: '2027-04-24', end: '2027-06-27', weekdays: [0, 3, 4, 5, 6] },
  ];
  // 2026-07-04 (Sat) -> +364 = 2027-07-03 (Sat), outside window ending Sun 2027-06-27
  // Wait: if holiday=null (disable holiday auto-map for July 4 test):
  assert.equal(
    projectTentativeDate('2026-07-04', { country: 'US', holiday: false, meetWindows }),
    '2027-06-26', // nearest Saturday inside window
  );
  // Date already inside a meet window on a racing weekday stays unchanged
  assert.equal(
    projectTentativeDate('2026-06-20', { country: 'US', meetWindows }),
    '2027-06-19',
  );
  // Date inside meet window but NOT a racing weekday (e.g. Tuesday 2027-06-22) snaps to nearest same-weekday or nearest racing date?
  // Per brief: "ngày tính ra nằm ngoài mùa họp: chọn ngày họp gần nhất, cùng thứ."
  // If projected is 2027-07-04 (Sun), nearest Sunday in meet window is 2027-06-27
  assert.equal(
    projectTentativeDate('2026-07-05', { country: 'US', meetWindows }),
    '2027-06-27',
  );

  // Fallback: when a full-year meet has NO matching weekday (e.g., Pimlico 2027 is Sat-Sun only),
  // snap to the nearest valid racing date inside the meet window.
  const pimlico2027 = [{ start: '2027-05-22', end: '2027-05-23', weekdays: [0, 6] }];
  assert.equal(
    projectTentativeDate('2026-05-15', { country: 'US', meetWindows: pimlico2027 }),
    '2027-05-22',
  );
});

test('snaps JP tentative date to nearest official 2027 JRA venue meeting date', () => {
  const tokyoDates = [
    '2027-10-09',
    '2027-10-10',
    '2027-10-11',
    '2027-10-16',
    '2027-10-17',
  ];
  // October Stakes: 2026-10-12 + 364 = 2027-10-11 (Tokyo races on 2027-10-11 -> kept!)
  assert.equal(
    projectTentativeDate('2026-10-12', { country: 'JP', venueDates: tokyoDates }),
    '2027-10-11',
  );

  // If projected date is NOT in venueDates, snap to nearest date for that exact venue
  const hanshinDates = ['2027-09-12', '2027-09-18', '2027-09-19'];
  // 2026-09-12 (Sat) + 364 = 2027-09-11 (Sat), not racing -> nearest is 2027-09-12 (1 day away)
  assert.equal(
    projectTentativeDate('2026-09-12', { country: 'JP', venueDates: hanshinDates }),
    '2027-09-12',
  );

  // On exact tie, pick earlier date deterministically
  const kyotoDates = ['2027-10-30', '2027-11-01'];
  assert.equal(
    projectTentativeDate('2026-11-01', { country: 'JP', venueDates: kyotoDates }),
    '2027-10-30',
  );
});

test('rejects invalid date formats and non-2027 targets cleanly', () => {
  assert.throws(() => projectTentativeDate('2026-13-01'));
  assert.throws(() => projectTentativeDate('not-a-date'));
  assert.throws(() => projectTentativeDate('2027-05-01', { targetYear: 2027 }));
});
