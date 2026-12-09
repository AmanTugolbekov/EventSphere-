import { z } from 'zod';
import { body, error, json, publicUser } from '@/lib/api';
import { consumeBackupCode, findUserByEmail, issueTokens, verifyPassword } from '@/lib/auth';
import { verifyCode } from '@/lib/totp';

const Login = z.object({
  email: z.email(),
  password: z.string().min(1),
  /** Код второго фактора: нужен, если он включён у аккаунта. */
  code: z.string().trim().optional(),
});

/**
 * POST /api/auth/login — выдаёт пару JWT для внешних клиентов.
 * Браузеру это не нужно: он входит формой и получает те же токены в куках.
 */
export async function POST(request: Request) {
  const parsed = Login.safeParse(await body(request));
  if (!parsed.success) return error('Нужны email и password', 422);

  const user = await findUserByEmail(parsed.data.email);
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    // Один и тот же ответ на «нет такого» и «пароль не тот»:
    // иначе по ответам можно перебрать, какие адреса зарегистрированы.
    return error('Неверная почта или пароль', 401);
  }
  if (!user.email_verified_at) {
    return error('Почта не подтверждена — перейдите по ссылке из письма', 403);
  }

  if (user.totp_enabled === 1) {
    const code = parsed.data.code;
    if (!code) return error('Нужен код второго фактора', 401);
    const ok =
      verifyCode(user.totp_secret ?? '', code) || (await consumeBackupCode(user.id, code));
    if (!ok) return error('Код второго фактора не подошёл', 401);
  }

  return json({ ...(await issueTokens(user.id)), user: publicUser(user) });
}
