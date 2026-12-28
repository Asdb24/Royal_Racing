import { describe, expect, it } from 'vitest';
import { parseDatabaseEnv, parseEnv } from './env';

const VALID_ENV = {
  DATABASE_URL: 'postgres://royal:royal@localhost:5433/royal',
  AUTH_SECRET: 'a'.repeat(32),
  APP_URL: 'http://localhost:3000',
  SMTP_URL: 'smtp://127.0.0.1:1025',
  MAIL_FROM: 'Royal Racing <noreply@royal-racing.example>',
};

describe('parseDatabaseEnv', () => {
  it('nêu tên biến bị thiếu', () => {
    expect(() => parseDatabaseEnv({})).toThrow(/DATABASE_URL/);
  });

  it('từ chối địa chỉ sai dạng hoặc sai giao thức', () => {
    expect(() => parseDatabaseEnv({ DATABASE_URL: 'abc' })).toThrow(/DATABASE_URL/);
    expect(() => parseDatabaseEnv({ DATABASE_URL: 'http://localhost:5433/royal' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('chấp nhận địa chỉ postgres hợp lệ', () => {
    const url = 'postgres://royal:royal@localhost:5433/royal';
    expect(parseDatabaseEnv({ DATABASE_URL: url })).toEqual({ DATABASE_URL: url });
  });
});

describe('parseEnv', () => {
  it('nêu tên từng biến bắt buộc bị thiếu', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({})).toThrow(/AUTH_SECRET/);
    expect(() => parseEnv({})).toThrow(/APP_URL/);
    expect(() => parseEnv({})).toThrow(/SMTP_URL/);
    expect(() => parseEnv({})).toThrow(/MAIL_FROM/);
  });

  it('từ chối AUTH_SECRET ngắn hơn 32 ký tự', () => {
    expect(() => parseEnv({ ...VALID_ENV, AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
  });

  it('từ chối APP_URL, SMTP_URL và MAIL_FROM không hợp lệ', () => {
    expect(() => parseEnv({ ...VALID_ENV, APP_URL: 'ftp://localhost:3000' })).toThrow(/APP_URL/);
    expect(() => parseEnv({ ...VALID_ENV, SMTP_URL: 'http://127.0.0.1:1025' })).toThrow(/SMTP_URL/);
    expect(() => parseEnv({ ...VALID_ENV, MAIL_FROM: 'not-an-email' })).toThrow(/MAIL_FROM/);
  });

  it('chấp nhận cấu hình đầy đủ và phân tích TRUSTED_PROXIES tuỳ chọn', () => {
    expect(parseEnv(VALID_ENV)).toEqual({ ...VALID_ENV, TRUSTED_PROXIES: [] });
    expect(parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: ' 127.0.0.1, 10.0.0.1 , ' })).toEqual({
      ...VALID_ENV,
      TRUSTED_PROXIES: ['127.0.0.1', '10.0.0.1'],
    });
  });
});
