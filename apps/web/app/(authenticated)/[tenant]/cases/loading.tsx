/**
 * Cases list loading state.
 * Paints the same ruled register as the page: header bars, the filter row and
 * the table's rules, so the first frame on navigation is not a card grid.
 */
export default function CasesLoading() {
  return (
    <div className="case-page" aria-hidden="true">
      <div className="case-head">
        <div>
          <span className="case-skel case-skel--title" />
          <div style={{ height: 10 }} />
          <span className="case-skel case-skel--line" />
        </div>
        <span className="case-skel" style={{ width: 140, height: 40, borderRadius: 999 }} />
      </div>
      <div className="case-filters">
        <span className="case-skel" style={{ width: 220, height: 40 }} />
        <span className="case-skel" style={{ width: 260, height: 32, borderRadius: 999 }} />
      </div>
      <table className="case-table">
        <thead>
          <tr>
            <th scope="col">Case</th>
            <th scope="col" className="case-col-date">Date</th>
            <th scope="col" className="case-col-status">Status</th>
            <th scope="col" className="case-col-actions"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 8 }).map((_, i) => (
            <tr key={`row-${i}`}>
              <td colSpan={4}><span className="case-skel case-skel--row" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
