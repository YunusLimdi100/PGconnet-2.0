export type DataSource = "api" | "fixtures";

export interface AppConfig {
  dataSource: DataSource;
  apiBaseUrl: string;
  apiV1BaseUrl: string;
  mediaBaseUrl: string;
}

export interface RawEnvValues {
  VITE_DATA_SOURCE?: string;
  VITE_API_BASE_URL?: string;
  VITE_MEDIA_BASE_URL?: string;
}

function stripTrailingSlashes(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

/**
 * Resolve the `/api/v1` base URL for PGConnect 3.0 endpoints without breaking
 * legacy `/api/listings` calls when VITE_API_BASE_URL is empty or origin-only.
 */
export function resolveApiV1BaseUrl(rawApiBaseUrl: string | undefined): string {
  const cleaned = stripTrailingSlashes(rawApiBaseUrl ?? "");
  if (!cleaned) return "/api/v1";
  if (cleaned.endsWith("/api/v1")) return cleaned;
  return `${cleaned}/api/v1`;
}

export function resolveLegacyApiBaseUrl(rawApiBaseUrl: string | undefined): string {
  const cleaned = stripTrailingSlashes(rawApiBaseUrl ?? "");
  if (!cleaned) return "";
  return cleaned.endsWith("/api/v1")
    ? cleaned.slice(0, -"/api/v1".length)
    : cleaned;
}

export function resolveDataSource(raw: string | undefined): DataSource {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (normalized === "" || normalized === "api") return "api";
  if (normalized === "fixtures") return "fixtures";

  throw new Error(
    `Invalid VITE_DATA_SOURCE value "${raw}". Expected "api" or "fixtures".`
  );
}

export function getAppConfig(env?: RawEnvValues): AppConfig {
  const source: RawEnvValues = env ?? {
    VITE_DATA_SOURCE: import.meta.env.VITE_DATA_SOURCE as string | undefined,
    VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL as string | undefined,
    VITE_MEDIA_BASE_URL: import.meta.env.VITE_MEDIA_BASE_URL as
      | string
      | undefined,
  };

  return {
    dataSource: resolveDataSource(source.VITE_DATA_SOURCE),
    apiBaseUrl: resolveLegacyApiBaseUrl(source.VITE_API_BASE_URL),
    apiV1BaseUrl: resolveApiV1BaseUrl(source.VITE_API_BASE_URL),
    mediaBaseUrl: stripTrailingSlashes(source.VITE_MEDIA_BASE_URL ?? ""),
  };
}

