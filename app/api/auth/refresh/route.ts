import { cookies } from 'next/headers';
import { body, error, json } from '@/lib/api';
import { issueTokens } from '@/lib/auth';
import { REFRESH_COOKIE, readToken } from '@/lib/jwt';
import { getUser } from '@/lib/queries';

/** POST /api/auth/refresh — новая пара токенов по refresh-токену. */
export async function POST(request: Request) {
  const payload = await body<{ refresh_token?: string }>(request);
  const token = payload?.refresh_token ?? (await cookies()).get(REFRESH_COOKIE)?.value;

  const claims = await readToken(token, 'refresh');
  if (!claims) return error('Refresh-токен недействителен', 401);

  // Аккаунт могли удалить уже после выдачи токена.
  const user = await getUser(Number(claims.sub));
  if (!user) return error('Refresh-токен недействителен', 401);

  return json(await issueTokens(user.id));
}
