// Security-hardened fetcher for OAuth Client ID Metadata Documents (CIMD).
// Refuses HTTP redirects (301, 302, 303, 307, 308) to prevent SSRF/redirect
// abuse, while allowing 304 Not Modified through so Better Auth's CIMD plugin
// can revalidate cached documents with If-None-Match.
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function safeFetchClientMetadata(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url =
    input instanceof Request
      ? new URL(input.url)
      : input instanceof URL
        ? input
        : new URL(input);

  if (url.protocol !== "https:") {
    throw new Error(
      `Client ID Metadata Document URL must use HTTPS (got ${url.protocol}).`,
    );
  }

  const response = await fetch(input, {
    ...init,
    redirect: "manual",
  });

  if (REDIRECT_STATUSES.has(response.status)) {
    throw new Error(
      `Refused redirect (HTTP ${response.status}) while fetching Client ID Metadata Document from ${url.origin}.`,
    );
  }

  // Allow 304 Not Modified (and normal 2xx / error responses) through.
  return response;
}
