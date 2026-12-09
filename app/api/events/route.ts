import { z } from 'zod';
import { authenticate, body, error, json } from '@/lib/api';
import { EventDraftSchema } from '@/lib/ai-shape';
import { createEvent, listEvents, organizerOf } from '@/lib/queries';

/** GET /api/events — афиша с теми же фильтрами, что и на главной. */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const num = (name: string) => (p.get(name) === null ? null : Number(p.get(name)));

  const events = await listEvents({
    q: p.get('q') ?? undefined,
    categories: p.getAll('category'),
    districts: p.getAll('district'),
    maxPrice: num('max_price'),
    freeOnly: p.get('free') === '1',
    age: num('age'),
    dateFrom: p.get('date_from'),
    dateTo: p.get('date_to'),
    verifiedOnly: p.get('verified') === '1',
    limit: Math.min(Number(p.get('limit')) || 60, 200),
  });
  return json({ items: events, count: events.length });
}

/** POST /api/events — создать событие. Только от лица организатора. */
export async function POST(request: Request) {
  const me = await authenticate(request);
  if (!me) return error('Нужна авторизация', 401);

  const organizer = await organizerOf(me.id);
  if (!organizer) return error('Сначала заведите профиль организатора', 403);

  const parsed = EventDraftSchema.safeParse(await body(request));
  if (!parsed.success) return error(`Неверные данные: ${z.prettifyError(parsed.error)}`, 422);

  // То же правило, что и в интерфейсе: платное событие — только после KYC.
  if (parsed.data.price > 0 && organizer.kyc_status !== 'verified') {
    return error('Платные события доступны после верификации организатора', 403);
  }

  const id = await createEvent(organizer.id, parsed.data);
  return json({ id }, 201);
}
