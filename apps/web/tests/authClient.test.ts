import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import {
  resolveApiV1BaseUrl,
  resolveLegacyApiBaseUrl,
} from "../src/config/env.ts";
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  refreshAuthSession,
  registerUser,
  type UserPublic,
} from "../src/api/authApi.ts";
import { ApiError } from "../src/api/client.ts";
import {
  CSRF_HEADER_NAME,
  clearAuthTokens,
  getAccessToken,
  getCsrfToken,
  setAccessToken,
  setCsrfToken,
} from "../src/api/tokenStore.ts";
import {
  configureV1AuthHooks,
  formatApiErrorDetail,
  resetV1AuthCoordinator,
  v1Request,
} from "../src/api/v1Client.ts";

const sampleUser: UserPublic = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "alice@example.com",
  full_name: "Alice Student",
  phone: null,
  role: "user",
  status: "active",
  is_email_verified: false,
  created_at: "2026-12-28T16:00:00Z",
  updated_at: "2026-12-28T16:00:00Z",
  last_login_at: "2026-12-28T16:05:00Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  resetV1AuthCoordinator();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetV1AuthCoordinator();
});

describe("API URL configuration", () => {
  it("normalizes empty, origin-only, and /api/v1 URLs without breaking legacy paths", () => {
    assert.equal(resolveApiV1BaseUrl(""), "/api/v1");
    assert.equal(resolveApiV1BaseUrl("http://localhost:8001"), "http://localhost:8001/api/v1");
    assert.equal(
      resolveApiV1BaseUrl("http://localhost:8001/api/v1/"),
      "http://localhost:8001/api/v1"
    );
    assert.equal(
      resolveLegacyApiBaseUrl("http://localhost:8001/api/v1"),
      "http://localhost:8001"
    );
    assert.equal(resolveLegacyApiBaseUrl(""), "");
  });

  it("extracts FastAPI string and array validation error details", () => {
    assert.equal(formatApiErrorDetail({ detail: "Invalid credentials" }), "Invalid credentials");
    assert.equal(
      formatApiErrorDetail({ detail: [{ msg: "Field required" }] }),
      "Field required"
    );
  });
});

