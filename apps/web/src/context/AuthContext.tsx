import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  refreshAuthSession,
  registerProvider as registerProviderApi,
  registerUser,
  type LoginPayload,
  type RegisterPayload,
  type UserPublic,
} from "../api/authApi";
import {
  clearAuthTokens,
  getAccessToken,
} from "../api/tokenStore";
import {
  configureV1AuthHooks,
  coordinateTokenRefresh,
} from "../api/v1Client";
import { isConfirmedAuthFailure } from "../utils/providerState";

export interface AuthContextValue {
  user: UserPublic | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (payload: LoginPayload) => Promise<UserPublic>;
  register: (payload: RegisterPayload) => Promise<UserPublic>;
  registerProvider: (payload: RegisterPayload) => Promise<UserPublic>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<UserPublic | null>;
  getCurrentUser: () => Promise<UserPublic | null>;
  /**
   * Apply an authoritative UserPublic object returned by a successful mutation
   * (such as PATCH /api/v1/users/me) without triggering a redundant GET.
   */
  setAuthenticatedUser: (profile: UserPublic) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const mountedRef = useRef<boolean>(true);
  const bootstrappedRef = useRef<boolean>(false);

  const clearAuthState = useCallback(() => {
    clearAuthTokens();
    if (mountedRef.current) {
      setUser(null);
    }
  }, []);

  const executeRefresh = useCallback(async (): Promise<string | null> => {
    try {
      const tokens = await refreshAuthSession();
      if (tokens.user.status !== "active") {
        clearAuthTokens();
        if (mountedRef.current) setUser(null);
        return null;
      }
      if (mountedRef.current) {
        setUser(tokens.user);
      }
      return tokens.access_token;
    } catch {
      clearAuthTokens();
      if (mountedRef.current) {
        setUser(null);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    configureV1AuthHooks({
      onRefresh: executeRefresh,
      onAuthInvalidated: clearAuthState,
    });
    return () => {
      mountedRef.current = false;
      configureV1AuthHooks({ onRefresh: null, onAuthInvalidated: null });
    };
  }, [executeRefresh, clearAuthState]);

  const setAuthenticatedUser = useCallback(
    (profile: UserPublic): void => {
      if (profile.status !== "active") {
        clearAuthState();
        return;
      }
      if (mountedRef.current) {
        setUser(profile);
      }
    },
    [clearAuthState]
  );

  const getCurrentUser = useCallback(async (): Promise<UserPublic | null> => {
    try {
      const profile = await fetchCurrentUser();
      if (profile.status !== "active") {
        clearAuthState();
        return null;
      }
      if (mountedRef.current) {
        setUser(profile);
      }
      return profile;
    } catch (err) {
      if (isConfirmedAuthFailure(err)) {
        clearAuthState();
      }
      return null;
    }
  }, [clearAuthState]);

  const refreshSession = useCallback(async (): Promise<UserPublic | null> => {
    const newToken = await coordinateTokenRefresh(executeRefresh);
    if (!newToken) {
      return null;
    }
    try {
      const profile = await fetchCurrentUser({ accessTokenOverride: newToken });
      if (profile.status !== "active") {
        clearAuthState();
        return null;
      }
      if (mountedRef.current) {
        setUser(profile);
      }
      return profile;
    } catch {
      clearAuthState();
      return null;
    }
  }, [executeRefresh, clearAuthState]);

  // Attempt session restoration once on initial load; never leave app stuck loading.
  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    let cancelled = false;
    (async () => {
      try {
        await refreshSession();
      } catch {
        clearAuthState();
      } finally {
        if (!cancelled && mountedRef.current) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshSession, clearAuthState]);

  const login = useCallback(async (payload: LoginPayload): Promise<UserPublic> => {
    const tokens = await loginUser(payload);
    if (tokens.user.status !== "active") {
      clearAuthState();
      throw new Error("Account is disabled.");
    }
    if (mountedRef.current) {
      setUser(tokens.user);
      setIsLoading(false);
    }
    return tokens.user;
  }, [clearAuthState]);

  const register = useCallback(
    async (payload: RegisterPayload): Promise<UserPublic> => {
      return registerUser(payload);
    },
    []
  );

  const registerProvider = useCallback(
    async (payload: RegisterPayload): Promise<UserPublic> => {
      return registerProviderApi(payload);
    },
    []
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await logoutUser();
    } catch {
      // Clear local auth state even if network or CSRF check rejects logout.
    } finally {
      clearAuthState();
    }
  }, [clearAuthState]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: Boolean(user && user.status === "active" && getAccessToken()),
      isLoading,
      login,
      register,
      registerProvider,
      logout,
      refreshSession,
      getCurrentUser,
      setAuthenticatedUser,
    }),
    [
      user,
      isLoading,
      login,
      register,
      refreshSession,
      getCurrentUser,
      setAuthenticatedUser,
      registerProvider,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return ctx;
}

