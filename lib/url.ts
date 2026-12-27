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
