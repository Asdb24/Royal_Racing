import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';

/** Shown once per section, in place of the reminder controls, to people who cannot use them yet. */
export function AlertSignInNotice({
  viewerState,
  returnPath,
}: {
  viewerState: 'guest' | 'unverified';
  returnPath: string;
}) {
  const t = useTranslations('alerts');
  const isGuest = viewerState === 'guest';
  return (
    <div className="mt-4 space-y-3">
      <p className="max-w-[65ch] text-base text-muted">{isGuest ? t('guestHint') : t('unverifiedHint')}</p>
      <Link
        href={isGuest ? `/sign-in?next=${encodeURIComponent(returnPath)}` : '/verify'}
        className={buttonClasses('quiet')}
      >
        {isGuest ? t('guestSignInLink') : t('unverifiedLink')}
      </Link>
    </div>
  );
}
