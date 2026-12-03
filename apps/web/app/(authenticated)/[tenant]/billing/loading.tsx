export default function Loading() {
  return (
    <div className="br-page" aria-busy="true" aria-label="Loading billing">
      <div className="br-head">
        <div style={{ width: '100%', maxWidth: 420 }}>
          <div className="br-skeleton__bar" style={{ width: '55%', height: 24, marginBottom: 10 }} />
          <div className="br-skeleton__bar" style={{ width: '85%' }} />
        </div>
      </div>
      <div className="br-sheet">
        <div className="br-skeleton__bar" style={{ width: '22%' }} />
        <div className="br-skeleton__bar" style={{ width: '42%', height: 26, marginTop: 10 }} />
      </div>
      <div className="br-sheet">
        <div className="br-skeleton__bar" style={{ width: '30%', marginBottom: 8 }} />
        <div className="br-skeleton__row" />
        <div className="br-skeleton__row" />
        <div className="br-skeleton__row" />
      </div>
      <div className="br-sheet">
        <div className="br-skeleton__bar" style={{ width: '30%', marginBottom: 12 }} />
        <div className="br-figures br-figures--two">
          <div className="br-skeleton__bar" style={{ height: 28, width: '45%' }} />
          <div className="br-skeleton__bar" style={{ height: 28, width: '45%' }} />
        </div>
      </div>
    </div>
  );
}
