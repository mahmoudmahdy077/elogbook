export default function Loading() {
  return (
    <div className="br-page" aria-busy="true" aria-label="Loading duty hours">
      <div className="br-head">
        <div style={{ width: '100%', maxWidth: 420 }}>
          <div className="br-skeleton__bar" style={{ width: '50%', height: 24, marginBottom: 10 }} />
          <div className="br-skeleton__bar" style={{ width: '80%' }} />
        </div>
      </div>
      <div className="br-sheet">
        <div className="br-skeleton__bar" style={{ width: '30%', marginBottom: 12 }} />
        <div className="br-figures br-figures--three">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <div className="br-skeleton__bar" style={{ width: '55%', height: 24 }} />
              <div className="br-skeleton__bar" style={{ width: '40%', marginTop: 8 }} />
            </div>
          ))}
        </div>
        <div className="br-week" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="br-week__day">
              <div className="br-skeleton__bar" style={{ width: '60%' }} />
              <div className="br-week__track"><div className="br-skeleton__bar" style={{ width: '100%', height: '60%' }} /></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
