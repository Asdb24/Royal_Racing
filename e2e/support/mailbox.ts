import { MAIL_API_URL } from './environment';
import type { CapturedMail } from './mail-catcher';

export async function findMail(
  toEmail: string,
  marker: string,
): Promise<CapturedMail | null> {
  const target = toEmail.trim().toLowerCase();
  const res = await fetch(`${MAIL_API_URL}/messages`);
  if (!res.ok) {
    throw new Error(`Mailbox request failed: ${res.status} ${res.statusText}`);
  }
  const list = (await res.json()) as CapturedMail[];
  const match = [...list]
    .reverse()
    .find(
      (m) =>
        m.to.some((addr) => addr.toLowerCase() === target) &&
        m.decoded.includes(marker),
    );
  return match ?? null;
}

export async function waitForMail(
  toEmail: string,
  marker: string,
  timeoutMs = 10_000,
): Promise<CapturedMail> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const match = await findMail(toEmail, marker);
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for mail to ${toEmail} containing "${marker}"`);
}

export function extractActionUrl(mail: CapturedMail, marker: string): string {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`https?://[^\\s"'<>]*${escaped}[^\\s"'<>]*`);
  const match = mail.decoded.match(re);
  if (!match?.[0]) {
    throw new Error(`No URL containing "${marker}" found in mail to ${mail.to.join(',')}`);
  }
  return match[0].replace(/&amp;/g, '&');
}
