// Разворачивает схему в базе, ничего не удаляя. Запуск: npm run db:init
// Нужен при первом старте на сервере — в отличие от npm run seed, который
// стирает данные и заливает демо-набор.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const connectionString =
  process.env.DATABASE_URL?.trim() ||
  'postgresql://eventsphere:eventsphere@localhost:5432/eventsphere';

const db = new pg.Client({
  connectionString,
  ssl: /sslmode=require/.test(connectionString) ? { rejectUnauthorized: false } : undefined,
});

await db.connect();
await db.query(readFileSync(path.join(process.cwd(), 'lib', 'schema.sql'), 'utf8'));
const { rows } = await db.query(
  `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`,
);
console.log(`Схема готова: таблиц в базе — ${rows[0].n}.`);
await db.end();
