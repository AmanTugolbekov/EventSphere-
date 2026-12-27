import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { all, one, run, transaction } from './db';
import { isDbId } from './validate';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  readToken,
  signToken,
  type SessionClaims,
} from './jwt';
import type { User } from './types';

/**
 * Авторизация: пароли через scrypt из стандартной библиотеки Node,
 * сессия — пара JWT (access + refresh) в httpOnly-куках. Тот же access-токен
 * принимает и REST API в заголовке Authorization, поэтому внешнему клиенту
 * не нужны куки.
 */

const MFA_COOKIE = 'es_mfa';
const DAY = 24 * 60 * 60;

// ---- Пароли -----------------------------------------------------------------

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}

// ---- Сессия -----------------------------------------------------------------

function cookieOptions(maxAge: number) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    maxAge,
  };
}

/** Полноценный вход: второй фактор уже пройден (или не включён). */
export async function startSession(userId: number) {
  const store = await cookies();
  store.set(ACCESS_COOKIE, await signToken(userId, 'access', true), cookieOptions(30 * 60));
  store.set(REFRESH_COOKIE, await signToken(userId, 'refresh', true), cookieOptions(30 * DAY));
  store.delete(MFA_COOKIE);
}

/** Пароль сошёлся, но ждём код из приложения-аутентификатора. */
export async function startMfaChallenge(userId: number) {
  const store = await cookies();
  store.set(MFA_COOKIE, await signToken(userId, 'mfa', false), cookieOptions(10 * 60));
}

export async function pendingMfaUserId(): Promise<number | null> {
  const store = await cookies();
  const claims = await readToken(store.get(MFA_COOKIE)?.value, 'mfa');
  return claims ? Number(claims.sub) : null;
}

export async function endSession() {
  const store = await cookies();
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, MFA_COOKIE]) store.delete(name);
}

/** id пользователя из access-токена. Продление делает middleware.ts. */
export async function sessionUserId(): Promise<number | null> {
  const store = await cookies();
  const claims = await readToken(store.get(ACCESS_COOKIE)?.value, 'access');
  return claims?.mfa ? Number(claims.sub) : null;
}

/** Для REST API: токен из заголовка Authorization: Bearer … */
export async function userIdFromHeader(header: string | null): Promise<number | null> {
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1];
  const claims: SessionClaims | null = await readToken(token, 'access');
  return claims?.mfa ? Number(claims.sub) : null;
}

export async function issueTokens(userId: number) {
  return {
    access_token: await signToken(userId, 'access', true),
    refresh_token: await signToken(userId, 'refresh', true),
    token_type: 'Bearer' as const,
    expires_in: 30 * 60,
  };
}

// ---- Одноразовые токены ------------------------------------------------------

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function stamp(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString().slice(0, 19).replace('T', ' ');
}

export async function issueEmailToken(userId: number): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  // Предыдущие ссылки гасим: действующей должна остаться одна.
  await run(`DELETE FROM auth_tokens WHERE user_id = ? AND kind = 'email_verify'`, [userId]);
  await run(
    `INSERT INTO auth_tokens (user_id, kind, token_hash, expires_at)
     VALUES (?, 'email_verify', ?, ?)`,
    [userId, digest(token), stamp(DAY * 1000)],
  );
  return token;
}

/** Возвращает id подтверждённого пользователя или null. */
export async function consumeEmailToken(token: string): Promise<number | null> {
  const row = await one<{ id: number; user_id: number; expires_at: string | null }>(
    `SELECT id, user_id, expires_at FROM auth_tokens
     WHERE kind = 'email_verify' AND token_hash = ? AND used_at IS NULL`,
    [digest(token)],
  );
  if (!row) return null;
  if (row.expires_at && row.expires_at < stamp()) return null;

  await run(`UPDATE auth_tokens SET used_at = ? WHERE id = ?`, [stamp(), row.id]);
  await run(`UPDATE users SET email_verified_at = ? WHERE id = ?`, [stamp(), row.user_id]);
  return row.user_id;
}

