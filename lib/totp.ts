import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238) — второй фактор через Google Authenticator и аналоги.
 * Алгоритм короткий, зависимостей не требует: HMAC-SHA1 от номера
 * 30-секундного окна, из результата берём 6 цифр.
 */

const DIGITS = 6;
const PERIOD = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateSecret(): string {
  const bytes = randomBytes(20);
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  let secret = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    secret += ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  }
  return secret;
}

function fromBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) bits += ALPHABET.indexOf(ch).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function codeFor(secret: string, counter: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', fromBase32(secret)).update(buf).digest();
  // Динамическое усечение из RFC 4226: младшие 4 бита указывают смещение.
  const offset = hmac[hmac.length - 1] & 0x0f;
  const value = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(value % 10 ** DIGITS).padStart(DIGITS, '0');
}

export function currentCode(secret: string, at = Date.now()): string {
  return codeFor(secret, Math.floor(at / 1000 / PERIOD));
}

/**
 * Проверка кода. Допускаем соседние окна (±30 с): часы на телефоне и на
 * сервере почти никогда не совпадают до секунды.
 */
export function verifyCode(secret: string, input: string, at = Date.now()): boolean {
  const code = input.replace(/\D/g, '');
  if (code.length !== DIGITS) return false;
  const counter = Math.floor(at / 1000 / PERIOD);
  for (const shift of [-1, 0, 1]) {
    const expected = Buffer.from(codeFor(secret, counter + shift));
    const actual = Buffer.from(code);
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) return true;
  }
  return false;
}

/** Ссылка для QR-кода: её понимают все приложения-аутентификаторы. */
export function otpauthUrl(secret: string, email: string) {
  const label = encodeURIComponent(`EventSphere:${email}`);
  const params = new URLSearchParams({
    secret,
    issuer: 'EventSphere',
    algorithm: 'SHA1',
    digits: String(DIGITS),
    period: String(PERIOD),
  });
  return `otpauth://totp/${label}?${params}`;
}

/** Резервные коды — на случай потери телефона. Каждый срабатывает один раз. */
export function generateBackupCodes(count = 8): string[] {
  return Array.from({ length: count }, () => randomBytes(5).toString('hex').toUpperCase());
}
