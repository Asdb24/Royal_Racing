import { cache } from 'react';
import { cookies } from 'next/headers';
import {
  DISPLAY_PREFS_COOKIE,
  parseDisplayPrefsCookie,
  type DisplayPrefs,
} from '@/ui/display-prefs-cookie';

export const readServerDisplayPrefs = cache(async (): Promise<DisplayPrefs> => {
  const cookieStore = await cookies();
  return parseDisplayPrefsCookie(cookieStore.get(DISPLAY_PREFS_COOKIE)?.value);
});
