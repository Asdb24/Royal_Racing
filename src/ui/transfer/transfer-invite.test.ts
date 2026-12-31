import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransferInvitePageData } from '@/app/[locale]/tickets/transfer/[token]/transfer-page-data';
import { generateMetadata } from '@/app/[locale]/tickets/transfer/[token]/page';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import { selectInviteErrors, TransferInviteActions } from './transfer-invite-actions';
import { TransferInviteView } from './transfer-invite-view';

const actionStateMock = vi.hoisted(() => ({
  queue: [] as Array<readonly [unknown, unknown, boolean]>,
}));
const useStateMock = vi.hoisted(() => ({
  queue: [] as Array<readonly [unknown, unknown]>,
}));
const formStatusMock = vi.hoisted(() => ({
  pending: false,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useActionState: (action: unknown, initial: unknown) => {
      if (actionStateMock.queue.length > 0) {
        return actionStateMock.queue.shift()!;
      }
      return [initial, action, false];
    },
    useState: (initial: unknown) => {
      if (useStateMock.queue.length > 0) {
        return useStateMock.queue.shift()!;
      }
      return actual.useState(initial);
    },
  };
});

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    useFormStatus: () => ({
      pending: formStatusMock.pending,
      data: null,
      method: null,
      action: null,
    }),
  };
});

afterEach(() => {
  actionStateMock.queue = [];
  useStateMock.queue = [];
  formStatusMock.pending = false;
});

vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: Locale; namespace: string }) => {
    const messages = (await loadMessages(locale)) as unknown as Record<string, Record<string, string>>;
    const ns = messages[namespace] ?? {};
    return (key: string) => ns[key] ?? key;
  },
}));
vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/tickets/transfer-invite-actions', () => ({
  acceptTransferAction: vi.fn(),
  declineTransferAction: vi.fn(),
  switchAccountForTransferAction: vi.fn(),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const SECRET_TOKEN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';

function makeData(overrides: Partial<TransferInvitePageData> = {}): TransferInvitePageData {
  return {
    token: SECRET_TOKEN,
    preview: {
      transferId: 12,
      status: 'pending',
      effectiveStatus: 'pending',
      senderDisplayName: 'Alice Sender',
      toEmailMasked: 'b***@e***.com',
      expiresAt: new Date('2027-04-28T14:00:00Z'),
      viewerMatch: 'matched',
      eventSummary: {
        raceDaySlug: 'tokyo-2027-05-30',
        onDate: '2027-05-30',
        firstRaceAt: new Date('2027-05-30T06:40:00Z'),
        venueNameEn: 'Tokyo Racecourse',
        venueNameJa: '東京競馬場',
        venueTimezone: 'Asia/Tokyo',
        standCode: 'main',
        standKind: 'reserved',
        seatLabel: 'A12',
      },
    },
    raceNameEn: 'Tokyo Yushun',
    raceNameJa: '東京優駿',
    raceDayStatus: 'on_sale',
    venueSlug: 'tokyo',
    venueSurface: ['turf'],
    venueDirection: 'left',
    nowIso: '2027-04-26T14:00:00Z',
    viewerCurrentEmailMasked: 'b***@e***.com',
    viewerIsDemo: false,
    atDailyLimit: false,
    dailyLimit: 6,
    ...overrides,
  };
}

async function renderInvite(locale: Locale, data: TransferInvitePageData): Promise<string> {
  const messages = await loadMessages(locale);
  return renderToStaticMarkup(
    createElement(Provider, { locale, messages, timeZone: 'Asia/Tokyo' },
      createElement(TransferInviteView, { data, locale }),
    ),
  );
}

describe('transfer invite metadata', () => {
  it.each(['en', 'ja', 'vi'] as const)('never includes token in title or description and sets noindex (%s)', async (locale) => {
    const meta = await generateMetadata({
      params: Promise.resolve({ locale, token: SECRET_TOKEN }),
    });
    expect(String(meta.title ?? '')).not.toContain(SECRET_TOKEN);
    expect(String(meta.description ?? '')).not.toContain(SECRET_TOKEN);
    expect(meta.robots).toEqual({ index: false, follow: false });
  });
});

