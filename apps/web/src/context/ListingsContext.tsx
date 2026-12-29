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
import { getAppConfig, type DataSource } from "../config/env";
import { getListings } from "../data/listingRepository";
import type { PgListing } from "../data/listings";

export type LoadStatus = "loading" | "success" | "error";

export interface ListingsContextValue {
  listings: PgListing[];
  total: number;
  catalogVersion: number;
  dataSource: DataSource;
  status: LoadStatus;
  errorMessage: string | null;
  retry: () => void;
  /** Registers a listing fetched individually (e.g. from /pg/:id) into the shared cache. */
  registerListing: (listing: PgListing) => void;
  /** Finds a listing in the shared cache by ID (catalogue data takes precedence). */
  getCachedListing: (id: string) => PgListing | undefined;
}

const ListingsContext = createContext<ListingsContextValue | null>(null);

function resolveInitialSource(): { source: DataSource; configError: string | null } {
  try {
    return { source: getAppConfig().dataSource, configError: null };
  } catch (err) {
    return {
      source: "api",
      configError:
        err instanceof Error ? err.message : "Invalid frontend configuration.",
    };
  }
}

export function getReadableErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return "Something went wrong while loading listings. Please try again.";
}

export function ListingsProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(() => resolveInitialSource(), []);

  const [listings, setListings] = useState<PgListing[]>([]);
  const [total, setTotal] = useState(0);
  const [dataSource, setDataSource] = useState<DataSource>(initial.source);
  const [status, setStatus] = useState<LoadStatus>(
    initial.configError ? "error" : "loading"
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initial.configError
  );
  const [reloadTick, setReloadTick] = useState(0);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [extraById, setExtraById] = useState<Record<string, PgListing>>({});

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initial.configError) {
      setStatus("error");
      setErrorMessage(initial.configError);
      return;
    }

    const controller = new AbortController();
    setStatus("loading");
    setErrorMessage(null);

    getListings({ page: 1, limit: 50 }, { signal: controller.signal })
      .then((result) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setListings(result.listings);
        setTotal(result.total);
        setDataSource(result.source);
        // Clear stale detail-page cache entries on every successful catalogue refresh.
        setExtraById({});
        setCatalogVersion((v) => v + 1);
        setStatus("success");
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        // Never substitute fixture records on API failure.
        setListings([]);
        setTotal(0);
        setErrorMessage(getReadableErrorMessage(err));
        setStatus("error");
      });

    return () => {
      controller.abort();
    };
  }, [reloadTick, initial.configError]);

  const retry = useCallback(() => {
    setReloadTick((tick) => tick + 1);
  }, []);

  const listingsById = useMemo(() => {
    const map = new Map<string, PgListing>();
    for (const item of listings) {
      map.set(item.id, item);
    }
    return map;
  }, [listings]);

  const registerListing = useCallback((listing: PgListing) => {
    setExtraById((prev) => {
      const existing = prev[listing.id];
      if (existing === listing) return prev;
      return { ...prev, [listing.id]: listing };
    });
  }, []);

  const getCachedListing = useCallback(
    (id: string): PgListing | undefined => {
      return listingsById.get(id) ?? extraById[id];
    },
    [listingsById, extraById]
  );

  const value = useMemo<ListingsContextValue>(
    () => ({
      listings,
      total,
      catalogVersion,
      dataSource,
      status,
      errorMessage,
      retry,
      registerListing,
      getCachedListing,
    }),
    [
      listings,
      total,
      catalogVersion,
      dataSource,
      status,
      errorMessage,
      retry,
      registerListing,
      getCachedListing,
    ]
  );

  return (
    <ListingsContext.Provider value={value}>
      {children}
    </ListingsContext.Provider>
  );
}

export function useListings(): ListingsContextValue {
  const ctx = useContext(ListingsContext);
  if (!ctx) {
    throw new Error("useListings must be used inside ListingsProvider.");
  }
  return ctx;
}

