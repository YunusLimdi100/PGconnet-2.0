/**
 * Cloudflare Pages Function — Same-Origin Reverse Proxy for `/api/*`.
 *
 * Request flow:
 *   Browser -> https://<project>.pages.dev/api/* -> Pages Function -> BACKEND_ORIGIN/api/*
 *
 * Why this exists:
 *   `*.pages.dev` and `*.onrender.com` are cross-site (both on the Public Suffix List).
 *   Proxying `/api/*` through Pages makes both `pgconnect_refresh_token` (HttpOnly,
 *   Path=/api/v1/auth) and `pgconnect_csrf_token` (Path=/) first-party host-only cookies
 *   on the frontend origin, enabling `SameSite=Lax` and cold-reload CSRF restoration.
 *
 * Required server-side Pages environment variable:
 *   BACKEND_ORIGIN  HTTPS origin of the FastAPI service (e.g. https://your-api.onrender.com).
 *                   Never expose this through a `VITE_*` variable.
 *
 * Optional local-dev-only override (e.g. with `wrangler pages dev`):
 *   ALLOW_INSECURE_BACKEND="true"  Permits `http://` only for loopback hosts.
 */

export interface ProxyEnv {
  BACKEND_ORIGIN?: string;
  ALLOW_INSECURE_BACKEND?: string;
}

export interface PagesProxyContext {
  request: Request;
  env: ProxyEnv;
}

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit & { duplex?: "half" }
) => Promise<Response>;

const ALLOWED_METHODS = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "authorization",
  "content-type",
  "cookie",
  "origin",
  "referer",
  "user-agent",
  "x-csrf-token",
  "x-request-id",
] as const;

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/**
 * Explicit allowlist of legitimate API response headers forwarded to clients.
 * Infrastructure headers (e.g. `server`, `x-powered-by`, `x-render-origin-server`,
 * `rndr-id`, `cf-*`) and hop-by-hop headers are intentionally excluded.
 * `location`, `set-cookie`, `cache-control`, and `pragma` are handled separately.
 */
const FORWARDED_RESPONSE_HEADERS = new Set([
  "accept-ranges",
  "content-disposition",
  "content-language",
  "content-type",
  "etag",
  "last-modified",
  "permissions-policy",
  "referrer-policy",
  "retry-after",
  "strict-transport-security",
  "vary",
  "www-authenticate",
  "x-content-type-options",
  "x-frame-options",
  "x-request-id",
]);

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

type HeadersWithMultiCookie = Headers & {
  getSetCookie?: () => string[];
  getAll?: (name: string) => string[];
};