describe('TransferInviteView viewer and action states', () => {
  it('renders ready state with race day, seat, sender, accept and decline, and consequence', async () => {
    const html = await renderInvite('en', makeData());
    expect(html).toContain('Tokyo Yushun');
    expect(html).toContain('Tokyo Racecourse');
    expect(html).toContain('A12');
    expect(html).toContain('Alice Sender');
    expect(html).toContain('Accept ticket');
    expect(html).toContain('Decline');
    expect(html).toContain('refund still goes to the original buyer');
    // Token must only live in hidden inputs with name="token", never anywhere else in HTML
    const withoutHiddenTokenInputs = html.replace(
      new RegExp(`<input[^>]*type="hidden"[^>]*name="token"[^>]*value="${SECRET_TOKEN}"[^>]*>`, 'g'),
      '',
    );
    expect(html).toMatch(new RegExp(`<input[^>]*type="hidden"[^>]*name="token"[^>]*value="${SECRET_TOKEN}"`));
    expect(withoutHiddenTokenInputs).not.toContain(SECRET_TOKEN);
  });

  it('shows demo note on ready state for demo viewers', async () => {
    const html = await renderInvite('en', makeData({ viewerIsDemo: true }));
    expect(html).toContain('Demo transfer links');
  });

  it('renders signed-out state with sign-in link keeping next path', async () => {
    const base = makeData();
    const html = await renderInvite('en', makeData({
      preview: { ...base.preview!, viewerMatch: 'anonymous' },
      viewerCurrentEmailMasked: null,
    }));
    expect(html).toContain('Sign in to accept');
    expect(html).toContain('/sign-in?next=');
    expect(html).toContain('Create an account');
  });

  it('renders wrong-account sign-out form, unverified, and sender views clearly', async () => {
    const base = makeData();
    const wrongHtml = await renderInvite('en', makeData({
      preview: { ...base.preview!, viewerMatch: 'wrong_email', toEmailMasked: 'r***@e***.com' },
      viewerCurrentEmailMasked: 'o***@e***.com',
    }));
    expect(wrongHtml).toContain('Wrong account signed in');
    expect(wrongHtml).toContain('r***@e***.com');
    expect(wrongHtml).toContain('o***@e***.com');
    expect(wrongHtml).toContain('<form');
    expect(wrongHtml).toContain('Sign out and switch account');

    const unverifiedHtml = await renderInvite('en', makeData({
      preview: { ...base.preview!, viewerMatch: 'unverified' },
    }));
    expect(unverifiedHtml).toContain('Verify your email first');

    const senderHtml = await renderInvite('en', makeData({
      preview: { ...base.preview!, viewerMatch: 'is_sender' },
    }));
    expect(senderHtml).toContain('You sent this ticket');
  });
});

