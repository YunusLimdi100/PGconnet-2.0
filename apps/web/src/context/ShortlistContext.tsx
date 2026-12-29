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
import { ApiError } from "../api/client";
import { InvalidV1ListingIdError } from "../api/listingsV1Api";
import {
  addListingToShortlist,
  fetchMyShortlist,
  removeListingFromShortlist,
} from "../api/shortlistApi";
import { getListingByIdAsync } from "../data/listingRepository";
import { normalizeV1Listing, type PgListing } from "../data/listings";
import { useAuth } from "./AuthContext";
import { getReadableErrorMessage, useListings } from "./ListingsContext";

export interface FailedShortlistItem {
  id: string;
  message: string;
}

interface ShortlistContextValue {
  shortlistIds: string[];
  shortlistedItems: PgListing[];
  missingShortlistIds: string[];
  failedShortlistItems: FailedShortlistItem[];
  shortlistCount: number;
  shortlistLoading: boolean;
  shortlistError: string | null;
  clearShortlistError: () => void;
  isShortlisted: (id: string) => boolean;
  toggleShortlist: (id: string) => void;
  removeFromShortlist: (id: string) => void;
  retryShortlistItem: (id: string) => void;
  refreshShortlist: () => Promise<void>;
  shortlistOpen: boolean;
  openShortlist: () => void;
  closeShortlist: () => void;
}

const ShortlistContext = createContext<ShortlistContextValue | null>(null);

export const SHORTLIST_STORAGE_KEY = "pgconnect_shortlist_v1";

export function parseStoredShortlistIds(raw: string | null): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function readShortlistFromStorage(
  storage?: Pick<Storage, "getItem"> | null
): string[] {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!target) return [];
    return parseStoredShortlistIds(target.getItem(SHORTLIST_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeShortlistToStorage(
  ids: string[],
  storage?: Pick<Storage, "setItem"> | null
): void {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!target) return;
    target.setItem(SHORTLIST_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage unavailability, privacy restrictions, or quota errors.
  }
}

async function fetchAllServerShortlist(signal?: AbortSignal): Promise<PgListing[]> {
  const collected: PgListing[] = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages && page <= 10) {
    const resp = await fetchMyShortlist({ page, limit: 50 }, { signal });
    for (const entry of resp.items) {
      collected.push(normalizeV1Listing(entry.listing));
    }
    totalPages = resp.total_pages || 0;
    if (totalPages === 0 || page >= totalPages) break;
    page += 1;
  }

  return collected;
}

/**
 * Shared shortlist provider:
 * - Authenticated users (`user` / active session): backend `/api/v1/users/me/shortlist`
 *   is the single source of truth (never `localStorage`). State is wiped immediately
 *   on logout or account switch so data never leaks between accounts.
 * - Guests (unauthenticated): keeps ID-only guest shortlist in `localStorage`.
 */
