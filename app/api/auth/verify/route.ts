import { NextResponse } from 'next/server';
import { consumeEmailToken, startSession } from '@/lib/auth';

/**
 * GET /api/auth/verify?token=… — сюда ведёт ссылка из письма.
 *
 * Обработчик, а не страница: куки сессии разрешено ставить только в
 * route handler или server action, при обычном рендере — нельзя.
 */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token');
  const origin = new URL(request.url).origin;

  const userId = token ? await consumeEmailToken(token) : null;
  if (!userId) return NextResponse.redirect(`${origin}/verify?expired=1`);

  // Почта подтверждена — сразу впускаем, второй раз пароль не спрашиваем.
  await startSession(userId);
  return NextResponse.redirect(`${origin}/?verified=1`);
}
