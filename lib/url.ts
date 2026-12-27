/**
 * Публичный адрес сайта для редиректов и ссылок.
 *
 * За обратным прокси (Caddy на сервере) request.url видит внутренний адрес:
 * схема может оказаться http вместо https, а Google сверяет redirect_uri
 * посимвольно. Поэтому, если задан APP_URL, верим ему, а не запросу.
 */
export function publicOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim().replace(/\/$/, '');
  return configured || new URL(request.url).origin;
}

/**
 * Адрес возврата после входа. Приходит из строки запроса, поэтому пускаем
 * только на свой сайт: иначе ссылка /login?next=https://чужой-сайт уводила бы
 * человека сразу после ввода пароля. Всё чужое превращается в главную.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/')) return '/';
  try {
    // Разбираем так же, как браузер: он понимает и //host, и /\host.
    const base = 'http://local.invalid';
    const url = new URL(next, base);
    const path = url.pathname + url.search + url.hash;
    return url.origin === base && !path.startsWith('//') ? path : '/';
  } catch {
    return '/';
  }
}
