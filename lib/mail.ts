import nodemailer, { type Transporter } from 'nodemailer';

/**
 * Отправка писем через Gmail SMTP.
 *
 * Нужны SMTP_USER (адрес Gmail) и SMTP_PASS — пароль приложения из
 * настроек аккаунта Google, обычный пароль Gmail для SMTP не подойдёт.
 * Если переменных нет, письма не уходят, а печатаются в консоль сервера:
 * так проект разворачивается и проверяется без настройки почты.
 */

export function mailConfigured() {
  return Boolean(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
}

const g = globalThis as unknown as { __mailer?: Transporter };

function transport(): Transporter {
  if (!g.__mailer) {
    g.__mailer = nodemailer.createTransport({
      host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 465,
      secure: (Number(process.env.SMTP_PORT) || 465) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return g.__mailer;
}

export async function sendMail(to: string, subject: string, text: string) {
  if (!mailConfigured()) {
    console.info(`\n[почта не настроена] письмо для ${to}\n${subject}\n${text}\n`);
    return { delivered: false as const };
  }
  await transport().sendMail({
    from: `EventSphere <${process.env.SMTP_USER}>`,
    to,
    subject,
    text,
  });
  return { delivered: true as const };
}

export function appUrl() {
  return process.env.APP_URL?.trim().replace(/\/$/, '') || 'http://localhost:3000';
}

export async function sendVerificationMail(to: string, name: string, token: string) {
  const link = `${appUrl()}/api/auth/verify?token=${encodeURIComponent(token)}`;
  return sendMail(
    to,
    'EventSphere: подтвердите почту',
    `${name}, здравствуйте!\n\n` +
      `Чтобы активировать аккаунт в EventSphere, откройте ссылку:\n${link}\n\n` +
      `Ссылка действует 24 часа. Если вы не регистрировались — просто не отвечайте на письмо.`,
  );
}
