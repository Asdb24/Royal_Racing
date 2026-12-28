import { expect, it } from 'vitest';
import en from '../../messages/en.json';
import ja from '../../messages/ja.json';
import vi from '../../messages/vi.json';

const keys = (o: object, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? keys(v, `${p}${k}.`) : [`${p}${k}`],
  );

it('ba ngôn ngữ có cùng bộ khoá', () => {
  const expected = keys(en).sort();
  expect(keys(ja).sort()).toEqual(expected);
  expect(keys(vi).sort()).toEqual(expected);
});

it('không có chuỗi rỗng', () => {
  expect(JSON.stringify([en, ja, vi])).not.toContain('""');
});
