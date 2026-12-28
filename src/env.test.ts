import { expect, it } from 'vitest';
import { parseEnv } from './env';

it('nêu tên biến bị thiếu', () => {
  expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
});

it('từ chối địa chỉ sai dạng', () => {
  expect(() => parseEnv({ DATABASE_URL: 'abc' })).toThrow(/DATABASE_URL/);
});

it('chấp nhận địa chỉ postgres hợp lệ', () => {
  const url = 'postgres://royal:royal@localhost:5433/royal';
  expect(parseEnv({ DATABASE_URL: url })).toEqual({ DATABASE_URL: url });
});

it('từ chối giao thức không phải postgres', () => {
  expect(() => parseEnv({ DATABASE_URL: 'http://localhost:5433/royal' })).toThrow(/DATABASE_URL/);
});

it('cắt khoảng trắng thừa quanh DATABASE_URL', () => {
  const url = 'postgres://royal:royal@localhost:5433/royal';
  expect(parseEnv({ DATABASE_URL: `  ${url}  ` })).toEqual({ DATABASE_URL: url });
});
