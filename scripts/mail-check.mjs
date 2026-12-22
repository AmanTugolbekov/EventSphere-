/**
 * Проверка SMTP: node --env-file-if-exists=.env.local scripts/mail-check.mjs [адрес]
 * Без адреса только проверяет соединение и логин, письмо не шлёт.
 */
import nodemailer from 'nodemailer';

const user = process.env.SMTP_USER?.trim();
const pass = process.env.SMTP_PASS?.trim();
if (!user || !pass) {
  console.error('SMTP_USER / SMTP_PASS не заданы в .env.local — письма печатаются в консоль.');
  process.exit(1);
}

const port = Number(process.env.SMTP_PORT) || 465;
const transport = nodemailer.createTransport({
  host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com',
  port,
  secure: port === 465,
  auth: { user, pass },
});

try {
  await transport.verify();
  console.log(`Соединение и логин в порядке: ${user}`);
} catch (e) {
  console.error('SMTP не отвечает или логин не прошёл:', e.message);
  console.error('Чаще всего причина — обычный пароль вместо пароля приложения Google.');
  process.exit(1);
}

const to = process.argv[2];
if (to) {
  await transport.sendMail({
    from: `EventSphere <${user}>`,
    to,
    subject: 'EventSphere: проверка почты',
    text: 'Если вы это читаете, SMTP настроен верно.',
  });
  console.log(`Тестовое письмо отправлено на ${to}`);
}
