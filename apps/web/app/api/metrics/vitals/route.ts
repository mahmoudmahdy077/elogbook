import { NextRequest, NextResponse } from 'next/server';
import { sanitizeVitalSample } from '@/lib/perf/web-vitals';

const MAX_BODY_BYTES = 2048;

/**
 * Public, write-only telemetry intake for coarse real-user Web Vitals.
 * Stores no rows and accepts no identifiers: the body is strict-allowlisted,
 * the rating is recomputed server-side, and the structured line goes to the
 * platform log stream. Middleware's existing `api:` limiter guards abuse.
 */
export async function POST(request: NextRequest) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  const sample = sanitizeVitalSample(parsed);
  if (!sample) {
    return new NextResponse(null, { status: 400 });
  }

  console.info('[web-vital]', JSON.stringify({ ...sample, receivedAt: new Date().toISOString() }));
  return new NextResponse(null, { status: 204 });
}
