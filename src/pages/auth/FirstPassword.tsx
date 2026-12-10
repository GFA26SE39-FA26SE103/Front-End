import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { clearInitialChallenge, getInitialChallenge, setInitialPassword } from '../../api/auth';
import { AuthLayout } from '../../components/AuthLayout';
import { Icon } from '../../components/Icon';
import s from './auth.module.css';

export default function FirstPassword() {
  const [challenge, setChallenge] = useState(getInitialChallenge);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!challenge || busy) return;
    if (password.length < 8 || password.length > 128 || !/[^\p{L}\p{N}\s]/u.test(password)) {
      setError('Use at least 8 characters and include a special character, such as !, @ or #.'); return;
    }
    if (password !== confirm) { setError('The passwords do not match.'); return; }
    setBusy(true); setError('');
    try { await setInitialPassword(challenge.token, password, confirm); setPassword(''); setConfirm(''); setDone(true); }
    catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Could not update your password. Check your connection and try again.');
      if (reason instanceof ApiError && reason.code === 'INITIAL_PASSWORD_INVALID') { clearInitialChallenge(); setChallenge(null); }
    }
    finally { setBusy(false); }
  }
  return <AuthLayout><div className={s.form}>
    <h2 className={s.title}>{done ? 'Your password is ready' : 'Choose your own password'}</h2>
    {done ? <><p className={s.hint}>Your temporary password no longer works. Sign in with your new password. Staff can return to the Android app.</p><Link className={s.primary} to="/login">Continue to sign in</Link></>
      : !challenge ? <><p className={s.hint}>Sign in with the temporary password in your latest invitation to continue.</p>{error && <p role="alert" className={s.errorText}>{error}</p>}<Link to="/login" className={s.primary}>Back to sign in</Link></>
      : <form className={s.form} style={{ gap: 16 }} onSubmit={submit} noValidate aria-busy={busy}>
        <p className={s.hint}>Set a new password for {challenge.email} before accessing the system.</p>
        <label className={s.label}>New password<span className={s.inputBox}><input type={show ? 'text' : 'password'} autoComplete="new-password" maxLength={128} value={password} disabled={busy} onChange={e => setPassword(e.target.value)} /><button type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}><Icon name="login-eye" size={16} /></button></span></label>
        <p className={s.hint}>At least 8 characters and 1 special character. Choose a different password from the temporary one.</p>
        <label className={s.label}>Confirm password<span className={s.inputBox}><input type={show ? 'text' : 'password'} autoComplete="new-password" maxLength={128} value={confirm} disabled={busy} onChange={e => setConfirm(e.target.value)} /></span></label>
        {error && <p role="alert" className={s.errorText}>{error}</p>}
        <button type="submit" className={s.primary} disabled={busy}>{busy ? 'Updating…' : 'Save new password'}</button>
        <Link to="/login" className={s.link} onClick={clearInitialChallenge}>Back to sign in</Link>
      </form>}
  </div></AuthLayout>;
}
