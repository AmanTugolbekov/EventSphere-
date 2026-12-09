import Link from 'next/link';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { confirmTotpAction, disableTotpAction } from '@/app/auth-actions';
import { AuthError, AuthShell } from '@/components/AuthForm';
import { getUser } from '@/lib/queries';
import { requireUser } from '@/lib/session';
import { otpauthUrl } from '@/lib/totp';

/** Настройка второго фактора: QR-код, подтверждение и резервные коды. */
export default async function TotpSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; codes?: string }>;
}) {
  const { error, codes } = await searchParams;
  const user = await getUser((await requireUser('/profile/2fa')).id);
  if (!user?.totp_secret) redirect('/profile');

  // Коды показываем ровно один раз — сразу после включения.
  if (codes) {
    return (
      <AuthShell
        title="Резервные коды"
        subtitle="Сохраните их сейчас: второй раз мы их не покажем. Каждый работает один раз."
      >
        <ul className="grid grid-cols-2 gap-2">
          {codes.split(',').map((code) => (
            <li
              key={code}
              className="rounded-[12px] bg-raised px-3 py-2.5 text-center font-mono text-[15px] tracking-wider"
            >
              {code}
            </li>
          ))}
        </ul>
        <Link href="/profile" className="btn-primary mt-6 w-full">
          Готово
        </Link>
      </AuthShell>
    );
  }

  const qr = await QRCode.toDataURL(otpauthUrl(user.totp_secret, user.email ?? user.name), {
    margin: 1,
    width: 220,
  });

  if (user.totp_enabled) {
    return (
      <AuthShell title="Второй фактор включён" subtitle="При каждом входе будет спрашиваться код.">
        <form action={disableTotpAction}>
          <button type="submit" className="btn-secondary w-full">
            Отключить второй фактор
          </button>
        </form>
        <Link href="/profile" className="btn-primary mt-3 w-full">
          Назад в профиль
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Подключите аутентификатор"
      subtitle="Отсканируйте QR в Google Authenticator, Authy или 1Password и введите код из приложения."
    >
      <AuthError message={error} />

      <div className="flex justify-center rounded-[16px] bg-white p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr} alt="QR-код для приложения-аутентификатора" width={220} height={220} />
      </div>

      <p className="mt-3 text-center text-[12.5px] leading-snug text-muted">
        Камера не работает? Введите ключ вручную:
        <br />
        <code className="font-mono text-[13px] tracking-wider">{user.totp_secret}</code>
      </p>

      <form action={confirmTotpAction} className="mt-5 space-y-3">
        <label className="block">
          <span className="field-label">Код из приложения</span>
          <input
            name="code"
            inputMode="numeric"
            required
            placeholder="123456"
            className="field text-center text-[20px] tracking-[0.3em]"
          />
        </label>
        <button type="submit" className="btn-primary w-full">
          Включить
        </button>
      </form>
    </AuthShell>
  );
}
