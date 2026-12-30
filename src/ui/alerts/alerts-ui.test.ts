import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { AccountAlertRow } from '@/ui/alerts/account-alert-row';
import { AlertSignInNotice } from '@/ui/alerts/alert-sign-in-notice';
import { RemindMeControl } from '@/ui/alerts/remind-me-control';
import { UnsubscribeView } from '@/ui/alerts/unsubscribe-view';

const actionStateMock = vi.hoisted(() => ({
  next: null as readonly [unknown, unknown, boolean] | null,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useActionState: (action: unknown, initial: unknown) => {
      if (actionStateMock.next) {
        const value = actionStateMock.next;
        actionStateMock.next = null;
        return value;
      }
      return [initial, action, false];
    },
  };
});

afterEach(() => {
  actionStateMock.next = null;
});

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/alerts/form-actions', () => ({
  remindMeFormAction: vi.fn(),
  updateRaceAlertFormAction: vi.fn(),
  deleteRaceAlertFormAction: vi.fn(),
  unsubscribeAlertFormAction: vi.fn(),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

async function renderEnglish(node: ReactNode) {
  const messages = await loadMessages('en');
  return renderToStaticMarkup(createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' }, node));
}

async function testSignInNotice() {
  const returnPath = '/race-days/tokyo-2027-05-30';
  const guestHtml = await renderEnglish(createElement(AlertSignInNotice, { viewerState: 'guest', returnPath }));
  expect(guestHtml).toContain('Sign in to set reminder');
  expect(guestHtml).toContain('/sign-in?next=%2Frace-days%2Ftokyo-2027-05-30');
  const unverifiedHtml = await renderEnglish(createElement(AlertSignInNotice, { viewerState: 'unverified', returnPath }));
  expect(unverifiedHtml).toContain('Verify email');
  expect(unverifiedHtml).toContain('href="/verify"');
}

async function testRemindMeControl() {
  const render = (initialAlert: ComponentProps<typeof RemindMeControl>['initialAlert']) =>
    renderEnglish(
      createElement(RemindMeControl, {
        targetKind: 'race_day',
        targetId: 1,
        targetLabel: 'Race day: May 30, 2027 at Tokyo Racecourse',
        returnPath: '/race-days/tokyo-2027-05-30',
        locale: 'en',
        initialAlert,
      }),
    );
  const offHtml = await render(null);
  expect(offHtml).toContain('Remind me');
  expect(offHtml).toContain('Save reminder');
  expect(offHtml).not.toContain('Remove reminder');
  const onHtml = await render({
    id: 7,
    flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: true },
  });
  expect(onHtml).toContain('Reminder on');
  expect(onHtml).toContain('Remove reminder');
}

async function testUnsubscribeStates() {
  const messages = await loadMessages('en');
  const activeHtml = renderToStaticMarkup(
    createElement(
      Provider,
      { locale: 'en', messages, timeZone: 'UTC' },
      createElement(UnsubscribeView, {
        token: 'RRA1.1.abc.sig',
        locale: 'en',
        preview: {
          status: 'active', alertId: 1, targetKind: 'race_series', onDate: null,
          venueNameEn: null, venueNameJa: null, seriesNameEn: 'Tokyo Yushun', seriesNameJa: '東京優駿',
        },
      }),
    ),
  );
  expect(activeHtml).toContain('Nothing changes until you press the button below.');
  expect(activeHtml).toContain('Tokyo Yushun');
  expect(activeHtml).toContain('Stop this reminder');

  const removedHtml = renderToStaticMarkup(
    createElement(
      Provider,
      { locale: 'en', messages, timeZone: 'UTC' },
      createElement(UnsubscribeView, {
        token: 'RRA1.1.abc.sig',
        locale: 'en',
        preview: {
          status: 'already_removed', alertId: 1, targetKind: null, onDate: null,
          venueNameEn: null, venueNameJa: null, seriesNameEn: null, seriesNameJa: null,
        },
      }),
    ),
  );
  expect(removedHtml).toContain('already been removed');

  const invalidHtml = renderToStaticMarkup(
    createElement(
      Provider,
      { locale: 'en', messages, timeZone: 'UTC' },
      createElement(UnsubscribeView, { token: 'bad', locale: 'en', preview: null }),
    ),
  );
  expect(invalidHtml).toContain('invalid or has expired');
  expect(invalidHtml).toContain('href="/account#alerts"');
}