describe('TransferInviteView closed and edge states', () => {
  it('renders expired, taken back, declined, accepted, returned, and cancelled_by_system states', async () => {
    const base = makeData();
    const cases: Array<[TransferInvitePageData['preview'] extends infer P ? P extends { effectiveStatus: infer S } ? S : never : never, string]> = [
      ['expired', 'This invite has expired'],
      ['recalled', 'The sender took this invite back'],
      ['declined', 'This invite was declined'],
      ['accepted', 'This ticket has already been accepted'],
      ['returned', 'This ticket was returned to the sender'],
      ['cancelled_by_system', 'This invite is no longer active'],
    ];
    for (const [status, expected] of cases) {
      const html = await renderInvite('en', makeData({
        preview: { ...base.preview!, status, effectiveStatus: status },
      }));
      expect(html, status).toContain(expected);
      expect(html, status).not.toContain('Accept ticket');
    }
  });

  it('renders race day cancelled, race day closed, and daily limit states', async () => {
    const cancelledHtml = await renderInvite('en', makeData({ raceDayStatus: 'cancelled' }));
    expect(cancelledHtml).toContain('This race day was cancelled');
    expect(cancelledHtml).not.toContain('Accept ticket');

    const closedHtml = await renderInvite('en', makeData({ raceDayStatus: 'finished' }));
    expect(closedHtml).toContain('Transfers are closed for this race day');
    expect(closedHtml).not.toContain('Accept ticket');

    const limitHtml = await renderInvite('en', makeData({ atDailyLimit: true, dailyLimit: 6 }));
    expect(limitHtml).toContain('Daily ticket limit reached');
    expect(limitHtml).toContain('6');
    expect(limitHtml).toContain('Decline');
    expect(limitHtml).not.toContain('Accept ticket');
  });

  it('renders not-found state with demo hint for demo viewers in ja and vi', async () => {
    const enHtml = await renderInvite('en', makeData({ preview: null, viewerIsDemo: true, viewerCurrentEmailMasked: null }));
    expect(enHtml).toContain('Transfer link not found');
    expect(enHtml).toContain('demo visitors cannot open');
    expect(enHtml).toContain('href="/season"');
    expect(enHtml).not.toContain('href="/tickets"');

    const jaHtml = await renderInvite('ja', makeData());
    expect(jaHtml).toContain('東京優駿');
    expect(jaHtml).toContain('チケットを受け取る');

    const viHtml = await renderInvite('vi', makeData());
    expect(viHtml).toContain('Nhận vé');
    expect(viHtml).toContain('Từ chối');
  });
});

describe('TransferInviteView switch-account failure', () => {
  it('shows signOutFailed alert when switching accounts fails', async () => {
    const base = makeData();
    const html = await renderInvite('en', makeData({
      preview: { ...base.preview!, viewerMatch: 'wrong_email', toEmailMasked: 'r***@e***.com' },
      viewerCurrentEmailMasked: 'o***@e***.com',
    }));
    expect(html).not.toContain('Could not sign out automatically');

    const messages = await loadMessages('en');
    const failedHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(TransferInviteView, {
          data: makeData({
            preview: { ...base.preview!, viewerMatch: 'wrong_email', toEmailMasked: 'r***@e***.com' },
            viewerCurrentEmailMasked: 'o***@e***.com',
          }),
          locale: 'en',
          switchFailed: true,
        }),
      ),
    );
    expect(failedHtml).toContain('Could not sign out automatically');
    expect(failedHtml).toContain('role="alert"');
  });
});

describe('TransferInviteActions error summaries (C-01)', () => {
  it('renders declineState.errors even when lastAttemptSource is untouched', async () => {
    const messages = await loadMessages('en');
    actionStateMock.queue = [
      [{ status: 'idle', attemptId: 0, message: null, errorCode: null, errors: [], fieldErrors: {}, values: {} }, vi.fn(), false],
      [{ status: 'error', attemptId: 1, message: 'Decline failed', errorCode: 'NOT_FOUND', errors: [{ message: 'Decline failed' }], fieldErrors: {}, values: {} }, vi.fn(), false],
    ];
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(TransferInviteActions, {
          token: SECRET_TOKEN,
          locale: 'en',
          canAccept: true,
          viewerIsDemo: false,
        }),
      ),
    );
    expect(html).toContain('Decline failed');
    const summaryCount = (html.match(/data-rr-form-error-summary=""/g) ?? []).length;
    expect(summaryCount).toBe(2);
  });

  it('hides stale errors, mounts persistent status banner, and sets aria-busy only on active button while busy', async () => {
    const messages = await loadMessages('en');
    actionStateMock.queue = [
      [{ status: 'error', attemptId: 1, message: 'Accept failed', errorCode: 'NOT_FOUND', errors: [{ message: 'Accept failed' }], fieldErrors: {}, values: {} }, vi.fn(), true],
      [{ status: 'error', attemptId: 1, message: 'Decline failed', errorCode: 'NOT_FOUND', errors: [{ message: 'Decline failed' }], fieldErrors: {}, values: {} }, vi.fn(), false],
    ];
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(TransferInviteActions, {
          token: SECRET_TOKEN,
          locale: 'en',
          canAccept: true,
          viewerIsDemo: false,
        }),
      ),
    );
    expect(html).toContain('data-rr-form-status=""');
    expect(html).not.toContain('Accept failed');
    expect(html).not.toContain('Decline failed');
    const buttons = html.match(/<button\b[^>]*type="submit"[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain('aria-disabled="true"');
    expect(buttons[0]).toContain('aria-busy="true"');
    expect(buttons[1]).toContain('aria-disabled="true"');
    expect(buttons[1]).not.toContain('aria-busy="true"');
    expect(html).not.toMatch(/<button[^>]*\sdisabled(?:=|\s|>)/);
  });
});

