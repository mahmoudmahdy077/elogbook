# Real-user Web Vitals p75 report

The public telemetry route `POST /api/metrics/vitals` (S3-L4) logs one anonymous
structured line per browser sample to the platform log stream:

```
[web-vital] {"name":"LCP","value":1840,"rating":"good","category":"authenticated","receivedAt":"..."}
```

`apps/web/scripts/summarize-vitals.mjs` reads those lines from a log export or
stdin and reports count, p50, p75 and p95 per page category and metric. It uses
the same allowlist and Core Web Vitals thresholds as the server sanitizer and
never stores data, calls a network service, or adds a dependency.

## Usage

```bash
# Pipe logs from your log viewer or Vercel CLI
vercel logs <deployment-url> | pnpm perf:vitals

# Or summarize a saved log export
pnpm perf:vitals --file vitals.log

# Machine-readable output and a larger minimum group size
pnpm perf:vitals --file vitals.log --json --min-samples 50
```

Defaults: `--min-samples 20` samples per category/metric before a group is marked
`PASS` or `WARN`; smaller groups show `INSUFFICIENT (<20)` instead of pretending
to be a budget result. Exit code `2` means no valid `[web-vital]` lines were
found; exit code `1` means a bad argument or unreadable file.

## Reading the report

| Metric | Good p75 | Poor above |
| --- | ---: | ---: |
| LCP | 2500 ms | 4000 ms |
| INP | 200 ms | 500 ms |
| CLS | 0.1 | 0.25 |
| TTFB | 800 ms | 1800 ms |
| FCP | 1800 ms | 3000 ms |

These are Google Core Web Vitals thresholds applied to real-user samples; they
are advisory for the E5 throttled-connection p75 page budget, which still needs
a seeded preview browser run. Log retention limits the window, and the report
does not replace load tests at 100/500 concurrent users on preview.
