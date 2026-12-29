export type ApiErrorKind = "http" | "network" | "aborted" | "parse" | "config";

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly detail?: string;

  constructor(
    kind: ApiErrorKind,
    message: string,
    options?: { status?: number | null; detail?: string; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ApiError";
    this.kind = kind;
    this.status = options?.status ?? null;
    this.detail = options?.detail;
  }
}

export interface ApiRequestOptions {
  baseUrl?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

function buildUrl(path: string, baseUrl?: string): string {
  const cleanBase = (baseUrl ?? "").trim().replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

function extractErrorDetail(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as Record<string, unknown>;
  if (typeof record.detail === "string" && record.detail.trim()) {
    return record.detail.trim();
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
 * Minimal typed HTTP JSON client.
 * - Uses relative paths by default (compatible with Vite dev proxy & same-origin hosting).
 * - Supports AbortSignal cancellation.
 * - Does not store tokens or implement authentication.
 */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const url = buildUrl(path, options.baseUrl);
  let response: Response;

  try {
    response = await fetch(url, {
      method: "GET",
      signal: options.signal,
      headers: {
        Accept: "application/json",
        ...options.headers,
      },
    });
  } catch (err) {
    if (isAbortError(err)) {
      throw new ApiError("aborted", "Request was cancelled.", { cause: err });
    }
    throw new ApiError(
      "network",
      "Unable to reach the PGConnect API. Check that the backend server is running.",
      { cause: err }
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.toLowerCase().includes("application/json");

  if (!response.ok) {
    let detail: string | undefined;
    if (isJson) {
      const errorBody: unknown = await response.json().catch(() => undefined);
      detail = extractErrorDetail(errorBody);
    }
    const fallbackMessage =
      response.status === 404
        ? "The requested listing could not be found."
        : response.status === 422
          ? "The request parameters are invalid."
          : `Request failed with status ${response.status}.`;
    throw new ApiError("http", detail ?? fallbackMessage, {
      status: response.status,
      detail,
    });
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

