import { expect } from '@playwright/test';
import { extractActionUrl, waitForMail } from './mailbox';

const INVITE_PATH = '/tickets/transfer/';

/** Reads the newest invite from the mail its recipient got; earlier invites to the same person are passed as `seen`. */
export async function readInviteToken(recipientEmail: string, seen: readonly string[] = []): Promise<string> {
  let token = '';
  await expect
    .poll(async () => {
      const link = new URL(extractActionUrl(await waitForMail(recipientEmail, INVITE_PATH), INVITE_PATH));
      token = decodeURIComponent(link.pathname.slice(link.pathname.indexOf(INVITE_PATH) + INVITE_PATH.length));
      return token.length > 0 && !seen.includes(token);
    }, { timeout: 15_000 })
    .toBe(true);
  return token;
}
