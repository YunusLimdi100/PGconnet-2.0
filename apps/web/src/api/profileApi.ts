import type { UserPublic } from "./authApi";
import { v1Request } from "./v1Client";

const PHONE_ALLOWED_RE = /^[+]?[0-9][0-9\s\-()]{5,18}[0-9]$/;

export interface ProfileUpdatePayload {
  full_name: string;
  /** Omit to preserve existing phone; pass `null` or blank string to clear. */
  phone?: string | null;
}

/**
 * Mirrors backend `normalize_phone()` validation in `backend/app/schemas/user.py`.
 * Returns an error message when invalid, or `null` when valid.
 */
export function validatePhoneNumber(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned) {
    return "Phone number must not be blank.";
  }
  if (cleaned.length > 20) {
    return "Phone number must not exceed 20 characters.";
  }
  if (!PHONE_ALLOWED_RE.test(cleaned)) {
    return "Phone number may contain digits, spaces, hyphens, parentheses, and an optional leading '+'.";
  }
  const digitCount = (cleaned.match(/\d/g) ?? []).length;
  if (digitCount < 7 || digitCount > 15) {
    return "Phone number must contain between 7 and 15 digits.";
  }
  return null;
}

export async function updateMyProfile(
  payload: ProfileUpdatePayload,
  options: { baseUrl?: string; signal?: AbortSignal } = {}
): Promise<UserPublic> {
  const body: { full_name: string; phone?: string | null } = {
    full_name: payload.full_name.trim(),
  };

  if ("phone" in payload && payload.phone !== undefined) {
    if (payload.phone === null) {
      body.phone = null;
    } else {
      const trimmed = payload.phone.trim();
      body.phone = trimmed ? trimmed : null;
    }
  }

  return v1Request<UserPublic>("/users/me", {
    method: "PATCH",
    auth: true,
    body,
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}
