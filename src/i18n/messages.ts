import type enAccount from '../../messages/en/account.json';
import type enAdmin from '../../messages/en/admin.json';
import type enAlerts from '../../messages/en/alerts.json';
import type enBallot from '../../messages/en/ballot.json';
import type enCheckout from '../../messages/en/checkout.json';
import type enCommon from '../../messages/en/common.json';
import type enCourses from '../../messages/en/courses.json';
import type enGate from '../../messages/en/gate.json';
import type enHelp from '../../messages/en/help.json';
import type enHome from '../../messages/en/home.json';
import type enHorses from '../../messages/en/horses.json';
import type enInvoices from '../../messages/en/invoices.json';
import type enJockeys from '../../messages/en/jockeys.json';
import type enLoadError from '../../messages/en/load-error.json';
import type enOrders from '../../messages/en/orders.json';
import type enPackages from '../../messages/en/packages.json';
import type enRaceDay from '../../messages/en/race-day.json';
import type enResale from '../../messages/en/resale.json';
import type enSeason from '../../messages/en/season.json';
import type enSeats from '../../messages/en/seats.json';
import type enTickets from '../../messages/en/tickets.json';
import type enTransfer from '../../messages/en/transfer.json';
import type enWaitlist from '../../messages/en/waitlist.json';
import type { Locale } from './routing';

export const MESSAGE_GROUPS = [
  'common',
  'account',
  'admin',
  'gate',
  'home',
  'season',
  'race-day',
  'seats',
  'courses',
  'horses',
  'jockeys',
  'help',
  'checkout',
  'orders',
  'tickets',
  'invoices',
  'load-error',
  'transfer',
  'waitlist',
  'ballot',
  'resale',
  'packages',
  'alerts',
] as const;

export type MessageGroup = (typeof MESSAGE_GROUPS)[number];

export type AppMessages = typeof enCommon &
  typeof enAccount &
  typeof enAdmin &
  typeof enGate &
  typeof enHome &
  typeof enSeason &
  typeof enRaceDay &
  typeof enSeats &
  typeof enCourses &
  typeof enHorses &
  typeof enJockeys &
  typeof enHelp &
  typeof enCheckout &
  typeof enOrders &
  typeof enTickets &
  typeof enInvoices &
  typeof enLoadError &
  typeof enTransfer &
  typeof enWaitlist &
  typeof enBallot &
  typeof enResale &
  typeof enPackages &
  typeof enAlerts;

export type MessageGroupMap = Record<MessageGroup, Record<string, unknown>>;

export async function loadLocaleGroupMessages(locale: Locale): Promise<MessageGroupMap> {
  const entries = await Promise.all(
    MESSAGE_GROUPS.map(async (group) => {
      const mod = (await import(`../../messages/${locale}/${group}.json`)) as {
        default: Record<string, unknown>;
      };
      return [group, mod.default] as const;
    }),
  );
  return Object.fromEntries(entries) as MessageGroupMap;
}

export async function loadMessages(locale: Locale): Promise<AppMessages> {
  const groups = await loadLocaleGroupMessages(locale);
  const merged: Record<string, unknown> = {};
  for (const group of MESSAGE_GROUPS) {
    Object.assign(merged, groups[group]);
  }
  return merged as AppMessages;
}