describe("v1 HTTP client & auth API", () => {
  it("sends credentials: include on all requests and handles FormData without forcing JSON content-type", async () => {
    const captured: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({ url: String(input), init: init ?? {} });
      return jsonResponse({ ok: true });
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new Blob(["abc"], { type: "image/jpeg" }), "room.jpg");

    await v1Request("/contractor/listings/1/images", {
      method: "POST",
      formData: form,
      auth: true,
      baseUrl: "http://localhost:8001/api/v1",
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, "http://localhost:8001/api/v1/contractor/listings/1/images");
    assert.equal(captured[0].init.credentials, "include");
    const headers = captured[0].init.headers as Record<string, string>;
    assert.equal(headers["Content-Type"], undefined);
  });

  it("logs in, keeps tokens strictly in memory, refreshes with CSRF header, and clears on logout", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, headers });

      if (url.endsWith("/auth/login")) {
        return jsonResponse({
          access_token: "access-1",
          token_type: "bearer",
          expires_in: 900,
          csrf_token: "csrf-1",
          user: sampleUser,
        });
      }
      if (url.endsWith("/auth/refresh")) {
        assert.equal(headers[CSRF_HEADER_NAME], "csrf-1");
        return jsonResponse({
          access_token: "access-2",
          token_type: "bearer",
          expires_in: 900,
          csrf_token: "csrf-2",
          user: sampleUser,
        });
      }
      if (url.endsWith("/auth/me")) {
        assert.equal(headers.Authorization, "Bearer access-2");
        return jsonResponse(sampleUser);
      }
      if (url.endsWith("/auth/logout")) {
        assert.equal(headers[CSRF_HEADER_NAME], "csrf-2");
        return jsonResponse({ detail: "Successfully logged out." });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const baseUrl = "http://localhost:8001/api/v1";
    const loginRes = await loginUser({ email: "alice@example.com", password: "StrongPassword123!" }, { baseUrl });
    assert.equal(loginRes.user.role, "user");
    assert.equal(getAccessToken(), "access-1");
    assert.equal(getCsrfToken(), "csrf-1");

    const refreshed = await refreshAuthSession({ baseUrl });
    assert.equal(refreshed.access_token, "access-2");
    assert.equal(getAccessToken(), "access-2");
    assert.equal(getCsrfToken(), "csrf-2");

    const me = await fetchCurrentUser({ baseUrl });
    assert.equal(me.email, "alice@example.com");

    await logoutUser({ baseUrl });
    assert.equal(getAccessToken(), null);
    assert.equal(getCsrfToken(), null);
  });

  it("surfaces 409/422 registration errors without attempting token refresh", async () => {
    let refreshCount = 0;
    configureV1AuthHooks({
      onRefresh: async () => {
        refreshCount += 1;
        return "should-not-happen";
      },
      onAuthInvalidated: () => {},
    });

    globalThis.fetch = (async () =>
      jsonResponse({ detail: "An account with this email already exists." }, 409)) as typeof fetch;

    await assert.rejects(
      () =>
        registerUser(
          {
            email: "dup@example.com",
            password: "StrongPassword123!",
            full_name: "Dup User",
          },
          { baseUrl: "http://localhost:8001/api/v1" }
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 409 &&
        err.message.includes("already exists")
    );
    assert.equal(refreshCount, 0);
  });

  it("coordinates concurrent 401 responses into a single refresh request and retries once", async () => {
    setAccessToken("expired-token");
    setCsrfToken("csrf-active");

    let refreshCalls = 0;
    let protectedAttempts = 0;

    configureV1AuthHooks({
      onRefresh: async () => {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        setAccessToken("fresh-token");
        return "fresh-token";
      },
      onAuthInvalidated: () => {
        clearAuthTokens();
      },
    });

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      protectedAttempts += 1;
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      if (auth === "Bearer fresh-token") {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ detail: "Invalid or expired access token." }, 401);
    }) as typeof fetch;

    const [a, b, c] = await Promise.all([
      v1Request<{ ok: boolean }>("/users/me/shortlist", {
        auth: true,
        baseUrl: "http://localhost:8001/api/v1",
      }),
      v1Request<{ ok: boolean }>("/users/me/booking-requests", {
        auth: true,
        baseUrl: "http://localhost:8001/api/v1",
      }),
      v1Request<{ ok: boolean }>("/auth/me", {
        auth: true,
        baseUrl: "http://localhost:8001/api/v1",
      }),
    ]);

    assert.equal(a.ok && b.ok && c.ok, true);
    assert.equal(refreshCalls, 1);
    assert.equal(protectedAttempts, 6);
  });

  it("clears tokens and invokes onAuthInvalidated when refresh fails (no infinite retry loop)", async () => {
    setAccessToken("expired-token");
    setCsrfToken("csrf-token");

    let invalidated = false;
    let refreshCalls = 0;

    configureV1AuthHooks({
      onRefresh: async () => {
        refreshCalls += 1;
        return null;
      },
      onAuthInvalidated: () => {
        invalidated = true;
      },
    });

    globalThis.fetch = (async () =>
      jsonResponse({ detail: "Invalid or expired access token." }, 401)) as typeof fetch;

    await assert.rejects(
      () =>
        v1Request("/users/me/shortlist", {
          auth: true,
          baseUrl: "http://localhost:8001/api/v1",
        }),
      (err: unknown) => err instanceof ApiError && err.status === 401
    );

    assert.equal(refreshCalls, 1);
    assert.equal(invalidated, true);
    assert.equal(getAccessToken(), null);
    assert.equal(getCsrfToken(), null);
  });

  it("clears local tokens on logout even if the server rejects the request", async () => {
    setAccessToken("live-token");
    setCsrfToken("csrf-token");

    globalThis.fetch = (async () =>
      jsonResponse({ detail: "Missing CSRF token." }, 403)) as typeof fetch;

    await assert.rejects(
      () => logoutUser({ baseUrl: "http://localhost:8001/api/v1" }),
      (err: unknown) => err instanceof ApiError && err.status === 403
    );
    assert.equal(getAccessToken(), null);
    assert.equal(getCsrfToken(), null);
  });
});

