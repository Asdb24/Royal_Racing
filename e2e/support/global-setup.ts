import { MAIL_API_URL, SMTP_URL } from './environment';
import { startMailCatcher } from './mail-catcher';

export default async function globalSetup(): Promise<() => Promise<void>> {
  return startMailCatcher(Number(new URL(SMTP_URL).port), Number(new URL(MAIL_API_URL).port));
}