export function ShortlistProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { catalogVersion, getCachedListing, registerListing, status } =
    useListings();

  const authUserId =
    isAuthenticated && user && user.status === "active" ? user.id : null;

  // Guest state (only used when authUserId === null).
  const [guestIds, setGuestIds] = useState<string[]>(() =>
    readShortlistFromStorage()
  );
  const [missingShortlistIds, setMissingShortlistIds] = useState<string[]>([]);
  const [failedErrorsById, setFailedErrorsById] = useState<
    Record<string, string>
  >({});

  // Server-backed authenticated state (strictly scoped to authUserId).
  const [serverItems, setServerItems] = useState<PgListing[]>([]);
  const [shortlistLoading, setShortlistLoading] = useState(false);
  const [shortlistError, setShortlistError] = useState<string | null>(null);

  const [shortlistOpen, setShortlistOpen] = useState(false);

  const mountedRef = useRef(true);
  const attemptedIdsRef = useRef<Set<string>>(new Set());
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const prevCatalogVersionRef = useRef(0);
  const prevAuthUserIdRef = useRef<string | null>(null);

  const clearIdTracking = useCallback((id: string) => {
    const existingController = controllersRef.current.get(id);
    if (existingController) {
      existingController.abort();
      controllersRef.current.delete(id);
    }
    attemptedIdsRef.current.delete(id);
  }, []);

  // Persist guest shortlist ONLY when unauthenticated.
  useEffect(() => {
    if (authUserId !== null) return;
    writeShortlistToStorage(guestIds);
  }, [guestIds, authUserId]);

  // Load authenticated user's shortlist from the backend; clear cleanly on logout/switch.
  const refreshShortlist = useCallback(async () => {
    if (!authUserId) {
      setServerItems([]);
      setShortlistError(null);
      setShortlistLoading(false);
      return;
    }

    setShortlistLoading(true);
    setShortlistError(null);
    try {
      const items = await fetchAllServerShortlist();
      if (!mountedRef.current) return;
      setServerItems(items);
      for (const item of items) {
        registerListing(item);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError && err.kind === "aborted") return;
      setShortlistError(getReadableErrorMessage(err));
    } finally {
      if (mountedRef.current) {
        setShortlistLoading(false);
      }
    }
  }, [authUserId, registerListing]);

  useEffect(() => {
    if (authLoading) return;

    if (prevAuthUserIdRef.current !== authUserId) {
      // Wipe previous user's shortlist immediately on account switch or logout.
      setServerItems([]);
      setShortlistError(null);
      prevAuthUserIdRef.current = authUserId;
    }

    if (!authUserId) {
      setShortlistLoading(false);
      return;
    }

    const controller = new AbortController();
    setShortlistLoading(true);
    setShortlistError(null);

    fetchAllServerShortlist(controller.signal)
      .then((items) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setServerItems(items);
        for (const item of items) {
          registerListing(item);
        }
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        setServerItems([]);
        setShortlistError(getReadableErrorMessage(err));
      })
      .finally(() => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setShortlistLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [authUserId, authLoading, registerListing]);

  // Cleanup controllers on unmount.
  useEffect(() => {
    mountedRef.current = true;
    const controllers = controllersRef.current;
    return () => {
      mountedRef.current = false;
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  // Guest ID resolution (untouched when signed out).
  const resolveGuestId = useCallback(
    (id: string) => {
      if (controllersRef.current.has(id) || attemptedIdsRef.current.has(id)) {
        return;
      }
      const controller = new AbortController();
      controllersRef.current.set(id, controller);
      attemptedIdsRef.current.add(id);

      getListingByIdAsync(id, { signal: controller.signal })
        .then((record) => {
          if (!mountedRef.current || controller.signal.aborted) return;
          if (record) {
            registerListing(record);
            setMissingShortlistIds((prev) => prev.filter((item) => item !== id));
            setFailedErrorsById((prev) => {
              if (!(id in prev)) return prev;
              const next = { ...prev };
              delete next[id];
              return next;
            });
          } else {
            setMissingShortlistIds((prev) =>
              prev.includes(id) ? prev : [...prev, id]
            );
          }
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || controller.signal.aborted) return;
          if (err instanceof ApiError && err.kind === "aborted") return;
          if (err instanceof InvalidV1ListingIdError) {
            setMissingShortlistIds((prev) =>
              prev.includes(id) ? prev : [...prev, id]
            );
            return;
          }
          setFailedErrorsById((prev) => ({
            ...prev,
            [id]: getReadableErrorMessage(err),
          }));
        })
        .finally(() => {
          if (controllersRef.current.get(id) === controller) {
            controllersRef.current.delete(id);
          }
        });
    },
    [registerListing]
  );

  useEffect(() => {
    if (catalogVersion <= prevCatalogVersionRef.current) return;
    prevCatalogVersionRef.current = catalogVersion;
    if (authUserId !== null) return;

    for (const id of guestIds) {
      if (getCachedListing(id)) {
        clearIdTracking(id);
        setMissingShortlistIds((prev) => prev.filter((item) => item !== id));
        setFailedErrorsById((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    }
  }, [catalogVersion, authUserId, guestIds, getCachedListing, clearIdTracking]);

  useEffect(() => {
    if (authUserId !== null || status === "loading" || guestIds.length === 0) {
      return;
    }
    for (const id of guestIds) {
      if (!getCachedListing(id)) {
        resolveGuestId(id);
      }
    }
  }, [authUserId, guestIds, status, getCachedListing, resolveGuestId]);

  const shortlistIds = useMemo(
    () => (authUserId !== null ? serverItems.map((i) => i.id) : guestIds),
    [authUserId, serverItems, guestIds]
  );

  const toggleShortlist = useCallback(
    (id: string) => {
      setShortlistError(null);

      if (authUserId !== null) {
        const exists = serverItems.some((item) => item.id === id);
        if (exists) {
          removeListingFromShortlist(id)
            .then(() => {
              if (!mountedRef.current) return;
              setServerItems((prev) => prev.filter((item) => item.id !== id));
            })
            .catch((err: unknown) => {
              if (!mountedRef.current) return;
              if (err instanceof ApiError && err.status === 404) {
                setServerItems((prev) => prev.filter((item) => item.id !== id));
                return;
              }
              setShortlistError(getReadableErrorMessage(err));
            });
        } else {
          addListingToShortlist(id)
            .then((entry) => {
              if (!mountedRef.current) return;
              const normalized = normalizeV1Listing(entry.listing);
              registerListing(normalized);
              setServerItems((prev) =>
                prev.some((i) => i.id === normalized.id)
                  ? prev
                  : [normalized, ...prev]
              );
            })
            .catch((err: unknown) => {
              if (!mountedRef.current) return;
              if (err instanceof ApiError && err.status === 409) {
                // Already shortlisted on server; resync state cleanly.
                void refreshShortlist();
                return;
              }
              setShortlistError(getReadableErrorMessage(err));
            });
        }
        return;
      }

      if (guestIds.includes(id)) {
        clearIdTracking(id);
      }
      setGuestIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
      setMissingShortlistIds((prev) => prev.filter((item) => item !== id));
      setFailedErrorsById((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [authUserId, serverItems, guestIds, clearIdTracking, registerListing, refreshShortlist]
  );

  const removeFromShortlist = useCallback(
    (id: string) => {
      setShortlistError(null);
      if (authUserId !== null) {
        removeListingFromShortlist(id)
          .then(() => {
            if (!mountedRef.current) return;
            setServerItems((prev) => prev.filter((item) => item.id !== id));
          })
          .catch((err: unknown) => {
            if (!mountedRef.current) return;
            if (err instanceof ApiError && err.status === 404) {
              setServerItems((prev) => prev.filter((item) => item.id !== id));
              return;
            }
            setShortlistError(getReadableErrorMessage(err));
          });
        return;
      }

      clearIdTracking(id);
      setGuestIds((prev) => prev.filter((item) => item !== id));
      setMissingShortlistIds((prev) => prev.filter((item) => item !== id));
      setFailedErrorsById((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [authUserId, clearIdTracking]
  );

  const retryShortlistItem = useCallback(
    (id: string) => {
      if (authUserId !== null) {
        void refreshShortlist();
        return;
      }
      if (!guestIds.includes(id) || getCachedListing(id)) return;
      clearIdTracking(id);
      setMissingShortlistIds((prev) => prev.filter((item) => item !== id));
      setFailedErrorsById((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      resolveGuestId(id);
    },
    [authUserId, refreshShortlist, guestIds, getCachedListing, clearIdTracking, resolveGuestId]
  );

  const isShortlisted = useCallback(
    (id: string) => shortlistIds.includes(id),
    [shortlistIds]
  );

  const shortlistedItems = useMemo(() => {
    if (authUserId !== null) return serverItems;
    const resolved: PgListing[] = [];
    for (const id of guestIds) {
      const found = getCachedListing(id);
      if (found) resolved.push(found);
    }
    return resolved;
  }, [authUserId, serverItems, guestIds, getCachedListing]);

  const failedShortlistItems = useMemo<FailedShortlistItem[]>(() => {
    if (authUserId !== null) return [];
    const items: FailedShortlistItem[] = [];
    for (const id of guestIds) {
      if (getCachedListing(id)) continue;
      const message = failedErrorsById[id];
      if (message) items.push({ id, message });
    }
    return items;
  }, [authUserId, guestIds, getCachedListing, failedErrorsById]);

  const visibleMissingIds = useMemo(
    () =>
      authUserId !== null
        ? []
        : missingShortlistIds.filter(
            (id) => guestIds.includes(id) && !getCachedListing(id)
          ),
    [authUserId, missingShortlistIds, guestIds, getCachedListing]
  );

  const openShortlist = useCallback(() => setShortlistOpen(true), []);
  const closeShortlist = useCallback(() => setShortlistOpen(false), []);
  const clearShortlistError = useCallback(() => setShortlistError(null), []);

  const value = useMemo<ShortlistContextValue>(
    () => ({
      shortlistIds,
      shortlistedItems,
      missingShortlistIds: visibleMissingIds,
      failedShortlistItems,
      shortlistCount: shortlistIds.length,
      shortlistLoading,
      shortlistError,
      clearShortlistError,
      isShortlisted,
      toggleShortlist,
      removeFromShortlist,
      retryShortlistItem,
      refreshShortlist,
      shortlistOpen,
      openShortlist,
      closeShortlist,
    }),
    [
      shortlistIds,
      shortlistedItems,
      visibleMissingIds,
      failedShortlistItems,
      shortlistLoading,
      shortlistError,
      clearShortlistError,
      isShortlisted,
      toggleShortlist,
      removeFromShortlist,
      retryShortlistItem,
      refreshShortlist,
      shortlistOpen,
      openShortlist,
      closeShortlist,
    ]
  );

  return (
    <ShortlistContext.Provider value={value}>
      {children}
    </ShortlistContext.Provider>
  );
}

export function useShortlist(): ShortlistContextValue {
  const ctx = useContext(ShortlistContext);
  if (!ctx) {
    throw new Error("useShortlist must be used inside ShortlistProvider.");
  }
  return ctx;
}
