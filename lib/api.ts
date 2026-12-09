import { NextResponse } from 'next/server';
import { sessionUserId, userIdFromHeader } from './auth';
import { getUser } from './queries';
import type { User } from './types';

/**
 * Общая обвязка REST API.
 *
 * Запрос авторизуется одинаково из браузера (кука с access-токеном) и из
 * внешнего клиента (заголовок Authorization: Bearer …) — в обоих случаях это
 * один и тот же JWT.
 */

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function authenticate(request: Request): Promise<User | null> {
  const id =
    (await userIdFromHeader(request.headers.get('authorization'))) ?? (await sessionUserId());
  if (!id) return null;
  return (await getUser(id)) ?? null;
}

/** Отдаём наружу только безопасные поля: ни хеша пароля, ни секрета TOTP. */
export function publicUser(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    city: user.city,
    avatar: user.avatar,
    birth_year: user.birth_year,
    parent_id: user.parent_id,
    is_admin: user.is_admin === 1,
    email_verified: Boolean(user.email_verified_at),
    two_factor_enabled: user.totp_enabled === 1,
  };
}

export async function body<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}