describe('selectInviteErrors and lastAttemptSource filtering', () => {
  it('shows only the lastAttemptSource errors', async () => {
    const acceptErr = [{ message: 'Accept failed' }];
    const declineErr = [{ message: 'Decline failed' }];
    expect(selectInviteErrors(acceptErr, declineErr, 'accept')).toEqual({ accept: acceptErr, decline: [] });
    expect(selectInviteErrors(acceptErr, declineErr, 'decline')).toEqual({ accept: [], decline: declineErr });

    const messages = await loadMessages('en');
    const acceptState = { status: 'error', attemptId: 1, message: 'Accept failed', errorCode: 'NOT_FOUND', errors: acceptErr, fieldErrors: {}, values: {} };
    const declineState = { status: 'error', attemptId: 2, message: 'Decline failed', errorCode: 'NOT_FOUND', errors: declineErr, fieldErrors: {}, values: {} };

    actionStateMock.queue = [[acceptState, vi.fn(), false], [declineState, vi.fn(), false]];
    useStateMock.queue = [['accept', vi.fn()]];
    const onlyAcceptHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(TransferInviteActions, { token: SECRET_TOKEN, locale: 'en', canAccept: true, viewerIsDemo: false }),
      ),
    );
    expect(onlyAcceptHtml).toContain('Accept failed');
    expect(onlyAcceptHtml).not.toContain('Decline failed');

    actionStateMock.queue = [[acceptState, vi.fn(), false], [declineState, vi.fn(), false]];
    useStateMock.queue = [['decline', vi.fn()]];
    const onlyDeclineHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(TransferInviteActions, { token: SECRET_TOKEN, locale: 'en', canAccept: true, viewerIsDemo: false }),
      ),
    );
    expect(onlyDeclineHtml).toContain('Decline failed');
    expect(onlyDeclineHtml).not.toContain('Accept failed');
  });
});

describe('TransferInviteView wrong-account pending submit button', () => {
  it('renders SubmitButton with aria-disabled, aria-busy, and Signing out... while pending', async () => {
    formStatusMock.pending = true;
    const base = makeData();
    const html = await renderInvite('en', makeData({
      preview: { ...base.preview!, viewerMatch: 'wrong_email', toEmailMasked: 'r***@e***.com' },
      viewerCurrentEmailMasked: 'o***@e***.com',
    }));
    const btnMatch = html.match(/<button\b[^>]*type="submit"[^>]*>[\s\S]*?<\/button>/);
    expect(btnMatch).not.toBeNull();
    expect(btnMatch![0]).toContain('Signing out...');
    expect(btnMatch![0]).toContain('aria-disabled="true"');
    expect(btnMatch![0]).toContain('aria-busy="true"');
    expect(btnMatch![0]).not.toMatch(/\sdisabled(?:=|\s|>)/);
  });
});
