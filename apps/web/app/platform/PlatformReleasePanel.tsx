import type { ReleaseInfo } from '@/lib/platform/release-info';

/**
 * Read-only runtime release status for the platform console. Renders only
 * allowlisted metadata from `readReleaseInfo`; there are no inputs, actions or
 * shell access here.
 */
export default function PlatformReleasePanel({ info }: { info: ReleaseInfo }) {
  const rows: { label: string; value: string; mono?: boolean }[] = [
    { label: 'Environment', value: info.environment },
    { label: 'Version', value: info.version ?? 'Not reported', mono: true },
    { label: 'Commit', value: info.commitShort ?? 'Not reported', mono: true },
    { label: 'Branch', value: info.branch ?? 'Not reported', mono: true },
    { label: 'Commit message', value: info.commitMessage ?? 'Not reported' },
    { label: 'Deployment ID', value: info.deploymentId ?? 'Not reported', mono: true },
    { label: 'Deployment URL', value: info.deploymentUrl ?? 'Not reported', mono: true },
    { label: 'Region', value: info.region ?? 'Not reported', mono: true },
    {
      label: 'Built at',
      value: info.builtAt ? `${info.builtAt} (UTC)` : 'Not reported',
      mono: true,
    },
  ];

  return (
    <section className="pf-sheet" aria-labelledby="pf-release-title">
      <div className="pf-panel-head">
        <h2 id="pf-release-title">Release status</h2>
        <p>
          Read-only deployment metadata reported by the running web build. To update the live
          product, merge an approved change to <code>main</code>; routine settings changes live in
          the panels on this page.
        </p>
      </div>
      <div className="pf-table-wrap">
        <table className="pf-table">
          <caption className="sr-only">Runtime release metadata</caption>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <td data-label="Field">
                  <span className="pf-name">{row.label}</span>
                </td>
                <td data-label="Value" className={row.mono ? 'pf-cell-code' : undefined}>
                  {row.value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
