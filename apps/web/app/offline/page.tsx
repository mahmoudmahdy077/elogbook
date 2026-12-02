'use client';

export default function OfflinePage() {
  return (
    <div className="o-error">
      <div className="o-error__card">
        <h1 className="o-error__title">You are offline</h1>
        <p className="o-error__text">
          E-Logbook could not reach the network. Check your connection, then try again.
        </p>
        <p className="o-error__code">offline</p>
        <div className="o-error__actions">
          <button type="button" onClick={() => window.location.reload()} className="o-btn o-btn--primary">
            Try again
          </button>
          <a href="/" className="o-btn o-btn--secondary">Go to the app</a>
        </div>
        <p className="o-offline__hint">
          This page comes from the cached shell on this device; live data needs the connection.
        </p>
      </div>
    </div>
  );
}