export async function storeBackupCodes(userId: number, codes: string[]) {
  await run(`DELETE FROM auth_tokens WHERE user_id = ? AND kind = 'backup_code'`, [userId]);
  for (const code of codes) {
    await run(
      `INSERT INTO auth_tokens (user_id, kind, token_hash) VALUES (?, 'backup_code', ?)`,
      [userId, digest(code)],
    );
  }
}

/** Резервный код действует один раз. */
export async function consumeBackupCode(userId: number, code: string): Promise<boolean> {
  const row = await one<{ id: number }>(
    `SELECT id FROM auth_tokens
     WHERE user_id = ? AND kind = 'backup_code' AND token_hash = ? AND used_at IS NULL`,
    [userId, digest(code.trim().toUpperCase())],
  );
  if (!row) return false;
  await run(`UPDATE auth_tokens SET used_at = ? WHERE id = ?`, [stamp(), row.id]);
  return true;
}

export async function backupCodesLeft(userId: number): Promise<number> {
  const row = await one<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM auth_tokens
     WHERE user_id = ? AND kind = 'backup_code' AND used_at IS NULL`,
    [userId],
  );
  return row?.n ?? 0;
}

// ---- Второй фактор -----------------------------------------------------------

export async function setTotpSecret(userId: number, secret: string) {
  await run('UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?', [secret, userId]);
}

export async function enableTotp(userId: number) {
  await run('UPDATE users SET totp_enabled = 1 WHERE id = ?', [userId]);
}

export async function disableTotp(userId: number) {
  await run('UPDATE users SET totp_secret = NULL, totp_enabled = 0 WHERE id = ?', [userId]);
  await run(`DELETE FROM auth_tokens WHERE user_id = ? AND kind = 'backup_code'`, [userId]);
}

// ---- Аккаунты ---------------------------------------------------------------

export type SignUpInput = {
  name: string;
  email: string;
  password: string;
  birthYear: number;
};

export async function findUserByEmail(email: string): Promise<User | undefined> {
  return one<User>('SELECT * FROM users WHERE lower(email) = lower(?)', [email.trim()]);
}

export async function createAccount(input: SignUpInput): Promise<number> {
  const result = await run(
    `INSERT INTO users (name, email, password_hash, birth_year, city)
     VALUES (?, ?, ?, ?, 'Бишкек')`,
    [input.name.trim(), input.email.trim().toLowerCase(), hashPassword(input.password), input.birthYear],
  );
  return Number(result.lastInsertRowid);
}

export async function updateAccount(
  userId: number,
  patch: Partial<Pick<User, 'name' | 'city' | 'avatar' | 'birth_year'>>,
) {
  const fields = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (!fields.length) return;
  const sql = `UPDATE users SET ${fields.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`;
  await run(sql, [...fields.map(([, v]) => v), userId]);
}

/**
 * Удаляет аккаунт вместе со следами: детские профили, записи на события,
 * а у организатора — его события с записями на них. Порядок важен: сначала
 * то, что ссылается, потом то, на что ссылаются.
 */
export async function deleteAccount(userId: number) {
  const family = 'SELECT id FROM users WHERE id = ? OR parent_id = ?';
  const organizers = `SELECT id FROM organizers WHERE user_id IN (${family})`;
  const ids = [userId, userId];

  await transaction([
    {
      sql: `DELETE FROM registrations
            WHERE attendee_id IN (${family}) OR booked_by_id IN (${family})
               OR event_id IN (SELECT id FROM events WHERE organizer_id IN (${organizers}))`,
      params: [...ids, ...ids, ...ids],
    },
    { sql: `DELETE FROM events WHERE organizer_id IN (${organizers})`, params: ids },
    { sql: `DELETE FROM organizers WHERE user_id IN (${family})`, params: ids },
    // Токены входа уходят вместе с пользователем: у них ON DELETE CASCADE.
    { sql: 'DELETE FROM users WHERE parent_id = ?', params: [userId] },
    { sql: 'DELETE FROM users WHERE id = ?', params: [userId] },
  ]);
}

/**
 * Вход через Google. Аккаунт ищем сначала по идентификатору Google, затем по
 * почте — чтобы человек, который сперва зарегистрировался паролем, вошёл в
 * тот же профиль, а не завёл второй.
 */
export async function upsertGoogleUser(profile: {
  sub: string;
  email: string;
  name: string;
}): Promise<{ id: number; needsBirthYear: boolean }> {
  const bySub = await one<User>('SELECT * FROM users WHERE google_sub = ?', [profile.sub]);
  if (bySub) return { id: bySub.id, needsBirthYear: !bySub.birth_year };

  const byEmail = await findUserByEmail(profile.email);
  if (byEmail) {
    await run('UPDATE users SET google_sub = ? WHERE id = ?', [profile.sub, byEmail.id]);
    return { id: byEmail.id, needsBirthYear: !byEmail.birth_year };
  }

  // Почту Google уже проверил сам — отдельное письмо не нужно.
  // birth_year заполним на следующем шаге: Google его не отдаёт, а вся
  // возрастная логика приложения на нём держится.
  const result = await run(
    `INSERT INTO users (name, email, google_sub, birth_year, city, email_verified_at)
     VALUES (?, ?, ?, 0, 'Бишкек', ?)`,
    [profile.name || profile.email.split('@')[0], profile.email.toLowerCase(), profile.sub, stamp()],
  );
  return { id: Number(result.lastInsertRowid), needsBirthYear: true };
}

export async function setBirthYear(userId: number, year: number) {
  await run('UPDATE users SET birth_year = ? WHERE id = ?', [year, userId]);
}

// ---- Детские профили ---------------------------------------------------------

export async function addChild(parentId: number, name: string, birthYear: number) {
  await run('INSERT INTO users (name, birth_year, city, parent_id) VALUES (?, ?, ?, ?)', [
    name.trim(),
    birthYear,
    'Бишкек',
    parentId,
  ]);
}

export async function removeChild(parentId: number, childId: number) {
  if (!isDbId(childId)) return;
  // Удалить можно только своего ребёнка.
  const child = await one<User>('SELECT * FROM users WHERE id = ? AND parent_id = ?', [childId, parentId]);
  if (!child) return;
  await deleteAccount(child.id);
}

/** Для экрана «кто уже в системе» в демо-режиме. */
export async function accountsWithPassword(): Promise<Pick<User, 'id' | 'name' | 'email'>[]> {
  return all<Pick<User, 'id' | 'name' | 'email'>>(
    `SELECT id, name, email FROM users
     WHERE password_hash IS NOT NULL AND email IS NOT NULL
     ORDER BY id LIMIT 5`,
  );
}

// ---- Google OAuth -------------------------------------------------------------

export function googleEnabled() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function googleRedirectUri(origin: string) {
  return `${origin}/api/auth/callback/google`;
}

export function googleAuthUrl(origin: string, state: string) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: googleRedirectUri(origin),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/** Меняет код на токены и достаёт профиль из id_token. */
export async function exchangeGoogleCode(code: string, origin: string) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      redirect_uri: googleRedirectUri(origin),
      grant_type: 'authorization_code',
    }),
  });
  if (!response.ok) throw new Error(`Google вернул ${response.status}`);

  const data = (await response.json()) as { id_token?: string };
  if (!data.id_token) throw new Error('Google не прислал id_token');

  // Токен получен напрямую от Google по TLS в обмен на наш секрет, поэтому
  // подпись можно не перепроверять — достаточно разобрать полезную часть.
  const payload = JSON.parse(
    Buffer.from(data.id_token.split('.')[1], 'base64url').toString('utf8'),
  ) as { sub: string; email?: string; name?: string; email_verified?: boolean };

  if (!payload.sub || !payload.email) throw new Error('В профиле Google нет почты');
  return { sub: payload.sub, email: payload.email, name: payload.name ?? '' };
}
