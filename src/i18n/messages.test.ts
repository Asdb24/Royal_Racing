import { expect, it } from 'vitest';
import vi from '../../messages/vi.json';
import en from '../../messages/en.json';

const keys = (o: object, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? keys(v, `${p}${k}.`) : [`${p}${k}`],
  );

it('hai ngôn ngữ có cùng bộ khoá', () => {
  expect(keys(en).sort()).toEqual(keys(vi).sort());
});

it('không có chuỗi rỗng', () => {
  expect(JSON.stringify([vi, en])).not.toContain('""');
});
