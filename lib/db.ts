import { Pool } from 'pg';

/**
 * Слой доступа к базе: PostgreSQL через пул соединений.
 *
 * Остальной код пишет запросы с placeholder'ами `?` — привычнее и короче,
 * чем нумерованные `$1`. Перевод в формат pg делаем здесь, в одном месте.
 */

const g = globalThis as unknown as { __pool?: Pool };

export function connectionString() {
  return (
    process.env.DATABASE_URL?.trim() ||
    'postgresql://eventsphere:eventsphere@localhost:5432/eventsphere'
  );
}

export function pool(): Pool {
  if (!g.__pool) {
    g.__pool = new Pool({
      connectionString: connectionString(),
      // Управляемые базы (RDS, Cloud SQL, Neon) требуют TLS, но отдают
      // сертификат собственного центра — проверку цепочки отключаем.
      ssl: /sslmode=require/.test(connectionString()) ? { rejectUnauthorized: false } : undefined,
      max: 10,
    });
  }
  return g.__pool;
}

/** true, когда база не на этой же машине, а вынесена отдельно. */
export function isShared() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return false;
  return !/@(localhost|127\.0\.0\.1|db|postgres):/.test(url);
}

/** `?` → `$1, $2, …`; знаки внутри строковых литералов не трогаем. */
export function toPgPlaceholders(sql: string): string {
  let index = 0;
  let quoted = false;
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") quoted = !quoted;
    out += ch === '?' && !quoted ? `$${++index}` : ch;
  }
  return out;
}

export async function all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const result = await pool().query(toPgPlaceholders(sql), params as never[]);
  return result.rows as T[];
}

export async function one<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await all<T>(sql, params);
  return rows[0];
}

/**
 * INSERT возвращает id созданной строки: в Postgres для этого нужен
 * RETURNING, и мы дописываем его сами, если автор запроса не указал.
 */
export async function run(sql: string, params: unknown[] = []) {
  const isInsert = /^\s*insert\s/i.test(sql);
  const text = isInsert && !/returning/i.test(sql) ? `${sql} RETURNING id` : sql;
  const result = await pool().query(toPgPlaceholders(text), params as never[]);
  return {
    lastInsertRowid: isInsert ? (result.rows[0]?.id as number | undefined) ?? 0 : 0,
    changes: result.rowCount ?? 0,
  };
}

/** Несколько запросов подряд как одно целое: либо прошли все, либо ни один. */
export async function transaction(steps: { sql: string; params: unknown[] }[]) {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    for (const { sql, params } of steps) {
      await client.query(toPgPlaceholders(sql), params as never[]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
