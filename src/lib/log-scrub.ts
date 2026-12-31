import { isSecretName, isSecretParam } from './log-secret-names';

export const REDACTED = '[redacted]';
const MAX_STRING_LEN = 400;
/** Longer text is cut before it is searched, so one huge message cannot hold up the server. */
export const MAX_SCANNED_LEN = 8_000;
const MAX_DECODE_ROUNDS = 3;

const ASCII_ESCAPE_RE = /%([0-7][0-9a-f])/gi;
const ENCODED_SIGN_RE = /%(?:25)*(?:2f|3a|3d|40)/i;
// A name is read from its first letter only, which keeps the search linear.
const PAIR_START_RE = /(?<![a-z0-9_.-])([a-z0-9_.-]+)(?:\\?["'])?\s*([:=])\s*/gi;
const PAIR_VALUE_RE = /\\"(?:(?!\\").)*\\"|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s&]+/y;
const REST_OF_LINE_RE = /[^\r\n\u2028\u2029]+/y;
const HEADER_WITH_PARTS_RE = /^(?:proxy-)?authorization$|^(?:set-)?cookie$/i;

const BEARER_ENCODED_RE = /\b(Bearer|Basic)(?:\+|%(?:25)*(?:20|09))+[A-Za-z0-9\-._~+/:%=]{3,}/gi;
// Case-sensitive mixed-case check ([a-z][A-Z]) avoids applying /i so prose like "Basic Summary" is untouched.
const BEARER_VALUE_RE =
  /\b([Bb][Ee][Aa][Rr][Ee][Rr]|[Bb][Aa][Ss][Ii][Cc])\s+(?:(?=[A-Za-z0-9\-._~+/:%=]{0,120}(?:[0-9._~+/=:-]|[a-z][A-Z]))[A-Za-z0-9\-._~+/:%=]{6,}|[A-Za-z0-9\-._~+/:%=]{16,})/g;
