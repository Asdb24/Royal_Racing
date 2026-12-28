import crypto from 'node:crypto';

const ORDER_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ORDER_CODE_LENGTH = 8;

export function generateOrderCode(): string {
  let suffix = '';
  for (let i = 0; i < ORDER_CODE_LENGTH; i++) {
    suffix += ORDER_CODE_ALPHABET[crypto.randomInt(ORDER_CODE_ALPHABET.length)]!;
  }
  return `RR${suffix}`;
}
