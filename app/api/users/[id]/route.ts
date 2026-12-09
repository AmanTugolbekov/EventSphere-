import { z } from 'zod';
import { authenticate, body, error, json, publicUser } from '@/lib/api';
import { deleteAccount, updateAccount } from '@/lib/auth';
import { getUser } from '@/lib/queries';
import type { User } from '@/lib/types';

const THIS_YEAR = new Date().getFullYear();

const PatchUser = z
  .object({
    name: z.string().trim().min(2).optional(),
    city: z.string().trim().min(2).optional(),
    avatar: z.string().trim().min(1).max(8).optional(),
    birth_year: z.number().int().min(THIS_YEAR - 80).max(THIS_YEAR - 6).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'нечего менять' });

type Params = { params: Promise<{ id: string }> };

/** Свой профиль, профиль своего ребёнка или кто угодно — для модератора. */
function mayTouch(me: User, target: User) {
  return me.id === target.id || target.parent_id === me.id || me.is_admin === 1;
}

type Resolved =
  | { denied: Response }
  | { denied?: undefined; me: User; target: User };

async function resolve(request: Request, params: Params['params']): Promise<Resolved> {
  const me = await authenticate(request);
  if (!me) return { denied: error('Нужна авторизация', 401) };

  const id = Number((await params).id);
  if (!Number.isFinite(id)) return { denied: error('Неверный id', 400) };

  const target = await getUser(id);
  if (!target) return { denied: error('Пользователь не найден', 404) };
  if (!mayTouch(me, target)) return { denied: error('Это чужой профиль', 403) };
  return { me, target };
}

export async function GET(request: Request, { params }: Params) {
  const found = await resolve(request, params);
  if (found.denied) return found.denied;
  return json(publicUser(found.target));
}

export async function PATCH(request: Request, { params }: Params) {
  const found = await resolve(request, params);
  if (found.denied) return found.denied;

  const parsed = PatchUser.safeParse(await body(request));
  if (!parsed.success) return error(`Неверные данные: ${z.prettifyError(parsed.error)}`, 422);

  await updateAccount(found.target.id, parsed.data);
  return json(publicUser((await getUser(found.target.id))!));
}

export async function DELETE(request: Request, { params }: Params) {
  const found = await resolve(request, params);
  if (found.denied) return found.denied;

  await deleteAccount(found.target.id);
  return new Response(null, { status: 204 });
}
