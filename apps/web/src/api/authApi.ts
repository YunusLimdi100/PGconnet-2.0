import { applyAuthTokens, v1Request } from "./v1Client";
import { clearAuthTokens } from "./tokenStore";

export type UserRole = "user" | "contractor" | "admin";
export type UserStatus = "active" | "disabled";

export interface UserPublic {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: UserRole;
  status: UserStatus;
  is_email_verified: boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface TokenResponse {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  csrf_token: string;
  user: UserPublic;
}

export interface RegisterPayload {
  email: string;
  password: string;
  full_name: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface MessageResponse {
  detail: string;
}

export interface AuthRequestOptions {
  baseUrl?: string;
  signal?: AbortSignal;
}

export async function registerUser(
  payload: RegisterPayload,
  options: AuthRequestOptions = {}
): Promise<UserPublic> {
  return v1Request<UserPublic>("/auth/register", {
    method: "POST",
    body: {
      email: payload.email.trim(),
      password: payload.password,
      full_name: payload.full_name.trim(),
    },
    baseUrl: options.baseUrl,
    signal: options.signal,
    skipAuthRefresh: true,
  });
}

export async function registerProvider(
  payload: RegisterPayload,
  options: AuthRequestOptions = {}
): Promise<UserPublic> {
  // Backend strictly forces role="contractor" server-side; never send a role field.
  return v1Request<UserPublic>("/auth/register-provider", {
    method: "POST",
    body: {
      email: payload.email.trim(),
      password: payload.password,
      full_name: payload.full_name.trim(),
    },
    baseUrl: options.baseUrl,
    signal: options.signal,
    skipAuthRefresh: true,
  });
}

export async function loginUser(
  payload: LoginPayload,
  options: AuthRequestOptions = {}
): Promise<TokenResponse> {
  const tokens = await v1Request<TokenResponse>("/auth/login", {
    method: "POST",
    body: {
      email: payload.email.trim(),
      password: payload.password,
    },
    baseUrl: options.baseUrl,
    signal: options.signal,
    skipAuthRefresh: true,
  });
  applyAuthTokens(tokens);
  return tokens;
}

export async function refreshAuthSession(
  options: AuthRequestOptions = {}
): Promise<TokenResponse> {
  const tokens = await v1Request<TokenResponse>("/auth/refresh", {
    method: "POST",
    csrf: true,
    baseUrl: options.baseUrl,
    signal: options.signal,
    skipAuthRefresh: true,
  });
  applyAuthTokens(tokens);
  return tokens;
}

export async function logoutUser(
  options: AuthRequestOptions = {}
): Promise<MessageResponse> {
  try {
    return await v1Request<MessageResponse>("/auth/logout", {
      method: "POST",
      csrf: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
      skipAuthRefresh: true,
    });
  } finally {
    clearAuthTokens();
  }
}

export async function fetchCurrentUser(
  options: AuthRequestOptions & { accessTokenOverride?: string } = {}
): Promise<UserPublic> {
  return v1Request<UserPublic>("/auth/me", {
    method: "GET",
    auth: true,
    accessTokenOverride: options.accessTokenOverride,
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

