import { authenticate, error, json, publicUser } from '@/lib/api';

/** GET /api/auth/me — кто я. Удобно, чтобы проверить токен. */
export async function GET(request: Request) {
  const me = await authenticate(request);
  if (!me) return error('Нужна авторизация', 401);
  return json(publicUser(me));
}
