import { redirect } from 'next/navigation';
import { verifyTotpAction } from '@/app/auth-actions';
import { AuthError, AuthShell } from '@/components/AuthForm';
import { pendingMfaUserId } from '@/lib/auth';
import { safeNext } from '@/lib/url';

/** Второй шаг входа. Доступен только с действующим mfa-токеном. */
export default async function TwoFactorPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next: rawNext } = await searchParams;
  const next = safeNext(rawNext);
  if (!(await pendingMfaUserId())) redirect('/login');

  return (
    <AuthShell
      title="Код подтверждения"
      subtitle="Откройте приложение-аутентификатор и введите шестизначный код."
    >
      <AuthError message={error} />

      <form action={verifyTotpAction} className="space-y-3">
        <input type="hidden" name="next" value={next} />
        <label className="block">
          <span className="field-label">Код</span>
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            placeholder="123456"
            className="field text-center text-[20px] tracking-[0.3em]"
          />
        </label>
        <button type="submit" className="btn-primary w-full">
          Войти
        </button>
      </form>

      <p className="mt-6 text-[13px] leading-snug text-muted">
        Нет доступа к телефону? Введите в это же поле один из резервных кодов, выданных при
        включении второго фактора — каждый срабатывает один раз.
      </p>
    </AuthShell>
  );
}
