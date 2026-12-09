import type { ReactNode } from 'react';
import loginIllustration from '../assets/branding/login-store.webp';
import { BrandMark } from './BrandMark';
import { ThemeToggle } from './ThemeToggle';
import s from './AuthLayout.module.css';

// Left brand panel shared by the sign-in and password-recovery screens.
export function AuthLayout({ children, plain }: { children: ReactNode; plain?: boolean }) {
  return (
    <div className={s.page}>
      <aside className={s.brandPanel}>
        <div className={s.logo}>
          <BrandMark size={36} />
          <p>
            <span>SUPERMARKET</span>
            <span>OPS</span>
          </p>
        </div>
        <img className={s.illustration} src={loginIllustration} width={1280} height={853} alt="" aria-hidden="true" fetchPriority="high" />
        <div className={s.copy}>
          <h1 className={s.headline}>
            Real-time supermarket
            <br />
            operations, <em>powered by AI.</em>
          </h1>
          <p className={s.lede}>Monitor queues, crowding and incidents live — and turn camera video into action for your store team.</p>
        </div>
      </aside>
      <div className={`${s.formSide} ${plain ? s.plain : ''}`}>
        <div className={s.appearance}><ThemeToggle /></div>
        {children}
      </div>
    </div>
  );
}
