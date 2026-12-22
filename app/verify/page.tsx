import Link from 'next/link';
import { resendVerificationAction } from '@/app/auth-actions';
import { AuthShell } from '@/components/AuthForm';
import { mailConfigured } from '@/lib/mail';

/**
 * Экран ожидания письма. Саму ссылку из письма обрабатывает
 * app/api/auth/verify — там можно поставить куки сессии.
 */
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{
    pending?: string;
    sent?: string;
    expired?: string;
    failed?: string;
    link?: string;
  }>;
}) {
  const { pending, sent, expired, failed, link } = await searchParams;

  if (expired) {
    return (
      <AuthShell title="Ссылка не подошла" subtitle="Она уже использована или ей больше суток.">
        <form action={resendVerificationAction} className="space-y-3">
          <label className="block">
            <span className="field-label">Ваша почта</span>
            <input name="email" type="email" required className="field" />
          </label>
          <button type="submit" className="btn-primary w-full">
            Прислать новую ссылку
          </button>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Подтвердите почту"
      subtitle={
        pending
          ? `Отправили письмо на ${pending}. Перейдите по ссылке из него — аккаунт активируется.`
          : 'Аккаунт активируется по ссылке из письма.'
      }
    >
      {sent && !failed && (
        <p
          className="mb-4 rounded-[12px] px-3.5 py-3 text-[13.5px]"
          style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
        >
          Письмо отправлено ещё раз.
        </p>
      )}

      {failed && (
        <p
          className="mb-4 rounded-[12px] px-3.5 py-3 text-[13px] leading-snug"
          style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
        >
          Письмо отправить не удалось: {failed}
        </p>
      )}

      {link && (
        <div className="mb-4 rounded-[12px] bg-raised px-3.5 py-3 text-[12.5px] leading-snug text-muted">
          Режим разработки: почта не настроена, поэтому ссылку показываем прямо здесь.
          <a href={link} className="mt-2 block font-semibold" style={{ color: 'var(--accent)' }}>
            Подтвердить почту
          </a>
        </div>
      )}

      {!mailConfigured() && !link && (
        <p className="mb-4 rounded-[12px] bg-raised px-3.5 py-3 text-[12.5px] leading-snug text-muted">
          Почта не настроена: задайте <code className="mx-1">SMTP_USER</code> и
          <code className="mx-1">SMTP_PASS</code> (пароль приложения Gmail). Пока их нет, ссылка
          подтверждения печатается в консоль сервера.
        </p>
      )}

      <form action={resendVerificationAction} className="space-y-3">
        <input type="hidden" name="email" value={pending ?? ''} />
        <button type="submit" className="btn-secondary w-full">
          Отправить письмо ещё раз
        </button>
      </form>

      <p className="mt-6 text-center text-[14px] text-muted">
        <Link href="/login" className="font-semibold" style={{ color: 'var(--accent)' }}>
          Вернуться ко входу
        </Link>
      </p>
    </AuthShell>
  );
}
