const SECRET_PARTS = [
  'password',
  'passwd',
  'passphrase',
  'token',
  'secret',
  'cookie',
  'signature',
  'apikey',
  'credential',
  'authorization',
] as const;
const SECRET_LAST_WORDS = new Set(['pass', 'pwd', 'auth', 'key', 'sig', 'session']);
const CODE_OWNERS = new Set(['auth', 'authorization', 'otp', 'reset', 'verification', 'login']);
/** Keys that name a row or a job. They help when reading a log and open nothing. */
const HARMLESS_KEY_OWNERS = new Set(['dedupe', 'idempotency', 'primary', 'foreign']);
const PERSONAL_PARTS = ['email', 'name', 'taxid', 'address', 'card', 'session', 'sig'] as const;
const PERSONAL_FIELDS = new Set(['to', 'from']);
const VISIBLE_FIELDS = new Set(['requestid', 'filename', 'errorname']);
const HIDDEN_PARAMS = new Set(['email', 'redirect', 'callback', 'callbackurl']);

/** dbPass, DB_PASS and db-pass all read as "db", "pass". */
function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Whole words such as pass or key count, parts of a word do not: "bypass" is no secret. */
export function isSecretName(name: string): boolean {
  const words = wordsOf(name);
  const last = words.at(-1);
  if (last === undefined) return false;
  const owner = words.at(-2) ?? '';
  if (last === 'key' && HARMLESS_KEY_OWNERS.has(owner)) return false;
  if (last === 'code') return CODE_OWNERS.has(owner);
  if (last === 'id' && owner === 'session') return true;
  const joined = words.join('');
  return SECRET_LAST_WORDS.has(last) || SECRET_PARTS.some((part) => joined.includes(part));
}

/** In an address, ?code= is a sign-in code. In plain text, code=42P01 is a database error. */
export function isSecretParam(name: string): boolean {
  const words = wordsOf(name);
  return isSecretName(name) || words.at(-1) === 'code' || HIDDEN_PARAMS.has(words.join(''));
}

export function isHiddenField(name: string): boolean {
  const joined = wordsOf(name).join('');
  if (VISIBLE_FIELDS.has(joined)) return false;
  return isSecretName(name)
    || PERSONAL_FIELDS.has(joined)
    || PERSONAL_PARTS.some((part) => joined.includes(part));
}
