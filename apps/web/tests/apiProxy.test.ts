import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  handleApiProxyRequest,
  onRequest,
  resolveBackendOrigin,
  rewriteLocationHeader,
  type ProxyEnv,
} from "../functions/api/[[path]].ts";

const PROD_ENV: ProxyEnv = {
  BACKEND_ORIGIN: "https://pgconnect-api.example-render.test",
};

describe("Pages Function origin validation", () => {
  it("accepts clean HTTPS origins and rejects missing, insecure, credentialed, or pathful values", () => {
    assert.equal(
      resolveBackendOrigin(PROD_ENV)?.origin,
      "https://pgconnect-api.example-render.test"
    );
    assert.equal(resolveBackendOrigin({}), null);
    assert.equal(resolveBackendOrigin({ BACKEND_ORIGIN: "   " }), null);
    assert.equal(resolveBackendOrigin({ BACKEND_ORIGIN: "not-a-url" }), null);
    assert.equal(
      resolveBackendOrigin({ BACKEND_ORIGIN: "http://api.example.com" }),
      null
    );
    assert.equal(
      resolveBackendOrigin({
        BACKEND_ORIGIN: "http://127.0.0.1:8001",
      }),
      null
    );
    assert.equal(
      resolveBackendOrigin({
        BACKEND_ORIGIN: "http://127.0.0.1:8001",
        ALLOW_INSECURE_BACKEND: "true",
      })?.origin,
      "http://127.0.0.1:8001"
    );
    assert.equal(
      resolveBackendOrigin({
        BACKEND_ORIGIN: "http://api.example.com",
        ALLOW_INSECURE_BACKEND: "true",
      }),
      null
    );
    assert.equal(
      resolveBackendOrigin({
        BACKEND_ORIGIN: "https://user:pass@api.example.com",
      }),
      null
    );
    assert.equal(
      resolveBackendOrigin({
        BACKEND_ORIGIN: "https://api.example.com/subpath",
      }),
      null
    );
    assert.equal(
      resolveBackendOrigin({
        BACKEND_ORIGIN: "https://api.example.com?foo=bar",
      }),
      null
    );
  });

  it("returns safe 503 without leaking env names or values when BACKEND_ORIGIN is missing or invalid", async () => {
    const res = await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev/api/v1/listings"),
        env: { BACKEND_ORIGIN: "http://insecure.example.com" },
      },
      async () => {
        throw new Error("fetch should not be called");
      }
    );

    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const text = await res.text();
    assert.ok(!text.includes("BACKEND_ORIGIN"));
    assert.ok(!text.includes("insecure.example.com"));
  });
});

