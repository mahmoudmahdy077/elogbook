/**
 * Dashboard loading state.
 * Paints the same ruled shapes as the page's Suspense fallback, so the first
 * frame on navigation is the ledger layout, not the old card grid.
 */
export default function DashboardLoading() {
  return (
    <div className="dash" aria-hidden="true">
      <div className="dash-head">
        <span className="dash-skel dash-skel--title" />
        <span className="dash-skel dash-skel--action" />
      </div>

      <div className="dash-stats">
        {Array.from({ length: 4 }).map((_, i) => (
          <div className="dash-stat" key={`stat-${i}`}>
            <span className="dash-skel dash-skel--label" />
            <span className="dash-skel dash-skel--figure" />
          </div>
        ))}
      </div>

      <div className="dash-grid">
        <div className="dash-section">
          <div className="dash-section__head"><span className="dash-skel dash-skel--head" /></div>
          {Array.from({ length: 3 }).map((_, i) => (
            <div className="dash-row" key={`left-${i}`}><span className="dash-skel dash-skel--row" /></div>
          ))}
        </div>
        <div className="dash-section">
          <div className="dash-section__head"><span className="dash-skel dash-skel--head" /></div>
          {Array.from({ length: 3 }).map((_, i) => (
            <div className="dash-row" key={`right-${i}`}><span className="dash-skel dash-skel--row" /></div>
          ))}
        </div>
      </div>
    </div>
  );
}