// A password may hold / ? or #, so for services everything up to the last @ goes.
const SERVICE_URL_RE = /\b((?:postgres(?:ql)?|smtps?|mysql|rediss?|mongodb|amqps?)(?:\+[a-z]+)?:\/\/)\S+@/gi;
const URL_USERINFO_RE = /([a-z][a-z0-9+.-]{0,20}:\/\/)(?:[^/\s?#]+|[^\s:/?#@]+:[^\s/]*)@/gi;
const EMAIL_VALUE_RE = /(?<![a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const KNOWN_TOKEN_RE = /\b(?:tok|sk|rk|whsec|sig)_[A-Za-z0-9_-]{6,}\b/gi;
const JWT_RE = /\b(?:ey|ew)[A-Za-z0-9_-]{4,}\.(?:ey|ew)[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*/g;
const APP_TOKEN_RE =
  /\b(?:RRV1\.[A-Za-z0-9-]{3,40}\.[A-Za-z0-9_-]{16,}|RR1\.[A-Za-z0-9-]{3,40}\.\d+\.[A-Za-z0-9_-]{16,}|RRA1\.\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{16,})\b/g;
const SENSITIVE_PATH_RE = /(\/(?:tickets\/transfer|invoices\/verify|auth\/reset-password)\/)([^?#\s]+)/gi;
const SENSITIVE_PATH_REMAINDER_RE = /(\/(?:tickets\/transfer|invoices\/verify|auth\/reset-password)\/)(.+)/gis;
const ENCODED_SENSITIVE_PATH_RE =
  /(\/(?:tickets(?:\/|%(?:25)*2f)transfer|invoices(?:\/|%(?:25)*2f)verify|auth(?:\/|%(?:25)*2f)reset-password)(?:\/|%(?:25)*2f))([^?#\s]+)/gi;
const LINE_SEPARATORS_RE = /[\r\n\u2028\u2029]+/g;

export function scrubSensitiveUrlPath(
  path: string,
  opts: { wholePathRemainder?: boolean } = {},
): string {
  const pathScrubbed = opts.wholePathRemainder
    ? path.replace(SENSITIVE_PATH_REMAINDER_RE, `$1${REDACTED}`)
    : path.replace(ENCODED_SENSITIVE_PATH_RE, `$1${REDACTED}`).replace(SENSITIVE_PATH_RE, `$1${REDACTED}`);
  return pathScrubbed
    .replace(JWT_RE, REDACTED)
    .replace(APP_TOKEN_RE, REDACTED)
    .replace(KNOWN_TOKEN_RE, REDACTED)
    .replace(EMAIL_VALUE_RE, REDACTED)
    .replace(LINE_SEPARATORS_RE, ' ');
}

/** Undoes repeated encoding, so a secret cannot hide behind %253D. Null when it never ends. */
export function decodeFully(value: string): string | null {
  let current = value;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
    const next = current.replace(ASCII_ESCAPE_RE, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    if (next === current) return current;
    current = next;
  }
  return /%[0-7][0-9a-f]/i.test(current) ? null : current;
}

function decodeWord(word: string): string {
  if (!ENCODED_SIGN_RE.test(word)) return word;
  return decodeFully(word)?.replace(/\s/g, '+') ?? REDACTED;
}

/** An address that was cut may have lost the @ that marks what stood before it as a password. */
function hideCutAddress(text: string): string {
  const wordStart = text.search(/\S*$/);
  const address = text.indexOf('://', wordStart);
  return address === -1 ? text : `${text.slice(0, address + 3)}${REDACTED}`;
}

function hidePairs(text: string): string {
  let out = '';
  let copied = 0;
  PAIR_START_RE.lastIndex = 0;
  for (let match = PAIR_START_RE.exec(text); match; match = PAIR_START_RE.exec(text)) {
    const [, name = '', sign] = match;
    const valueStart = PAIR_START_RE.lastIndex;
    const isParam = sign === '=' && /[?&]/.test(text[match.index - 1] ?? '');
    if (!(isParam ? isSecretParam(name) : isSecretName(name))) continue;
    const isHeader = sign === ':' && HEADER_WITH_PARTS_RE.test(name) && !/["'\\]/.test(text[valueStart] ?? '');
    const valueRe = isHeader ? REST_OF_LINE_RE : PAIR_VALUE_RE;
    valueRe.lastIndex = valueStart;
    if (!valueRe.test(text)) continue;
    out += text.slice(copied, valueStart) + REDACTED;
    copied = valueRe.lastIndex;
    PAIR_START_RE.lastIndex = copied;
  }
  return out + text.slice(copied);
}

export function scrubString(input: string): string {
  const isCut = input.length > MAX_SCANNED_LEN;
  const scanned = isCut ? hideCutAddress(input.slice(0, MAX_SCANNED_LEN)) : input;
  const readable = scanned
    .replace(ENCODED_SENSITIVE_PATH_RE, `$1${REDACTED}`)
    .replace(/\S+/g, decodeWord)
    .replace(SERVICE_URL_RE, `$1${REDACTED}@`)
    .replace(URL_USERINFO_RE, `$1${REDACTED}@`);
  const scrubbed = scrubSensitiveUrlPath(hidePairs(readable))
    .replace(BEARER_ENCODED_RE, `$1 ${REDACTED}`)
    .replace(BEARER_VALUE_RE, `$1 ${REDACTED}`)
    .replace(JWT_RE, REDACTED)
    .replace(APP_TOKEN_RE, REDACTED)
    .replace(EMAIL_VALUE_RE, REDACTED)
    .replace(KNOWN_TOKEN_RE, REDACTED)
    .replace(LINE_SEPARATORS_RE, ' ');
  return scrubbed.length > MAX_STRING_LEN || isCut
    ? `${scrubbed.slice(0, MAX_STRING_LEN)}...`
    : scrubbed;
}
