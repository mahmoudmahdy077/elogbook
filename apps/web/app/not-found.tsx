import Link from 'next/link';

export default function NotFound() {
  return (
    <div id="main-content" className="o-error">
      <div className="o-error__card">
        <h1 className="o-error__title">This page doesn&apos;t exist</h1>
        <p className="o-error__text">
          The address may be wrong, or the page was moved. Sign in to reach your logbook.
        </p>
        <div className="o-error__actions">
          <Link href="/login" className="o-btn o-btn--primary">Go to sign in</Link>
        </div>
      </div>
    </div>
  );
}
