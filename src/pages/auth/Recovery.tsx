import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../../components/AuthLayout';
import { Icon } from '../../components/Icon';
import { invalidResetLink, recoveryError, requestPasswordReset, resetPassword, validateResetToken } from '../../api/passwordRecovery';
import { clearSession } from '../../auth/session';
import s from './auth.module.css';

function Shell({ children, gap = 14 }: { children: ReactNode; gap?: number }) {
  return (
    <AuthLayout>
      <div className={`${s.form} ${s.wide}`} style={{ gap }}>
        <Link to="/login" className={`${s.link} ${s.back}`}>←&nbsp;&nbsp;Back to sign in</Link>
        {children}
      </div>
    </AuthLayout>
  );
}

function Circle({ size, tone = 'primary', children }: { size: number; tone?: 'primary' | 'warning'; children: ReactNode }) {
  return (
    <span className={s.iconCircle} style={{ width: size, height: size, ...(tone === 'warning' ? { background: 'var(--color-warning)' } : null) }}>
      {children}
    </span>
  );
}

/* ---------- 1. Forgot password ---------- */
export function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.includes('@')) return setError('Enter the email of your operations account.');
    setSending(true);
    try {
      await requestPasswordReset(email);
      navigate(`/forgot-password/sent?email=${encodeURIComponent(email.trim())}`);
    } catch (err) {
      setError(recoveryError(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <Shell gap={16}>
      <Circle size={52}>@</Circle>
      <h2 className={s.title} style={{ margin: 0 }}>Reset your password</h2>
      <form onSubmit={submit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <label className={`${s.label} ${s.labelStrong}`}>
          Email
          <span className={`${s.inputBox} ${error ? s.inputError : ''}`}>
            <input type="email" autoComplete="username" maxLength={255} placeholder="you@store.com" value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} />
          </span>
        </label>
        {error && <p className={s.errorText} role="alert">{error}</p>}
        <button type="submit" className={s.primary} disabled={sending}>{sending ? 'Sending…' : 'Send reset link'}</button>
      </form>
      <div className={s.panel}>
        <p className={s.overline}>WHAT HAPPENS NEXT</p>
        <p className={s.bullet}><i style={{ background: 'var(--color-success)' }} />The reset link expires after 15 minutes.</p>
        <p className={s.bullet}><i style={{ background: 'var(--color-success)' }} />Check your spam folder if it does not arrive.</p>
        <p className={s.bullet}><i style={{ background: 'var(--color-warning)' }} />Disabled accounts must be re-enabled by an administrator.</p>
      </div>
      <p className={s.center}>For security, we will not confirm whether an email is registered.</p>
    </Shell>
  );
}

/* ---------- 2. Reset link sent ---------- */
export function ResetLinkSent() {
  const [params] = useSearchParams();
  const email = params.get('email') || '';
  const [resent, setResent] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(60);
  const [error, setError] = useState('');
  useEffect(() => {
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function resend() {
    setSending(true);
    setError('');
    try {
      await requestPasswordReset(email);
      setResent(true);
      setCooldown(60);
    } catch (err) {
      setError(recoveryError(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <Shell>
      <Circle size={56}><Icon name="auth-check-lg" size={26} /></Circle>
      <h2 className={s.title} style={{ margin: 0 }}>Check your inbox</h2>
      <p className={s.hint}>If {email || 'your email'} belongs to an eligible account, you will receive a password reset link.</p>
      <div className={s.panel} style={{ gap: 8 }}>
        <p className={s.overline} style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--color-primary)' }}>
          <Icon name="auth-mail-primary" size={18} />REQUEST RECEIVED
        </p>
        <p style={{ fontSize: 14, fontWeight: 600 }}>{email || 'Your account email'}</p>
        <p style={{ fontSize: 11 }}>The secure link expires in 15 minutes.</p>
      </div>
      <Link to="/login" className={s.primary} style={{ textDecoration: 'none' }}>Back to sign in</Link>
      <button type="button" className={`${s.outline} ${s.outlineNeutral}`} onClick={resend} disabled={!email || sending || cooldown > 0}>
        {sending ? 'Requesting…' : cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend email'}
      </button>
      {resent && <p role="status">Your request has been received.</p>}
      {error && <p className={s.errorText} role="alert">{error}</p>}
      <p className={s.center}>Didn’t receive it? Check your spam folder before requesting another link.</p>
    </Shell>
  );
}

/* ---------- 3. Set a new password ---------- */
const rules = [
  { label: '8–128 characters', test: (p: string) => p.length >= 8 && p.length <= 128 },
  { label: 'At least one special character', test: (p: string) => /[^\p{L}\p{Nd}\s]/u.test(p) },
];
const strengthLabel = ['Not met', 'Not met', 'Met'];
const strengthColor = ['var(--color-danger)', 'var(--color-warning)', 'var(--color-success)'];

export function SetNewPassword() {
  const navigate = useNavigate();
  const location = useLocation();
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token') || '');
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [left, setLeft] = useState<number | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    // Keep the token in this component only; remove it from the address bar/history entry.
    if (location.hash) navigate(location.pathname, { replace: true });
  }, [location.hash, location.pathname, navigate]);

  useEffect(() => {
    if (!token) {
      navigate('/reset-password/expired', { replace: true });
      return;
    }
    const controller = new AbortController();
    validateResetToken(token, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      const remaining = Date.parse(result.expiresAt) - Date.parse(result.serverTime);
      if (!Number.isFinite(remaining) || remaining <= 0) {
        navigate('/reset-password/expired', { replace: true });
        return;
      }
      setDeadline(performance.now() + remaining);
      setLeft(Math.ceil(remaining / 1000));
    }).catch((err) => {
      if (controller.signal.aborted) return;
      if (invalidResetLink(err)) navigate('/reset-password/expired', { replace: true });
      else setError(recoveryError(err));
    }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [token, navigate, retry]);

  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setLeft(remaining);
      if (remaining === 0) navigate('/reset-password/expired', { replace: true });
    };
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [deadline, navigate]);

  const passed = rules.filter((r) => r.test(pw)).length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (checking || saving || deadline === null) return;
    if (passed < rules.length) return setError('The password does not meet all requirements yet.');
    if (pw !== confirm) return setError('The two passwords do not match.');
    setSaving(true);
    setError('');
    try {
      await resetPassword(token, pw, confirm);
      clearSession();
      navigate('/reset-password/done', { replace: true });
    } catch (err) {
      if (invalidResetLink(err)) navigate('/reset-password/expired', { replace: true });
      else setError(recoveryError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Shell gap={10}>
      <Circle size={48}><Icon name="auth-lock-primary" size={24} /></Circle>
      <h2 className={s.title} style={{ margin: 0 }}>Set a new password</h2>
      <form onSubmit={submit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {[
          { label: 'New password', value: pw, set: setPw, auto: 'new-password' },
          { label: 'Confirm password', value: confirm, set: setConfirm, auto: 'new-password' },
        ].map((f) => (
          <label key={f.label} className={`${s.label} ${s.labelStrong}`}>
            {f.label}
            <span className={s.inputBox}>
              <input type={show ? 'text' : 'password'} autoComplete={f.auto} maxLength={128} disabled={checking || saving || deadline === null} value={f.value} onChange={(e) => { f.set(e.target.value); setError(''); }} />
              <button type="button" aria-label={show ? 'Hide passwords' : 'Show passwords'} onClick={() => setShow((v) => !v)}><Icon name="auth-eye-lg" size={20} /></button>
            </span>
          </label>
        ))}
        <div className={s.strength}>
          <p className={s.row} style={{ fontSize: 10, fontWeight: 600 }}>
            <span style={{ color: 'var(--color-text-muted)' }}>Password requirements</span>
            <span style={{ color: strengthColor[passed] }}>{pw ? strengthLabel[passed] : '—'}</span>
          </p>
          <div className={s.meter}>
            {rules.map((_, i) => <span key={i} style={i < passed ? { background: strengthColor[passed] } : undefined} />)}
          </div>
        </div>
        <div className={s.panel} style={{ padding: '12px 16px' }}>
          <p className={s.overline} style={{ color: 'var(--color-text-muted)' }}>PASSWORD MUST INCLUDE</p>
          <div className={s.reqGrid}>
            {rules.map((r) => (
              <span key={r.label} className={`${s.req} ${r.test(pw) ? '' : s.reqOff}`}>
                {r.test(pw) ? <Icon name="auth-check-sm" size={13} /> : <span style={{ width: 13, textAlign: 'center' }}>·</span>}
                {r.label}
              </span>
            ))}
          </div>
        </div>
        {error && <p className={s.errorText} role="alert">{error}</p>}
        <button type="submit" className={s.primary} disabled={checking || saving || deadline === null}>{checking ? 'Checking link…' : saving ? 'Updating…' : 'Update password'}</button>
      </form>
      {!checking && deadline === null && <button type="button" className={s.outline} onClick={() => { setChecking(true); setError(''); setRetry((value) => value + 1); }}>Retry checking link</button>}
      {left !== null && <p className={s.center}>Reset link expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>}
    </Shell>
  );
}

/* ---------- 4. Password updated ---------- */
export function PasswordUpdated() {
  return (
    <Shell gap={0}>
      <Circle size={64}><Icon name="auth-success-lg" size={30} /></Circle>
      <h2 className={s.title} style={{ margin: '14px 0 0', lineHeight: '38px' }}>Password updated</h2>
      <p className={s.hint} style={{ lineHeight: '20px', marginBottom: 14 }}>Your password has been reset successfully. You can now sign in with your new password.</p>
      <div className={s.panel} style={{ padding: 16, marginBottom: 14 }}>
        <p className={s.overline} style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--color-success)' }}>
          <Icon name="auth-success-sm" size={16} />PASSWORD RESET COMPLETE
        </p>
        <p style={{ fontSize: 14, fontWeight: 600 }}>Your account is ready</p>
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Use your new password to access the operations dashboard.</p>
      </div>
      <Link to="/login" className={s.primary} style={{ textDecoration: 'none' }}>Continue to sign in</Link>
      <p className={s.center} style={{ lineHeight: '20px', marginTop: 8 }}>Use your new password the next time you sign in.</p>
    </Shell>
  );
}

/* ---------- 5. Reset link expired ---------- */
export function ResetLinkExpired() {
  const navigate = useNavigate();
  return (
    <Shell gap={0}>
      <Circle size={64} tone="warning"><Icon name="auth-expired-lg" size={30} /></Circle>
      <h2 className={s.title} style={{ margin: '14px 0 0', lineHeight: '38px' }}>Reset link expired</h2>
      <p className={s.hint} style={{ lineHeight: '20px', marginBottom: 14 }}>This password reset link is no longer valid. It may have expired or already been used.</p>
      <div className={s.panel} style={{ padding: 16, marginBottom: 14 }}>
        <p className={s.overline} style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--color-warning)' }}>
          <Icon name="auth-expired-sm" size={16} />RESET LINK UNAVAILABLE
        </p>
        <p style={{ fontSize: 14, fontWeight: 600 }}>Request a new reset link</p>
      </div>
      <button type="button" className={s.primary} onClick={() => navigate('/forgot-password')}>Send a new reset link</button>
      <p className={s.center} style={{ lineHeight: '20px', marginTop: 8 }}>We’ll send the new link to your account email.</p>
    </Shell>
  );
}
