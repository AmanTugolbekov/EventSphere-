import { z } from 'zod';
import { authenticate, body, error, json } from '@/lib/api';
import { createEvent, listEvents, organizerOf } from '@/lib/queries';
import { EventFilterSchema, EventInputSchema } from '@/lib/validate';

/** GET /api/events — афиша с теми же фильтрами, что и на главной. */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  // Пустое значение (?age=) — то же, что параметра нет.
  const get = (name: string) => p.get(name) || null;
  const filters = EventFilterSchema.safeParse({
    max_price: get('max_price'),
    age: get('age'),
    date_from: get('date_from'),
    date_to: get('date_to'),
    limit: get('limit'),
  });
  if (!filters.success) return error(`Неверные фильтры: ${z.prettifyError(filters.error)}`, 422);

  const events = await listEvents({
    q: p.get('q') ?? undefined,
    categories: p.getAll('category'),
    districts: p.getAll('district'),
    maxPrice: filters.data.max_price,
    freeOnly: p.get('free') === '1',
    age: filters.data.age,
    dateFrom: filters.data.date_from,
    dateTo: filters.data.date_to,
    verifiedOnly: p.get('verified') === '1',
    limit: Math.min(filters.data.limit ?? 60, 200),
  });
  return json({ items: events, count: events.length });
}

/** POST /api/events — создать событие. Только от лица организатора. */
export async function POST(request: Request) {
  const me = await authenticate(request);
  if (!me) return error('Нужна авторизация', 401);

  const organizer = await organizerOf(me.id);
  if (!organizer) return error('Сначала заведите профиль организатора', 403);

  const parsed = EventInputSchema.safeParse(await body(request));
  if (!parsed.success) return error(`Неверные данные: ${z.prettifyError(parsed.error)}`, 422);

  // То же правило, что и в интерфейсе: платное событие — только после KYC.
  if (parsed.data.price > 0 && organizer.kyc_status !== 'verified') {
    return error('Платные события доступны после верификации организатора', 403);
  }

  const id = await createEvent(organizer.id, parsed.data);
  return json({ id }, 201);
}
