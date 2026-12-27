'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  addChild,
  consumeBackupCode,
  createAccount,
  disableTotp,
  enableTotp,
  endSession,
  findUserByEmail,
  issueEmailToken,
  pendingMfaUserId,
  removeChild,
  setBirthYear,
  setTotpSecret,
  startMfaChallenge,
  startSession,
  storeBackupCodes,
  verifyPassword,
} from '@/lib/auth';
import { mailConfigured, sendVerificationMail } from '@/lib/mail';
import { generateBackupCodes, generateSecret, verifyCode } from '@/lib/totp';
import { getUser } from '@/lib/queries';
import { requireUser } from '@/lib/session';
import { safeNext } from '@/lib/url';

const MIN_YEAR = new Date().getFullYear() - 80;
const MAX_YEAR = new Date().getFullYear() - 6;

function fail(path: string, message: string, next?: string): never {
  const params = new URLSearchParams({ error: message });
  if (next) params.set('next', next);
  redirect(`${path}?${params}`);
}

export async function signInAction(formData: FormData) {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  const next = safeNext(formData.get('next'));

  if (!email || !password) fail('/login', 'Введите почту и пароль', next);

  const user = await findUserByEmail(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    fail('/login', 'Неверная почта или пароль', next);
  }

  // Аккаунт активируется переходом по ссылке из письма.
  if (!user.email_verified_at) {
    redirect(`/verify?pending=${encodeURIComponent(user.email ?? '')}`);
  }

  // Второй фактор: пароль принят, но сессию выдаём только после кода.
  if (user.totp_enabled) {
    await startMfaChallenge(user.id);
    redirect(`/login/2fa?next=${encodeURIComponent(next)}`);
  }

  await startSession(user.id);
  revalidatePath('/', 'layout');
  redirect(user.birth_year ? next : '/onboarding');
}

/** Второй шаг входа: код из приложения-аутентификатора или резервный код. */
export async function verifyTotpAction(formData: FormData) {
  const next = safeNext(formData.get('next'));
  const code = String(formData.get('code') ?? '').trim();

  const userId = await pendingMfaUserId();
  if (!userId) fail('/login', 'Время на ввод кода истекло — войдите заново', next);

  const user = await getUser(userId);
  if (!user?.totp_secret) fail('/login', 'Второй фактор не настроен', next);

  const ok =
    verifyCode(user.totp_secret, code) || (await consumeBackupCode(userId, code));
  if (!ok) fail('/login/2fa', 'Код не подошёл — проверьте время на телефоне', next);

  await startSession(userId);
  revalidatePath('/', 'layout');
  redirect(user.birth_year ? next : '/onboarding');
}

export async function signUpAction(formData: FormData) {
  const name = String(formData.get('name') ?? '').trim();
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  const birthYear = Number(formData.get('birth_year'));
  const next = safeNext(formData.get('next'));

  if (name.length < 2) fail('/register', 'Укажите имя', next);
  if (!/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)) fail('/register', 'Проверьте адрес почты', next);
  if (password.length < 8) fail('/register', 'Пароль — не меньше 8 символов', next);
  if (!Number.isFinite(birthYear) || birthYear < MIN_YEAR || birthYear > MAX_YEAR) {
    fail('/register', 'Проверьте год рождения', next);
  }
  if (await findUserByEmail(email)) {
    fail('/register', 'Такая почта уже зарегистрирована', next);
  }

  const id = await createAccount({ name, email, password, birthYear });
  // Сессию не открываем: сначала человек подтверждает почту.
  const sent = await sendVerificationMail(email, name, await issueEmailToken(id));
  redirect(`/verify?pending=${encodeURIComponent(email)}${fallbackParams(sent)}`);
}

/**
 * Когда письмо не ушло (SMTP не настроен или недоступен), ссылку показываем
 * прямо на экране — иначе зарегистрированный аккаунт невозможно активировать.
 * Ссылку отдаём только при ненастроенном SMTP, то есть в локальной разработке.
 */
function fallbackParams(sent: { delivered: boolean; error?: string; link: string }) {
  if (sent.delivered) return '';
  const reason = `&failed=${encodeURIComponent(sent.error ?? 'письмо не отправлено')}`;
  return mailConfigured() ? reason : `${reason}&link=${encodeURIComponent(sent.link)}`;
}

/** Повторная отправка письма — ссылка живёт сутки и могла протухнуть. */
export async function resendVerificationAction(formData: FormData) {
  const email = String(formData.get('email') ?? '').trim();
  const user = await findUserByEmail(email);
  // Отвечаем одинаково независимо от того, есть такой аккаунт или нет:
  // иначе форма превращается в способ проверять чужие адреса.
  let extra = '';
  if (user && !user.email_verified_at && user.email) {
    const sent = await sendVerificationMail(user.email, user.name, await issueEmailToken(user.id));
    extra = fallbackParams(sent);
  }
  redirect(`/verify?pending=${encodeURIComponent(email)}&sent=1${extra}`);
}

export async function signOutAction() {
  await endSession();
  revalidatePath('/', 'layout');
  redirect('/');
}

// ---- Второй фактор в профиле -------------------------------------------------

/** Готовит секрет и показывает QR — включение подтверждается кодом. */
export async function startTotpSetupAction() {
  const user = await requireUser('/profile');
  await setTotpSecret(user.id, generateSecret());
  redirect('/profile/2fa');
}

export async function confirmTotpAction(formData: FormData) {
  const user = await requireUser('/profile');
  const fresh = await getUser(user.id);
  if (!fresh?.totp_secret) fail('/profile', 'Сначала начните настройку');

  if (!verifyCode(fresh.totp_secret, String(formData.get('code') ?? ''))) {
    fail('/profile/2fa', 'Код не подошёл — проверьте время на телефоне');
  }

  await enableTotp(user.id);
  const codes = generateBackupCodes();
  await storeBackupCodes(user.id, codes);
  revalidatePath('/profile');
  // Резервные коды показываем один раз, сразу после включения.
  redirect(`/profile/2fa?codes=${encodeURIComponent(codes.join(','))}`);
}

export async function disableTotpAction() {
  const user = await requireUser('/profile');
  await disableTotp(user.id);
  revalidatePath('/profile');
  redirect('/profile');
}

/** Год рождения спрашиваем отдельно: Google его не отдаёт. */
export async function completeProfileAction(formData: FormData) {
  const user = await requireUser();
  const birthYear = Number(formData.get('birth_year'));
  if (!Number.isFinite(birthYear) || birthYear < MIN_YEAR || birthYear > MAX_YEAR) {
    fail('/onboarding', 'Проверьте год рождения');
  }
  await setBirthYear(user.id, birthYear);
  revalidatePath('/', 'layout');
  redirect('/');
}

export async function addChildAction(formData: FormData) {
  const parent = await requireUser();
  const name = String(formData.get('child_name') ?? '').trim();
  const birthYear = Number(formData.get('child_birth_year'));

  if (name.length < 2) fail('/profile', 'Укажите имя ребёнка');
  if (!Number.isFinite(birthYear) || birthYear < MAX_YEAR - 12 || birthYear > MAX_YEAR + 6) {
    fail('/profile', 'Проверьте год рождения ребёнка');
  }

  await addChild(parent.id, name, birthYear);
  revalidatePath('/profile');
  revalidatePath('/my');
}

export async function removeChildAction(formData: FormData) {
  const parent = await requireUser();
  await removeChild(parent.id, Number(formData.get('child_id')));
  revalidatePath('/profile');
  revalidatePath('/my');
}
