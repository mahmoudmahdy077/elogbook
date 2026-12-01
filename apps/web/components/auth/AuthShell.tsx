import type { ReactNode } from 'react';
import { APP_NAME } from '@elogbook/shared';

interface AuthShellProps {
  /** The page's one sentence, set on the ink cover. */
  title: string;
  /** A supporting line under the title, only where the page already has one. */
  line?: ReactNode;
  /** True where the product name is the page's heading (the sign-in and sign-up pages). */
  brandHeading?: boolean;
  children: ReactNode;
  /** Links that sit under the sheet (terms, sign-up link, back to sign-in). */
  below?: ReactNode;
}

/**
 * The shared surface for the signed-out pages: a reversed cover that carries the
 * wordmark and the page's own sentence, and a paper column that carries the form.
 * Content, fields, handlers and ids stay with each page; this owns only the shell.
 */
export default function AuthShell({ title, line, brandHeading = false, children, below }: AuthShellProps) {
  const wordmark = brandHeading
    ? <h1 className="auth-wordmark">{APP_NAME}</h1>
    : <span className="auth-wordmark">{APP_NAME}</span>;

  return (
    <div id="main-content" className="auth-page">
      <div className="auth-shell">
        <aside className="auth-panel">
          {wordmark}
          <div className="auth-panel__foot">
            <span className="auth-panel__rule" aria-hidden="true" />
            {brandHeading
              ? <h2 className="auth-statement">{title}</h2>
              : <h1 className="auth-statement">{title}</h1>}
            {line ? <p className="auth-line">{line}</p> : null}
          </div>
        </aside>
        <main className="auth-main">
          <div className="auth-column">
            <div className="auth-card rounded-2xl border">{children}</div>
            {below}
          </div>
        </main>
      </div>
    </div>
  );
}