function jsonError(status: number, detail: string): Response {
  return new Response(JSON.stringify({ detail }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * Validate the server-side `BACKEND_ORIGIN` binding.
 * Returns a normalized origin URL, or `null` if missing or unsafe.
 */
export function resolveBackendOrigin(env: ProxyEnv): URL | null {
  const raw = env.BACKEND_ORIGIN?.trim();
  if (!raw) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  // Reject embedded credentials, non-root paths, query strings, and fragments.
  if (
    parsed.username ||
    parsed.password ||
    (parsed.pathname !== "/" && parsed.pathname !== "") ||
    parsed.search ||
    parsed.hash
  ) {
    return null;
  }

  if (parsed.protocol === "https:") {
    return new URL(parsed.origin);
  }

  if (
    parsed.protocol === "http:" &&
    env.ALLOW_INSECURE_BACKEND === "true" &&
    isLoopbackHostname(parsed.hostname)
  ) {
    return new URL(parsed.origin);
  }

  return null;
}

function extractSetCookieHeaders(headers: Headers): string[] {
  const h = headers as HeadersWithMultiCookie;
  if (typeof h.getSetCookie === "function") {
    return h.getSetCookie();
  }
  if (typeof h.getAll === "function") {
    return h.getAll("Set-Cookie");
  }
  const single = headers.get("Set-Cookie");
  return single ? [single] : [];
}

function buildUpstreamHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return headers;
}

/**
 * Keep redirects strictly on the Pages origin.
 *
 * FastAPI enables `redirect_slashes=True` by default, so Starlette emits
 * absolute `Location` URLs pointing at the backend origin (or `http://` if
 * TLS was terminated upstream). Rewrite matching backend-origin redirects to
 * relative paths, preserve already-relative `/...` paths, and drop unexpected
 * cross-origin redirects (the backend exposes no external redirects).
 */
export function rewriteLocationHeader(
  rawLocation: string,
  backendOrigin: URL
): string | null {
  const trimmed = rawLocation.trim();
  if (!trimmed) return null;

  // Already a relative same-origin path (reject protocol-relative `//host/...`).
  if (trimmed.startsWith("/")) {
    return trimmed.startsWith("//") ? null : trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const sameHost =
    parsed.hostname.toLowerCase() === backendOrigin.hostname.toLowerCase();
  const isHttpScheme =
    parsed.protocol === "https:" || parsed.protocol === "http:";
  const compatiblePort =
    parsed.port === backendOrigin.port ||
    (parsed.protocol === "http:" && parsed.port === "" && backendOrigin.port === "");

  if (sameHost && isHttpScheme && compatiblePort) {
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }

  // Drop unexpected external redirects so browsers cannot be moved off-origin.
  return null;
}

function buildClientHeaders(
  upstreamHeaders: Headers,
  backendOrigin: URL
): Headers {
  const headers = new Headers();
  upstreamHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      HOP_BY_HOP_HEADERS.has(lower) ||
      lower === "set-cookie" ||
      lower === "location" ||
      !FORWARDED_RESPONSE_HEADERS.has(lower)
    ) {
      return;
    }
    headers.append(key, value);
  });

  const rawLocation = upstreamHeaders.get("location");
  if (rawLocation !== null) {
    const safeLocation = rewriteLocationHeader(rawLocation, backendOrigin);
    if (safeLocation !== null) {
      headers.set("Location", safeLocation);
    }
  }

  // Preserve every Set-Cookie header independently so refresh and CSRF cookies
  // are never collapsed or overwritten.
  for (const cookie of extractSetCookieHeaders(upstreamHeaders)) {
    headers.append("Set-Cookie", cookie);
  }

  // Enforce non-caching on all proxied API responses.
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  return headers;
}

/**
 * Proxy handler usable directly by Cloudflare Pages Functions and unit tests.
 */
export async function handleApiProxyRequest(
  context: PagesProxyContext,
  fetchImpl: FetchLike = fetch as FetchLike
): Promise<Response> {
  const { request, env } = context;
  const method = request.method.toUpperCase();

  if (!ALLOWED_METHODS.has(method)) {
    return jsonError(405, "Method not allowed.");
  }

  const backendOrigin = resolveBackendOrigin(env);
  if (backendOrigin === null) {
    return jsonError(503, "API proxy is not configured.");
  }

  let incomingUrl: URL;
  try {
    incomingUrl = new URL(request.url);
  } catch {
    return jsonError(400, "Invalid request URL.");
  }

  // Assign pathname and search onto the validated origin URL so protocol-relative
  // paths (e.g. `//evil.example`) can never redirect the request to another host.
  const targetUrl = new URL(backendOrigin.origin);
  targetUrl.pathname = incomingUrl.pathname;
  targetUrl.search = incomingUrl.search;

  const hasBody = method !== "GET" && method !== "HEAD" && request.body !== null;
  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers: buildUpstreamHeaders(request.headers),
    redirect: "manual",
  };
  if (hasBody) {
    init.body = request.body;
    init.duplex = "half";
  }

  let upstream: Response;
  try {
    upstream = await fetchImpl(targetUrl.toString(), init);
  } catch {
    // Do not retry non-idempotent requests and never expose internal origin URLs.
    return jsonError(502, "Upstream API service is unavailable.");
  }

  const responseBody = method === "HEAD" ? null : upstream.body;
  return new Response(responseBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: buildClientHeaders(upstream.headers, backendOrigin),
  });
}

/**
 * Cloudflare Pages Functions catch-all entry point for `/api/*`.
 */
export function onRequest(context: PagesProxyContext): Promise<Response> {
  return handleApiProxyRequest(context);
}

