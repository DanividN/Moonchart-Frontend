import { useState, type FormEvent } from 'react';
import { APIClient, AuthenticationError, type AuthUser } from '../../../core/api';
import { useChartStore } from '../../../store/useChartStore';

type AccountLink = { action: 'reset' | 'verify'; token: string };

export function readAccountLink(): AccountLink | null {
  const params = new URLSearchParams(window.location.hash.slice(1));
  for (const action of ['reset', 'verify'] as const) {
    const token = params.get(action);
    if (token) return { action, token };
  }
  return null;
}

const inputStyle = 'block mt-1 w-full rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm';
const actionStyle = 'rounded bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';
const linkStyle = 'text-xs font-semibold text-blue-300 hover:underline';

function PasswordFields({ current = false }: { current?: boolean }) {
  return <>
    {current && <label>Contraseña actual<input className={inputStyle} name="current" type="password"
      autoComplete="current-password" required /></label>}
    <label>Nueva contraseña (mínimo 8 caracteres)<input className={inputStyle} name="password" type="password"
      minLength={8} maxLength={128} autoComplete="new-password" required /></label>
    <label>Confirma la nueva contraseña<input className={inputStyle} name="confirmation" type="password"
      minLength={8} maxLength={128} autoComplete="new-password" required /></label>
  </>;
}

function passwordFrom(form: FormData) {
  const password = String(form.get('password'));
  if (password !== form.get('confirmation')) throw new Error('Las contraseñas no coinciden.');
  return password;
}

export function AccountLinkDialog({ link, onClose }: { link: AccountLink; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const reset = link.action === 'reset';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (reset) await APIClient.accountAction('reset-password', { token: link.token, password: passwordFrom(form) });
      else await APIClient.accountAction('verify-email', { token: link.token });
      setDone(true);
      try {
        const user = await APIClient.getMe();
        APIClient.accountId = user.id;
        useChartStore.getState().restoreWorkspace(user);
      } catch (err) {
        if (err instanceof AuthenticationError) {
          APIClient.accountId = null;
          useChartStore.getState().setAuthUser(null);
        }
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'No se pudo usar el enlace.'); }
    finally { setBusy(false); }
  }
  return <div className="fixed inset-0 z-[70] grid place-items-center bg-black/80 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="account-link-title"
      className="w-full max-w-sm space-y-4 rounded-xl border border-zinc-700 bg-zinc-950 p-5 text-zinc-100">
      <h2 id="account-link-title" className="font-bold">{reset ? 'Restablecer contraseña' : 'Verificar correo'}</h2>
      {done ? <p role="status">{reset ? 'Contraseña actualizada. Ya puedes iniciar sesión con ella.' : 'Tu correo ha quedado verificado.'}</p>
        : <form onSubmit={submit} className="grid gap-3 text-xs">
          {reset ? <PasswordFields /> : <p>Confirma tu dirección para habilitar el procesamiento de audio.</p>}
          {error && <p role="alert" className="text-rose-300">{error}</p>}
          <button disabled={busy} className={actionStyle}>{reset ? 'Guardar contraseña' : 'Confirmar correo'}</button>
        </form>}
      <button className={linkStyle} disabled={busy} onClick={() => {
        onClose();
        if (done) useChartStore.getState().setAuthModalOpen(true);
      }}>{done ? 'Volver a mi cuenta' : 'Cerrar'}</button>
    </section>
  </div>;
}

export function AccountControls({ user }: { user: AuthUser | null }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try { await operation(); }
    catch (err) { setMessage(err instanceof Error ? err.message : 'No se pudo completar la solicitud.'); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      if (user) {
        await APIClient.accountAction('change-password', { current_password: String(data.get('current')), password: passwordFrom(data) });
        useChartStore.getState().restoreWorkspace(null);
        useChartStore.setState({ authNotice: 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.' });
      } else {
        await APIClient.accountAction('forgot-password', { email: String(data.get('email')).trim() });
        setMessage('Si existe una cuenta con ese correo, te enviaremos un enlace válido durante 30 minutos.');
      }
      setOpen(false);
    });
  }
  return <section className="space-y-3 text-xs text-zinc-200">
    {user && <div className="flex items-center justify-between gap-2">
      <span>{user.email_verified ? 'Correo verificado' : 'Verifica tu correo para procesar audio.'}</span>
      {!user.email_verified && <button disabled={busy} className={linkStyle} onClick={() => void run(async () => {
        await APIClient.accountAction('resend-verification');
        setMessage('Revisa tu correo y la carpeta de spam.');
      })}>Reenviar enlace</button>}
    </div>}
    <div className="flex flex-wrap gap-4">
      <button className={linkStyle} onClick={() => { setOpen(!open); setMessage(''); }}>
        {open ? 'Cancelar' : user ? 'Cambiar contraseña' : 'Olvidé mi contraseña'}</button>
      {user && <button className={linkStyle} disabled={busy} onClick={() => void run(async () => {
        await APIClient.accountAction('logout-all');
        useChartStore.getState().restoreWorkspace(null);
      })}>Cerrar todas las sesiones</button>}
    </div>
    {open && <form className="grid gap-3 rounded-lg border border-zinc-700 p-3" onSubmit={submit}>
      {user ? <><PasswordFields current /><p>Al cambiarla se cerrarán todas tus sesiones.</p></>
        : <label>Correo de tu cuenta<input className={inputStyle} name="email" type="email" autoComplete="email" required /></label>}
      <button className={actionStyle} disabled={busy}>{user ? 'Cambiar contraseña y salir' : 'Enviar enlace de recuperación'}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
