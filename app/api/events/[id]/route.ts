import { z } from 'zod';
import { authenticate, body, error, json } from '@/lib/api';
import { EventDraftSchema } from '@/lib/ai-shape';
import { deleteEvent, getEvent, organizerOf, updateEvent } from '@/lib/queries';
import type { User } from '@/lib/types';

type Params = { params: Promise<{ id: string }> };

const PatchEvent = EventDraftSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  { message: 'нечего менять' },
);

/** Правит событие его организатор; модератор может любое. */
type Resolved =
  | { denied: Response }
  | { denied?: undefined; me: User; event: NonNullable<Awaited<ReturnType<typeof getEvent>>> };

async function resolve(request: Request, params: Params['params']): Promise<Resolved> {
  const me: User | null = await authenticate(request);
  if (!me) return { denied: error('Нужна авторизация', 401) };

  const id = Number((await params).id);
  const event = Number.isFinite(id) ? await getEvent(id) : null;
  if (!event) return { denied: error('Событие не найдено', 404) };

  const organizer = await organizerOf(me.id);
  const mine = organizer?.id === event.organizer_id;
  if (!mine && me.is_admin !== 1) return { denied: error('Это чужое событие', 403) };
  return { me, event };
}

export async function GET(_request: Request, { params }: Params) {
  const event = await getEvent(Number((await params).id));
  return event ? json(event) : error('Событие не найдено', 404);
}

export async function PATCH(request: Request, { params }: Params) {
  const found = await resolve(request, params);
  if (found.denied) return found.denied;

  const parsed = PatchEvent.safeParse(await body(request));
  if (!parsed.success) return error(`Неверные данные: ${z.prettifyError(parsed.error)}`, 422);

  await updateEvent(found.event.id, parsed.data);
  return json(await getEvent(found.event.id));
}

export async function DELETE(request: Request, { params }: Params) {
  const found = await resolve(request, params);
  if (found.denied) return found.denied;

  await deleteEvent(found.event.id);
  return new Response(null, { status: 204 });
}
