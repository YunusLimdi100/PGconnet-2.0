import { lazy, Suspense, useEffect } from "react";
import { MotionConfig } from "motion/react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { FixtureModeBanner } from "./components/DataStates";
import { Footer } from "./components/Footer";
import { PageTransition } from "./components/motion/PageTransition";
import { RouteFallback } from "./components/motion/RouteFallback";
import { Navbar } from "./components/Navbar";
import { ShortlistDrawer } from "./components/Sheets";
import { AuthProvider } from "./context/AuthContext";
import { ListingsProvider, useListings } from "./context/ListingsContext";
import { ShortlistProvider, useShortlist } from "./context/ShortlistContext";
import {
  DEFAULT_QUERY_STATE,
  buildListingSearchParams,
} from "./utils/listingQuery";

const LandingPage = lazy(() =>
  import("./pages/LandingPage").then((m) => ({ default: m.LandingPage }))
);
const BrowsePage = lazy(() =>
  import("./pages/BrowsePage").then((m) => ({ default: m.BrowsePage }))
);
const PgDetailPage = lazy(() =>
  import("./pages/PgDetailPage").then((m) => ({ default: m.PgDetailPage }))
);
const LoginPage = lazy(() =>
  import("./pages/LoginPage").then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import("./pages/RegisterPage").then((m) => ({ default: m.RegisterPage }))
);
const PortalPlaceholderPage = lazy(() =>
  import("./pages/PortalPlaceholderPage").then((m) => ({
    default: m.PortalPlaceholderPage,
  }))
);
const UserDashboardPage = lazy(() =>
  import("./pages/user/UserDashboardPage").then((m) => ({
    default: m.UserDashboardPage,
  }))
);
const UserInquiriesPage = lazy(() =>
  import("./pages/user/UserInquiriesPage").then((m) => ({
    default: m.UserInquiriesPage,
  }))
);
const UserInquiryDetailPage = lazy(() =>
  import("./pages/user/UserInquiryDetailPage").then((m) => ({
    default: m.UserInquiryDetailPage,
  }))
);
const UserShortlistPage = lazy(() =>
  import("./pages/user/UserShortlistPage").then((m) => ({
    default: m.UserShortlistPage,
  }))
);
const UserProfilePage = lazy(() =>
  import("./pages/user/UserProfilePage").then((m) => ({
    default: m.UserProfilePage,
  }))
);
const ProviderOverviewPage = lazy(() =>
  import("./pages/provider/ProviderOverviewPage").then((m) => ({
    default: m.ProviderOverviewPage,
  }))
);
const ProviderListingsPage = lazy(() =>
  import("./pages/provider/ProviderListingsPage").then((m) => ({
    default: m.ProviderListingsPage,
  }))
);
const ProviderListingFormPage = lazy(() =>
  import("./pages/provider/ProviderListingFormPage").then((m) => ({
    default: m.ProviderListingFormPage,
  }))
);
const ProviderInquiriesPage = lazy(() =>
  import("./pages/provider/ProviderInquiriesPage").then((m) => ({
    default: m.ProviderInquiriesPage,
  }))
);
const ProviderInquiryDetailPage = lazy(() =>
  import("./pages/provider/ProviderInquiryDetailPage").then((m) => ({
    default: m.ProviderInquiryDetailPage,
  }))
);
const ProviderProfilePage = lazy(() =>
  import("./pages/provider/ProviderProfilePage").then((m) => ({
    default: m.ProviderProfilePage,
  }))
);

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { dataSource } = useListings();
  const {
    shortlistedItems,
    missingShortlistIds,
    failedShortlistItems,
    shortlistCount,
    removeFromShortlist,
    retryShortlistItem,
    shortlistOpen,
    openShortlist,
    closeShortlist,
  } = useShortlist();

  // Scroll cleanly to hash targets when present; route changes scroll after exit.
  useEffect(() => {
    if (location.hash) {
      const targetId = location.hash.slice(1);
      const timer = window.setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth" });
      }, 220);
      return () => window.clearTimeout(timer);
    }
  }, [location.pathname, location.hash]);

  const handleExitComplete = () => {
    if (!window.location.hash) {
      window.scrollTo({ top: 0 });
    }
  };

  const handleSelectQuickCity = (city: string) => {
    const params = buildListingSearchParams({
      ...DEFAULT_QUERY_STATE,
      city,
    });
    navigate(`/browse?${params.toString()}`);
    window.scrollTo({ top: 0 });
  };

  const isDialogOpen = shortlistOpen;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <div
        className="flex flex-1 flex-col"
        inert={isDialogOpen}
        aria-hidden={isDialogOpen || undefined}
      >
        {dataSource === "fixtures" && <FixtureModeBanner />}
        <Navbar shortlistCount={shortlistCount} onOpenShortlist={openShortlist} />
        <main className="flex-1">
          <PageTransition
            routeKey={location.pathname}
            onExitComplete={handleExitComplete}
          >
            <Suspense fallback={<RouteFallback />}>
              <Routes location={location}>
                <Route path="/" element={<LandingPage />} />
                <Route path="/browse" element={<BrowsePage />} />
                <Route path="/pg/:id" element={<PgDetailPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route
                  path="/account"
                  element={
                    <ProtectedRoute allowedRoles={["user"]}>
                      <UserDashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/account/inquiries"
                  element={
                    <ProtectedRoute allowedRoles={["user"]}>
                      <UserInquiriesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/account/inquiries/:inquiryId"
                  element={
                    <ProtectedRoute allowedRoles={["user"]}>
                      <UserInquiryDetailPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/account/bookings"
                  element={<Navigate to="/account/inquiries" replace />}
                />
                <Route
                  path="/account/shortlist"
                  element={
                    <ProtectedRoute allowedRoles={["user"]}>
                      <UserShortlistPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/account/profile"
                  element={
                    <ProtectedRoute allowedRoles={["user"]}>
                      <UserProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/provider"
                  element={
                    <ProtectedRoute allowedRoles={["contractor"]}>
                      <ProviderOverviewPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/provider/listings"
                  element={
                    <ProtectedRoute allowedRoles={["contractor"]}>
                      <ProviderListingsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/provider/listings/new"
                  element={
                    <ProtectedRoute allowedRoles={["contractor"]}>
                      <ProviderListingFormPage key="provider-listing-new" />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/provider/listings/:listingId/edit"
                  element={
                    <ProtectedRoute allowedRoles={["contractor"]}>
                      <ProviderListingFormPage key="provider-listing-edit" />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/provider/inquiries"
                  element={
                    <ProtectedRoute allowedRoles={["contractor"]}>
                      <ProviderInquiriesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/provider/inquiries/:inquiryId"
                  element={
                    <ProtectedRoute allowedRoles={["contractor"]}>
                      <ProviderInquiryDetailPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/provider/profile"
                  element={
                    <ProtectedRoute allowedRoles={["contractor"]}>
                      <ProviderProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/contractor"
                  element={<Navigate to="/provider" replace />}
                />
                <Route
                  path="/admin"
                  element={
                    <ProtectedRoute allowedRoles={["admin"]}>
                      <PortalPlaceholderPage
                        label="Administration"
                        title="Administrator access verified"
                        description="Your administrator session is active. Full administrative management screens will be added in a subsequent phase."
                      />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </PageTransition>
        </main>
        <Footer onSelectQuickCity={handleSelectQuickCity} />
      </div>

      <ShortlistDrawer
        isOpen={shortlistOpen}
        items={shortlistedItems}
        totalCount={shortlistCount}
        missingIds={missingShortlistIds}
        failedItems={failedShortlistItems}
        onClose={closeShortlist}
        onRemove={removeFromShortlist}
        onRetryFailed={retryShortlistItem}
      />
    </div>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <ListingsProvider>
          <ShortlistProvider>
            <BrowserRouter>
              <AppShell />
            </BrowserRouter>
          </ShortlistProvider>
        </ListingsProvider>
      </AuthProvider>
    </MotionConfig>
  );
}

export default App;
