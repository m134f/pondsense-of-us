import type { ReactNode } from 'react';
import { farmerBrand } from '../lib/farmerBrand';
import './login.css';

export function LoginFrame({ title, eyebrow, subtitle, children }: {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return <main className="login-screen">
    <section className="login-card" aria-labelledby="login-title">
      <header className="login-brand">
        <img src={farmerBrand.logo} alt="" width={52} height={52} />
        <div>
          {eyebrow && <p>{eyebrow}</p>}
          <h1 id="login-title">{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </header>
      <div className="login-body">{children}</div>
    </section>
  </main>;
}
