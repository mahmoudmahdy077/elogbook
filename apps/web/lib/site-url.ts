/**
 * Origin helpers for redirects and links created during a request.
 *
 * The public origin is taken from the host the caller actually used
 * (`x-forwarded-host` / `host`) rather than trusting `NEXT_PUBLIC_SITE_URL`
 * blindly. A stale env value pointing at a retired Vercel deployment must not
 * send sign-outs, invitations, or password resets to a dead host.
 */

function hostOrigin(host: string | null, proto: string | null, fallbackUrl?: string): string | null {
  const cleanHost = host?.split(',')[0]?.trim();
  if (!cleanHost) return null;
  let protocol = proto?.split(',')[0]?.trim();
  if (!protocol) {
    if (cleanHost.startsWith('localhost') || cleanHost.startsWith('127.0.0.1')) {
      protocol = 'http';
    } else if (fallbackUrl) {
      try {
        protocol = new URL(fallbackUrl).protocol.replace(':', '');
      } catch {
        protocol = 'https';
      }
    } else {
      protocol = 'https';
    }
  }
  return `${protocol}://${cleanHost}`;
}

/** Public origin for a Route Handler / Request. */
export function getRequestOrigin(request: Request): string {
  const fromHost = hostOrigin(
    request.headers.get('x-forwarded-host') ?? request.headers.get('host'),
    request.headers.get('x-forwarded-proto'),
    request.url,
  );
  if (fromHost) return fromHost;
  try {
    return new URL(request.url).origin;
  } catch {
    return process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  }
}

/** Public origin from request headers inside a Server Component. */
export async function getServerOrigin(): Promise<string> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const fromHost = hostOrigin(
      h.get('x-forwarded-host') ?? h.get('host'),
      h.get('x-forwarded-proto'),
    );
    if (fromHost) return fromHost;
  } catch {
    // Outside a request scope (unit tests, build-time rendering).
  }
  return process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
}
