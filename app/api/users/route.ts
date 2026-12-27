import { z } from 'zod';
import { all } from '@/lib/db';
import { authenticate, body, error, json, publicUser } from '@/lib/api';
import { createAccount, findUserByEmail, issueEmailToken } from '@/lib/auth';
import { sendVerificationMail } from '@/lib/mail';
import type { User } from '@/lib/types';
import { pageInt } from '@/lib/validate';

const THIS_YEAR = new Date().getFullYear();

const CreateUser = z.object({
  name: z.string().trim().min(2),
  email: z.email(),
  password: z.string().min(8),
  birth_year: z.number().int().min(THIS_YEAR - 80).max(THIS_YEAR - 6),
});

/** GET /api/users — список пользователей. Только для модератора. */
export async function GET(request: Request) {
  const me = await authenticate(request);
  if (!me) return error('Нужна авторизация', 401);
  if (me.is_admin !== 1) return error('Доступ только у модератора', 403);

  const url = new URL(request.url);
  const limit = Math.min(pageInt(url.searchParams.get('limit') ?? undefined) || 50, 200);
  const offset = pageInt(url.searchParams.get('offset') ?? undefined) ?? 0;
  const q = url.searchParams.get('q')?.trim();

  const rows = await all<User>(
    `SELECT * FROM users
     ${q ? 'WHERE name ILIKE ? OR email ILIKE ?' : ''}
     ORDER BY id LIMIT ? OFFSET ?`,
    q ? [`%${q}%`, `%${q}%`, limit, offset] : [limit, offset],
  );
  return json({ items: rows.map(publicUser), limit, offset });
}

/** POST /api/users — регистрация. Аккаунт ждёт подтверждения почты. */
export async function POST(request: Request) {
  const payload = await body(request);
  const parsed = CreateUser.safeParse(payload);
  if (!parsed.success) {
    return error(`Неверные данные: ${z.prettifyError(parsed.error)}`, 422);
  }
  if (await findUserByEmail(parsed.data.email)) {
    return error('Такая почта уже зарегистрирована', 409);
  }

  const id = await createAccount({
    name: parsed.data.name,
    email: parsed.data.email,
    password: parsed.data.password,
    birthYear: parsed.data.birth_year,
  });
  await sendVerificationMail(parsed.data.email, parsed.data.name, await issueEmailToken(id));

  return json({ id, email_verification_sent: true }, 201);
}
