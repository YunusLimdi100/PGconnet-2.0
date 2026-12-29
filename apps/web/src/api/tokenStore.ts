/**
 * Strictly in-memory store for short-lived access tokens and CSRF tokens.
 *
 * Security invariant:
 * - Access tokens and CSRF tokens are NEVER persisted in localStorage or sessionStorage.
 * - HttpOnly refresh-token cookies are managed exclusively by the browser and
 *   are never read from JavaScript.
 */

export const CSRF_COOKIE_NAME = "pgconnect_csrf_token";
export const CSRF_HEADER_NAME = "X-CSRF-Token";

let accessToken: string | null = null;
let csrfToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token && token.trim() ? token : null;
}

export function getCsrfToken(): string | null {
  if (csrfToken) return csrfToken;
  return readCookieIfAccessible(CSRF_COOKIE_NAME);
}

export function setCsrfToken(token: string | null): void {
  csrfToken = token && token.trim() ? token : null;
}

export function clearAuthTokens(): void {
  accessToken = null;
  csrfToken = null;
}

function readCookieIfAccessible(name: string): string | null {
  if (typeof document === "undefined" || !document.cookie) {
    return null;
  }
  const encodedName = `${encodeURIComponent(name)}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(encodedName)) {
      const rawValue = trimmed.slice(encodedName.length);
      try {
        const decoded = decodeURIComponent(rawValue).trim();
        return decoded || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

