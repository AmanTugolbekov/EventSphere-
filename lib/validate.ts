/** Проверка того, что приходит снаружи, до обращения к базе. */
import { z } from 'zod';
import { EventDraftSchema } from './ai-shape';

/** Предел INTEGER в Postgres: число больше — и запрос падает с ошибкой. */
const MAX_INT = 2_147_483_647;

/** Годится ли число в качестве id записи. */
export function isDbId(id: number) {
  return Number.isInteger(id) && id > 0 && id <= MAX_INT;
}

/** YYYY-MM-DD, причём день существует: 2026-02-30 Postgres не примет. */
export function isDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const count = z.number().int().min(0).max(MAX_INT);
const queryInt = z.coerce.number().int().min(0).max(MAX_INT);
const day = z.string().refine(isDay, 'нужна дата YYYY-MM-DD');
const dateTime = z.string().refine(
  (v) => /^.{10} ([01]\d|2[0-3]):[0-5]\d$/.test(v) && isDay(v.slice(0, 10)),
  'нужна дата и время YYYY-MM-DD HH:MM',
);

/**
 * Событие перед записью в базу. Строже черновика от AI: даты лежат в базе
 * текстом, и одна нечитаемая дата сломала бы запрос всей ленты.
 */
export const EventInputSchema = EventDraftSchema.extend({
  starts_at: dateTime,
  ends_at: dateTime.nullable(),
  deadline_at: dateTime.nullable(),
  price: count,
  min_age: count,
  max_age: count,
  capacity: count,
});

/**
 * То же для формы. Поля «окончание» в ней нет, его заполняет AI: если он
 * вернул нечитаемую дату, человеку её не исправить, поэтому отбрасываем.
 */
export const EventFormSchema = EventInputSchema.extend({
  ends_at: dateTime.nullable().catch(null),
});

/** Фильтры афиши из адресной строки. */
export const EventFilterSchema = z.object({
  max_price: queryInt.nullable(),
  age: queryInt.nullable(),
  date_from: day.nullable(),
  date_to: day.nullable(),
  limit: queryInt.min(1).nullable(),
});

/** Число из адреса страницы; мусор — просто «фильтр не задан». */
export function pageInt(value: string | undefined) {
  const parsed = queryInt.safeParse(value || undefined);
  return parsed.success ? parsed.data : null;
}

/** Дата из адреса страницы; мусор — «фильтр не задан». */
export function pageDay(value: string | undefined) {
  return typeof value === 'string' && isDay(value) ? value : null;
}
