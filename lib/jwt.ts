import { SignJWT, jwtVerify, type JWTPayload } from 'jose';

/**
 * JWT для сессий. Подписываем HS256 общим секретом: отдельного сервиса
 * выдачи ключей тут нет, а симметричной подписи достаточно, пока токен
 * проверяет то же приложение, что его выдало.
 *
 * Токенов два:
 *  - access  — короткий, лежит в httpOnly-куке и в заголовке Authorization
 *              для REST API;
 *  - refresh — длинный, только в куке, меняется на новый access.
 */

export const ACCESS_TTL = '30m';
export const REFRESH_TTL = '30d';
export const ACCESS_COOKIE = 'es_access';
export const REFRESH_COOKIE = 'es_refresh';

export type TokenKind = 'access' | 'refresh' | 'mfa';

export type SessionClaims = JWTPayload & {
  sub: string;
  kind: TokenKind;
  /** Прошёл ли второй фактор. Токен с false даёт доступ только к вводу кода. */
  mfa: boolean;
};

function key(): Uint8Array {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Не задан AUTH_SECRET — без него подписывать токены нельзя.');
    }
    // Для локальной разработки хватает постоянного значения.
    return new TextEncoder().encode('dev-secret-eventsphere-at-least-32-bytes-long');
  }
  if (value.length < 32 && process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_SECRET короче 32 символов — для HS256 это слишком мало.');
  }
  return new TextEncoder().encode(value);
}

const ISSUER = 'eventsphere';

export async function signToken(userId: number, kind: TokenKind, mfa: boolean): Promise<string> {
  return new SignJWT({ kind, mfa })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(String(userId))
    .setIssuer(ISSUER)
    .setAudience(ISSUER)
    .setIssuedAt()
    .setExpirationTime(kind === 'refresh' ? REFRESH_TTL : kind === 'mfa' ? '10m' : ACCESS_TTL)
    .sign(key());
}

/** Разбирает и проверяет токен. null — подпись не сошлась или срок истёк. */
export async function readToken(token: string | undefined, kind: TokenKind): Promise<SessionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify<SessionClaims>(token, key(), {
      issuer: ISSUER,
      audience: ISSUER,
    });
    if (payload.kind !== kind) return null;
    const id = Number(payload.sub);
    return Number.isFinite(id) && id > 0 ? payload : null;
  } catch {
    return null;
  }
}
