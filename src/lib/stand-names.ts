import en from '../../messages/en/common.json' with { type: 'json' };
import ja from '../../messages/ja/common.json' with { type: 'json' };
import vi from '../../messages/vi/common.json' with { type: 'json' };

export type StandCode = 'bend' | 'main' | 'finish' | 'standing';
export type TrackDirection = 'left' | 'right' | 'straight';

/** Message key under `common.course`. A straight course has no bend, so its stands have names of their own. */
export function standNameKey<C extends StandCode>(code: C, direction: TrackDirection) {
  return direction === 'straight' ? (`straightStands.${code}` as const) : (`stands.${code}` as const);
}

/** The same names for documents written outside a page: invoices, mail and calendar files. */
export function standDisplayName(code: StandCode, direction: TrackDirection) {
  const group = direction === 'straight' ? 'straightStands' : 'stands';
  return {
    en: en.common.course[group][code],
    ja: ja.common.course[group][code],
    vi: vi.common.course[group][code],
  };
}
