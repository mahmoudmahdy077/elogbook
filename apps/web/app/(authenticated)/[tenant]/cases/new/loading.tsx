export default function Loading() {
  return (
    <div className="cf-page" aria-hidden="true">
      <div className="cf-head">
        <div>
          <span className="case-skel dash-skel--title" style={{ width: 200, height: 26 }} />
          <div style={{ height: 10 }} />
          <span className="case-skel dash-skel--line" style={{ width: 260 }} />
        </div>
        <span className="case-skel" style={{ width: 150, height: 40, borderRadius: 999 }} />
      </div>
      <div className="cf-sheet">
        <span className="case-skel" style={{ width: '100%', height: 44 }} />
        <span className="case-skel" style={{ width: '100%', height: 120 }} />
      </div>
    </div>
  );
}
