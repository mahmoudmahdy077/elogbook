export default function Loading() {
  return (
    <div className="br-page" aria-busy="true" aria-label="Loading reports">
      <div className="br-head">
        <div style={{ width: '100%', maxWidth: 420 }}>
          <div className="br-skeleton__bar" style={{ width: '55%', height: 24, marginBottom: 10 }} />
          <div className="br-skeleton__bar" style={{ width: '85%' }} />
        </div>
      </div>
      <div className="br-sheet">
        <div className="br-figures">
          {[0, 1, 2, 3].map((i) => (
            <div key={i}>
              <div className="br-skeleton__bar" style={{ width: '45%', height: 28 }} />
              <div className="br-skeleton__bar" style={{ width: '70%', marginTop: 8 }} />
            </div>
          ))}
        </div>
      </div>
      <div className="br-grid-2">
        <div className="br-sheet">
          <div className="br-skeleton__bar" style={{ width: '45%', marginBottom: 12 }} />
          <div className="br-skeleton__row" />
          <div className="br-skeleton__row" />
          <div className="br-skeleton__row" />
        </div>
        <div className="br-sheet">
          <div className="br-skeleton__bar" style={{ width: '45%', marginBottom: 12 }} />
          <div className="br-skeleton__bar" style={{ height: 12, marginBottom: 10 }} />
          <div className="br-skeleton__row" />
          <div className="br-skeleton__row" />
        </div>
      </div>
    </div>
  );
}