describe('race alerts UI states', () => {
  it('tells guests and unverified people what to do first', testSignInNotice);
  it('offers removal only when a reminder is on', testRemindMeControl);
  it('renders active, already_removed, and invalid states on UnsubscribeView', testUnsubscribeStates);

  it('adds a space before sr-only label and shares busy state across AccountAlertRow actions', async () => {
    const html = await renderEnglish(
      createElement(AccountAlertRow, {
        alert: {
          id: 9,
          userId: 'u1',
          raceDayId: 1,
          raceSeriesId: null,
          targetKind: 'race_day',
          raceDaySlug: 'tokyo-2027-05-30',
          onDate: '2027-05-30',
          venueNameEn: 'Tokyo Racecourse',
          venueNameJa: '東京競馬場',
          seriesNameEn: null,
          seriesNameJa: null,
          notifyOnSale: true,
          notifyDateConfirmed: true,
          notifyTimeChanged: false,
          createdAt: new Date('2027-04-01T00:00:00Z'),
        },
        emailVerified: true,
        locale: 'en',
        removeAction: vi.fn(),
        isRemoving: true,
      }),
    );
    expect(html).toContain('Stop reminder <span class="sr-only">');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-busy="true"');
    const busyCount = (html.match(/aria-busy="true"/g) ?? []).length;
    expect(busyCount).toBe(2);
    expect(html).not.toMatch(/<button[^>]*\sdisabled(?:=|\s|>)/);
  });
});

describe('race alerts error recovery and disclosure behavior', () => {
  it('keeps retry form visible on non-INVALID_TOKEN unsubscribe errors (C-15)', async () => {
    const preview = {
      status: 'active' as const, alertId: 1, targetKind: 'race_series' as const, onDate: null,
      venueNameEn: null, venueNameJa: null, seriesNameEn: 'Tokyo Yushun', seriesNameJa: '東京優駿',
    };
    actionStateMock.next = [
      { attemptId: 1, status: 'error', errorCode: 'NOT_FOUND', alertId: null, flags: { notifyOnSale: true, notifyDateConfirmed: true, notifyTimeChanged: true } },
      vi.fn(),
      false,
    ];
    const retryHtml = await renderEnglish(
      createElement(UnsubscribeView, { token: 'RRA1.1.abc.sig', locale: 'en', preview }),
    );
    expect(retryHtml).toContain('data-rr-form-error-summary=""');
    expect(retryHtml).toContain('This reminder could not be found.');
    expect(retryHtml).toContain('<form');
    expect(retryHtml).toContain('Stop this reminder');

    actionStateMock.next = [
      { attemptId: 1, status: 'error', errorCode: 'INVALID_TOKEN', alertId: null, flags: { notifyOnSale: true, notifyDateConfirmed: true, notifyTimeChanged: true } },
      vi.fn(),
      false,
    ];
    const invalidHtml = await renderEnglish(
      createElement(UnsubscribeView, { token: 'RRA1.1.abc.sig', locale: 'en', preview }),
    );
    expect(invalidHtml).toContain('invalid or has expired');
    expect(invalidHtml).not.toContain('<form');
  });

  it('does not lock details open in SSR on RemindMeControl error state (C-28)', async () => {
    actionStateMock.next = [
      { attemptId: 1, status: 'error', errorCode: 'ALERT_LIMIT_EXCEEDED', alertId: null, flags: { notifyOnSale: true, notifyDateConfirmed: true, notifyTimeChanged: true } },
      vi.fn(),
      false,
    ];
    const html = await renderEnglish(
      createElement(RemindMeControl, {
        targetKind: 'race_day',
        targetId: 1,
        targetLabel: 'Race day: May 30, 2027 at Tokyo Racecourse',
        returnPath: '/race-days/tokyo-2027-05-30',
        locale: 'en',
        initialAlert: null,
      }),
    );
    expect(html).not.toMatch(/<details[^>]*\sopen(?:=|\s|>)/);
    expect(html).toContain('data-rr-form-error-summary=""');
  });
});
