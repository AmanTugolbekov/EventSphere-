import nodemailer, { type Transporter } from 'nodemailer';

/**
 * Отправка писем через Gmail SMTP.
 *
 * Нужны SMTP_USER (адрес Gmail) и SMTP_PASS — пароль приложения из
 * настроек аккаунта Google, обычный пароль Gmail для SMTP не подойдёт.
 * Если переменных нет, письма не уходят, а печатаются в консоль сервера
 * и ссылка показывается прямо на экране: так проект разворачивается
 * и проверяется без настройки почты.
 */

export function mailConfigured() {
  return Boolean(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
}

const g = globalThis as unknown as { __mailer?: Transporter; __mailerKey?: string };

export function transport(): Transporter {
  const host = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT) || 465;
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  // Пересоздаём при смене настроек: next dev перечитывает .env.local на лету,
  // и исправленный пароль должен заработать без перезапуска сервера.
  const key = `${host}:${port}:${user}:${pass}`;
  if (!g.__mailer || g.__mailerKey !== key) {
    g.__mailer = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
    g.__mailerKey = key;
  }
  return g.__mailer;
}

export type MailResult = { delivered: boolean; error?: string };

/**
 * Письмо никогда не роняет вызывающий код: SMTP может быть недоступен,
 * а аккаунт при регистрации уже создан — человеку нужно показать экран,
 * а не 500-ю ошибку. Причина неудачи возвращается строкой.
 */
export async function sendMail(to: string, subject: string, text: string): Promise<MailResult> {
  if (!mailConfigured()) {
    console.info(`\n[почта не настроена] письмо для ${to}\n${subject}\n${text}\n`);
    return { delivered: false, error: 'SMTP не настроен (нет SMTP_USER / SMTP_PASS)' };
  }
  try {
    await transport().sendMail({
      from: `EventSphere <${process.env.SMTP_USER?.trim()}>`,
      to,
      subject,
      text,
    });
    return { delivered: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[почта] не удалось отправить письмо на ${to}: ${error}`);
    console.info(`\n[письмо не ушло] ${subject}\n${text}\n`);
    return { delivered: false, error };
  }
}

export function appUrl() {
  return process.env.APP_URL?.trim().replace(/\/$/, '') || 'http://localhost:3000';
}

export function verificationLink(token: string) {
  return `${appUrl()}/api/auth/verify?token=${encodeURIComponent(token)}`;
}

export async function sendVerificationMail(
  to: string,
  name: string,
  token: string,
): Promise<MailResult & { link: string }> {
  const link = verificationLink(token);
  const result = await sendMail(
    to,
    'EventSphere: подтвердите почту',
    `${name}, здравствуйте!\n\n` +
      `Чтобы активировать аккаунт в EventSphere, откройте ссылку:\n${link}\n\n` +
      `Ссылка действует 24 часа. Если вы не регистрировались — просто не отвечайте на письмо.`,
  );
  return { ...result, link };
}
