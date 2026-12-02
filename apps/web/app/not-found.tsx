import Link from 'next/link';

export default function NotFound() {
  return (
    <div id="main-content" className="o-error">
      <div className="o-error__card">
        <h1 className="o-error__title">This page doesn&apos;t exist</h1>
        <p className="o-error__text">
          The address may be wrong, or the page was moved. Sign in to reach your logbook.
        </p>
        <p className="o-error__code">404</p>
        <div className="o-error__actions">
          <Link href="/login" className="o-btn o-btn--primary">Go to sign in</Link>
          <Link href="/" className="o-btn o-btn--secondary">Back to home</Link>
        </div>
      </div>
    </div>
  );
}