describe("Pages Function API proxy forwarding", () => {
  it("forwards method, path, query string, and allowed headers while stripping hop-by-hop and spoofed headers", async () => {
    let seenUrl = "";
    let seenInit: (RequestInit & { duplex?: "half" }) | undefined;

    const req = new Request(
      "https://pgconnect.pages.dev/api/v1/listings?city=Bengaluru&amenities=wifi&amenities=ac&page=2",
      {
        method: "GET",
        headers: {
          Origin: "https://pgconnect.pages.dev",
          Authorization: "Bearer access-123",
          "X-CSRF-Token": "csrf-456",
          Cookie: "pgconnect_refresh_token=r1; pgconnect_csrf_token=csrf-456",
          Accept: "application/json",
          Connection: "keep-alive",
          "Keep-Alive": "timeout=5",
          "Transfer-Encoding": "chunked",
          "X-User-Id": "spoofed-admin",
          "X-Forwarded-User": "spoofed",
        },
      }
    );

    const res = await handleApiProxyRequest(
      { request: req, env: PROD_ENV },
      async (url, init) => {
        seenUrl = String(url);
        seenInit = init;
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=3600",
            Connection: "keep-alive",
          },
        });
      }
    );

    assert.equal(
      seenUrl,
      "https://pgconnect-api.example-render.test/api/v1/listings?city=Bengaluru&amenities=wifi&amenities=ac&page=2"
    );
    assert.equal(seenInit?.method, "GET");
    assert.equal(seenInit?.redirect, "manual");
    assert.equal(seenInit?.body, undefined);

    const forwarded = seenInit?.headers as Headers;
    assert.equal(forwarded.get("origin"), "https://pgconnect.pages.dev");
    assert.equal(forwarded.get("authorization"), "Bearer access-123");
    assert.equal(forwarded.get("x-csrf-token"), "csrf-456");
    assert.equal(
      forwarded.get("cookie"),
      "pgconnect_refresh_token=r1; pgconnect_csrf_token=csrf-456"
    );
    assert.equal(forwarded.get("accept"), "application/json");
    assert.equal(forwarded.get("connection"), null);
    assert.equal(forwarded.get("keep-alive"), null);
    assert.equal(forwarded.get("transfer-encoding"), null);
    assert.equal(forwarded.get("x-user-id"), null);
    assert.equal(forwarded.get("x-forwarded-user"), null);

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("Pragma"), "no-cache");
    assert.equal(res.headers.get("connection"), null);
    assert.deepEqual(await res.json(), { items: [] });
  });

  it("preserves multiple Set-Cookie headers independently without overwriting or folding", async () => {
    const refreshCookie =
      "pgconnect_refresh_token=abc123; HttpOnly; Max-Age=604800; Path=/api/v1/auth; SameSite=lax; Secure";
    const csrfCookie =
      "pgconnect_csrf_token=xyz789; Max-Age=604800; Path=/; SameSite=lax; Secure";

    const res = await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev/api/v1/auth/login", {
          method: "POST",
          headers: {
            Origin: "https://pgconnect.pages.dev",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "a@example.com", password: "secret" }),
        }),
        env: PROD_ENV,
      },
      async () => {
        const headers = new Headers({ "Content-Type": "application/json" });
        headers.append("Set-Cookie", refreshCookie);
        headers.append("Set-Cookie", csrfCookie);
        return new Response(JSON.stringify({ access_token: "tok" }), {
          status: 200,
          headers,
        });
      }
    );

    const cookies = res.headers.getSetCookie();
    assert.equal(cookies.length, 2);
    assert.deepEqual(cookies, [refreshCookie, csrfCookie]);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  });

  it("does not attach body to HEAD requests and strips HEAD response body", async () => {
    let seenInit: RequestInit | undefined;
    const res = await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev/api/v1/health", {
          method: "HEAD",
        }),
        env: PROD_ENV,
      },
      async (_url, init) => {
        seenInit = init;
        return new Response(null, { status: 200 });
      }
    );

    assert.equal(seenInit?.method, "HEAD");
    assert.equal(seenInit?.body, undefined);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "");
  });

  it("streams multipart FormData request bodies with intact boundary", async () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      "photo.png"
    );
    const req = new Request(
      "https://pgconnect.pages.dev/api/v1/provider/listings/123/images",
      {
        method: "POST",
        headers: { Authorization: "Bearer tok" },
        body: form,
      }
    );

    let seenContentType = "";
    let seenBodyText = "";
    const res = await handleApiProxyRequest(
      { request: req, env: PROD_ENV },
      async (_url, init) => {
        seenContentType = (init?.headers as Headers).get("content-type") ?? "";
        seenBodyText = await new Response(init?.body).text();
        return new Response(JSON.stringify({ id: "img-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
    );

    assert.ok(seenContentType.startsWith("multipart/form-data; boundary="));
    assert.ok(seenBodyText.includes('filename="photo.png"'));
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { id: "img-1" });
  });

  it("preserves manual redirect responses and upstream 4xx/5xx errors verbatim", async () => {
    const redirRes = await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev/api/v1/old"),
        env: PROD_ENV,
      },
      async (_url, init) => {
        assert.equal(init?.redirect, "manual");
        return new Response(null, {
          status: 302,
          headers: { Location: "/api/v1/new" },
        });
      }
    );
    assert.equal(redirRes.status, 302);
    assert.equal(redirRes.headers.get("Location"), "/api/v1/new");

    const errRes = await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev/api/v1/users/me/inquiries", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
        env: PROD_ENV,
      },
      async () =>
        new Response(JSON.stringify({ detail: "Conflict detail" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        })
    );
    assert.equal(errRes.status, 409);
    assert.deepEqual(await errRes.json(), { detail: "Conflict detail" });
  });

  it("returns safe 502 without retrying non-idempotent POST/PATCH on upstream failure", async () => {
    let calls = 0;
    const res = await handleApiProxyRequest(
      {
        request: new Request(
          "https://pgconnect.pages.dev/api/v1/provider/inquiries/1/status",
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "contacted" }),
          }
        ),
        env: PROD_ENV,
      },
      async () => {
        calls += 1;
        throw new TypeError("fetch failed");
      }
    );

    assert.equal(calls, 1);
    assert.equal(res.status, 502);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const text = await res.text();
    assert.ok(!text.includes("example-render.test"));
    assert.ok(!text.includes("fetch failed"));
  });

  it("rewrites absolute backend-origin redirects (including http TLS-terminated) to relative paths and drops external redirects", async () => {
    const origin = new URL(PROD_ENV.BACKEND_ORIGIN!);
    assert.equal(
      rewriteLocationHeader(
        "https://pgconnect-api.example-render.test/api/v1/listings/?city=Bengaluru",
        origin
      ),
      "/api/v1/listings/?city=Bengaluru"
    );
    assert.equal(
      rewriteLocationHeader(
        "http://pgconnect-api.example-render.test/api/v1/listings?page=2#top",
        origin
      ),
      "/api/v1/listings?page=2#top"
    );
    assert.equal(
      rewriteLocationHeader("/api/v1/new?ok=1", origin),
      "/api/v1/new?ok=1"
    );
    assert.equal(
      rewriteLocationHeader("//evil.example/api/v1/login", origin),
      null
    );
    assert.equal(
      rewriteLocationHeader("https://evil.example/phish", origin),
      null
    );

    const trailingSlashRes = await handleApiProxyRequest(
      {
        request: new Request(
          "https://pgconnect.pages.dev/api/v1/listings/?city=Pune"
        ),
        env: PROD_ENV,
      },
      async () =>
        new Response(null, {
          status: 307,
          headers: {
            Location:
              "https://pgconnect-api.example-render.test/api/v1/listings?city=Pune",
          },
        })
    );
    assert.equal(trailingSlashRes.status, 307);
    assert.equal(
      trailingSlashRes.headers.get("Location"),
      "/api/v1/listings?city=Pune"
    );

    const externalRes = await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev/api/v1/weird"),
        env: PROD_ENV,
      },
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: "https://external.example.com/somewhere" },
        })
    );
    assert.equal(externalRes.status, 302);
    assert.equal(externalRes.headers.get("Location"), null);
  });

  it("forwards allowlisted response headers and strips internal infrastructure headers", async () => {
    const res = await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev/api/v1/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
        env: PROD_ENV,
      },
      async () =>
        new Response(JSON.stringify({ detail: "Too many requests." }), {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Content-Disposition": 'inline; filename="report.json"',
            "Retry-After": "42",
            "WWW-Authenticate": "Bearer",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "X-Request-Id": "req-123",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            Server: "uvicorn",
            "X-Powered-By": "FastAPI",
            "X-Render-Origin-Server": "uvicorn",
            "Rndr-Id": "secret-render-id",
            "CF-Ray": "internal-ray",
            Connection: "keep-alive",
          },
        })
    );

    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Content-Type"), "application/json");
    assert.equal(
      res.headers.get("Content-Disposition"),
      'inline; filename="report.json"'
    );
    assert.equal(res.headers.get("Retry-After"), "42");
    assert.equal(res.headers.get("WWW-Authenticate"), "Bearer");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("X-Request-Id"), "req-123");
    assert.equal(
      res.headers.get("Referrer-Policy"),
      "strict-origin-when-cross-origin"
    );
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("Pragma"), "no-cache");

    // Internal / hop-by-hop headers must not leak.
    assert.equal(res.headers.get("Server"), null);
    assert.equal(res.headers.get("X-Powered-By"), null);
    assert.equal(res.headers.get("X-Render-Origin-Server"), null);
    assert.equal(res.headers.get("Rndr-Id"), null);
    assert.equal(res.headers.get("CF-Ray"), null);
    assert.equal(res.headers.get("Connection"), null);
    assert.deepEqual(await res.json(), { detail: "Too many requests." });
  });

  it("rejects unsupported methods and keeps protocol-relative paths locked to BACKEND_ORIGIN", async () => {
    // Use an HTTP method outside our allowlist that Node's Request constructor accepts.
    const unsupportedRes = await onRequest({
      request: new Request("https://pgconnect.pages.dev/api/v1/health", {
        method: "PROPFIND",
      }),
      env: PROD_ENV,
    });
    assert.equal(unsupportedRes.status, 405);

    let seenUrl = "";
    await handleApiProxyRequest(
      {
        request: new Request("https://pgconnect.pages.dev//evil.example/api/v1/listings"),
        env: PROD_ENV,
      },
      async (url) => {
        seenUrl = String(url);
        return new Response("{}", { status: 200 });
      }
    );
    assert.equal(new URL(seenUrl).origin, PROD_ENV.BACKEND_ORIGIN);
  });
});

