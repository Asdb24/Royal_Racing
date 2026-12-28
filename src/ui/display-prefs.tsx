'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import type { DisplayPrefs as DisplayPrefsValue, TextSizePref } from '@/ui/display-prefs-cookie';
import {
  getDisplayPrefsSnapshot,
  setDisplayPrefs,
  subscribeDisplayPrefs,
} from '@/ui/display-prefs-store';

const TEXT_SIZES: readonly TextSizePref[] = ['normal', 'large', 'largest'];

function CheckMark({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0">
      <path
        d="M3 8.5L6.5 12L13 4.5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PrefOption({
  type,
  name,
  value,
  checked,
  label,
  onToggle,
}: {
  type: 'radio' | 'checkbox';
  name: string;
  value?: string;
  checked: boolean;
  label: string;
  onToggle: (nextChecked: boolean) => void;
}) {
  const stateClasses = checked
    ? 'border-ink bg-ink font-medium text-paper'
    : 'border-field bg-surface text-ink hover:bg-mist';

  return (
    <label
      className={`relative inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center gap-1.5 rounded-[6px] border px-4 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-ink ${stateClasses}`}
    >
      <input
        type={type}
        name={name}
        value={value}
        checked={checked}
        onChange={(event) => onToggle(event.target.checked)}
        className="sr-only"
      />
      <CheckMark visible={checked} />
      <span>{label}</span>
    </label>
  );
}

export function DisplayPrefs({
  initialPrefs,
}: {
  initialPrefs: DisplayPrefsValue;
}) {
  const t = useTranslations('prefs');
  const prefs = useSyncExternalStore(
    subscribeDisplayPrefs,
    getDisplayPrefsSnapshot,
    () => initialPrefs,
  );

  return (
    <div role="group" className="grid gap-4" aria-label={t('heading')}>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-2.5 text-base font-semibold text-ink">
          {t('textSize')}
        </legend>
        <div className="flex flex-wrap gap-1.5">
          {TEXT_SIZES.map((size) => (
            <PrefOption
              key={size}
              type="radio"
              name="rr-text-size"
              value={size}
              checked={prefs.size === size}
              label={t(size)}
              onToggle={() => setDisplayPrefs({ ...prefs, size })}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-2.5 text-base font-semibold text-ink">
          {t('otherOptions')}
        </legend>
        <div className="flex flex-wrap gap-1.5">
          <PrefOption
            type="checkbox"
            name="rr-high-contrast"
            checked={prefs.contrast === 'high'}
            label={t('contrast')}
            onToggle={(checked) =>
              setDisplayPrefs({ ...prefs, contrast: checked ? 'high' : 'default' })
            }
          />
          <PrefOption
            type="checkbox"
            name="rr-stop-motion"
            checked={prefs.motion === 'off'}
            label={t('nomotion')}
            onToggle={(checked) =>
              setDisplayPrefs({ ...prefs, motion: checked ? 'off' : 'default' })
            }
          />
        </div>
      </fieldset>
    </div>
  );
}
