import { getAppConfig } from "../config/env";
import { ApiError } from "./client";
import {
  CSRF_HEADER_NAME,
  clearAuthTokens,
  getAccessToken,
  getCsrfToken,
  setAccessToken,
  setCsrfToken,
} from "./tokenStore";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface V1RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  formData?: FormData;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  baseUrl?: string;
  /** Attach `Authorization: Bearer <access_token>` from memory. */
  auth?: boolean;
  /** Attach `X-CSRF-Token` header for cookie-authenticated endpoints. */
  csrf?: boolean;
  /** Override explicit access token (used during session bootstrap). */
  accessTokenOverride?: string;
  /** Disable automatic single-shot token refresh on 401. */
  skipAuthRefresh?: boolean;
  /** Internal guard preventing infinite refresh/retry loops. */
  _retried?: boolean;
}

type RefreshHandler = () => Promise<string | null>;
type AuthInvalidatedHandler = () => void;

let inFlightRefresh: Promise<string | null> | null = null;
let refreshHandler: RefreshHandler | null = null;
let authInvalidatedHandler: AuthInvalidatedHandler | null = null;

export function configureV1AuthHooks(hooks: {
  onRefresh: RefreshHandler | null;
  onAuthInvalidated: AuthInvalidatedHandler | null;
}): void {
  refreshHandler = hooks.onRefresh;
  authInvalidatedHandler = hooks.onAuthInvalidated;
}

/**
 * Reset internal client coordination state (used by tests).
 */
export function resetV1AuthCoordinator(): void {
  inFlightRefresh = null;
  refreshHandler = null;
  authInvalidatedHandler = null;
  clearAuthTokens();
}

export function buildV1Url(path: string, baseUrlOverride?: string): string {
  const base = (baseUrlOverride ?? getAppConfig().apiV1BaseUrl)
    .trim()
    .replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${base}${cleanPath}`;
}

export function formatApiErrorDetail(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as Record<string, unknown>;
  if (typeof record.detail === "string" && record.detail.trim()) {
    return record.detail.trim();
  }
  if (Array.isArray(record.detail) && record.detail.length > 0) {
    const first = record.detail[0] as Record<string, unknown> | undefined;
    if (first && typeof first.msg === "string" && first.msg.trim()) {
      return first.msg.trim();
    }
  }
  if (typeof record.error === "string" && record.error.trim()) {
    return record.error.trim();
  }
  return undefined;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/**
 * Execute at most ONE concurrent refresh call. Additional callers wait on the
 * same in-flight promise so rotating refresh tokens are never raced by the client.
 */
export function coordinateTokenRefresh(
  executor?: RefreshHandler
): Promise<string | null> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }
  const run = executor ?? refreshHandler;
  if (!run) {
    return Promise.resolve(null);
  }

  inFlightRefresh = run()
    .catch(() => null)
    .finally(() => {
      inFlightRefresh = null;
    });

  return inFlightRefresh;
}

function isAuthEndpoint(path: string): boolean {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return (
    clean.startsWith("/auth/login") ||
    clean.startsWith("/auth/register") ||
    clean.startsWith("/auth/refresh") ||
    clean.startsWith("/auth/logout")
  );
}

function defaultStatusMessage(status: number): string {
  switch (status) {
    case 400:
      return "The request could not be completed.";
    case 401:
      return "Authentication required. Please sign in again.";
    case 403:
      return "You do not have permission to perform this action.";
    case 404:
      return "The requested resource could not be found.";
    case 409:
      return "This action conflicts with the current state.";
    case 413:
      return "The uploaded payload is too large.";
    case 415:
      return "Unsupported file format.";
    case 422:
      return "Please check the submitted fields and try again.";
    case 429:
      return "Too many requests. Please wait a moment and try again.";
    case 503:
      return "The service is temporarily unavailable.";
    default:
      return `Request failed with status ${status}.`;
  }
}

/**
 * Centralized HTTP client for PGConnect 3.0 `/api/v1` endpoints.
 * - Always sends `credentials: "include"` so HttpOnly refresh cookies flow correctly.
 * - Supports both JSON and multipart `FormData` uploads.
 * - Attaches in-memory Bearer access token & CSRF header when requested.
 * - Coordinates single-flight refresh on HTTP 401 with at most one retry.
 */
export async function v1Request<T>(
  path: string,
  options: V1RequestOptions = {}
): Promise<T> {
  const method: HttpMethod = options.method ?? "GET";
  const url = buildV1Url(path, options.baseUrl);
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  };

  let payload: BodyInit | undefined;
  if (options.formData !== undefined) {
    // Let the browser set multipart Content-Type with the exact boundary.
    payload = options.formData;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(options.body);
  }

  if (options.auth) {
    const token = options.accessTokenOverride ?? getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  if (options.csrf) {
    const csrf = getCsrfToken();
    if (csrf) {
      headers[CSRF_HEADER_NAME] = csrf;
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: payload,
      credentials: "include",
      signal: options.signal,
    });
  } catch (err) {
    if (isAbortError(err)) {
      throw new ApiError("aborted", "Request was cancelled.", { cause: err });
    }
    throw new ApiError(
      "network",
      "Unable to reach the PGConnect API. Check your connection and server status.",
      { cause: err }
    );
  }

  // Attempt one coordinated refresh only for authenticated non-auth endpoints.
  const canRefresh =
    response.status === 401 &&
    Boolean(options.auth) &&
    !options.skipAuthRefresh &&
    !options._retried &&
    !isAuthEndpoint(path) &&
    refreshHandler !== null;

  if (canRefresh) {
    const newToken = await coordinateTokenRefresh();
    if (newToken) {
      return v1Request<T>(path, {
        ...options,
        accessTokenOverride: newToken,
        _retried: true,
      });
    }
    clearAuthTokens();
    authInvalidatedHandler?.();
  }

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.toLowerCase().includes("application/json");

  if (!response.ok) {
    let detail: string | undefined;
    if (isJson) {
      const errorBody: unknown = await response.json().catch(() => undefined);
      detail = formatApiErrorDetail(errorBody);
    }
    throw new ApiError("http", detail ?? defaultStatusMessage(response.status), {
      status: response.status,
      detail,
    });
  }

  if (response.status === 204) {
    return undefined as T;
  }

  if (!isJson) {
    throw new ApiError(
      "parse",
      "Expected a JSON response from the API, but received a different content type.",
      { status: response.status }
    );
  }

  try {
    return (await response.json()) as T;
  } catch (err) {
    if (isAbortError(err)) {
      throw new ApiError("aborted", "Request was cancelled.", { cause: err });
    }
    throw new ApiError(
      "parse",
      "Failed to parse JSON response from the API.",
      { status: response.status, cause: err }
    );
  }
}

export function applyAuthTokens(tokens: {
  access_token: string;
  csrf_token: string;
}): void {
  setAccessToken(tokens.access_token);
  setCsrfToken(tokens.csrf_token);
}

