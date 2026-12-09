import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE, readToken, signToken } from '@/lib/jwt';

/**
 * Продление сессии. Access-токен живёт 30 минут — это короткий срок
 * намеренно: если он утёк, им недолго можно пользоваться. Чтобы человеку
 * не приходилось входить заново каждые полчаса, здесь, до отрисовки
 * страницы, истёкший access меняется на новый по refresh-токену.
 */
export async function proxy(request: NextRequest) {
  const access = request.cookies.get(ACCESS_COOKIE)?.value;
  if (await readToken(access, 'access')) return NextResponse.next();

  const refresh = request.cookies.get(REFRESH_COOKIE)?.value;
  const claims = await readToken(refresh, 'refresh');
  if (!claims) return NextResponse.next();

  const fresh = await signToken(Number(claims.sub), 'access', true);
  // Новая кука нужна и текущему запросу, и браузеру.
  request.cookies.set(ACCESS_COOKIE, fresh);
  const response = NextResponse.next({ request });
  response.cookies.set(ACCESS_COOKIE, fresh, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 60,
  });
  return response;
}

export const config = {
  // Статику и картинки трогать незачем.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

export default proxy;
