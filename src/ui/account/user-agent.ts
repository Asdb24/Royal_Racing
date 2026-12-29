export function summarizeUserAgent(
  userAgent: string | null | undefined,
  fallback: string,
): string {
  if (!userAgent || userAgent.trim().length === 0) return fallback;

  let browser = '';
  if (/Edg\//i.test(userAgent)) browser = 'Edge';
  else if (/Firefox\//i.test(userAgent)) browser = 'Firefox';
  else if (/Chrome\//i.test(userAgent) && !/Chromium\//i.test(userAgent)) browser = 'Chrome';
  else if (/Safari\//i.test(userAgent) && !/Chrome\//i.test(userAgent)) browser = 'Safari';

  let os = '';
  if (/iPhone|iPad|iPod/i.test(userAgent)) os = 'iOS';
  else if (/Android/i.test(userAgent)) os = 'Android';
  else if (/Windows/i.test(userAgent)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(userAgent)) os = 'macOS';
  else if (/Linux/i.test(userAgent)) os = 'Linux';

  if (browser && os) return `${browser} · ${os}`;
  if (browser) return browser;
  if (os) return os;
  return fallback;
}
