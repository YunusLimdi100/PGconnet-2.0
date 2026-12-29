import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { HeroSection } from "../components/HeroSection";
import { HowItWorksSection } from "../components/HowItWorksSection";
import { CityAtlasSection } from "../components/landing/CityAtlasSection";
import { ManifestoBand } from "../components/landing/ManifestoBand";
import { ListingsSection } from "../components/ListingsSection";
import { useListings } from "../context/ListingsContext";
import { useShortlist } from "../context/ShortlistContext";
import type { RoomType } from "../data/listings";
import {
  DEFAULT_QUERY_STATE,
  buildListingSearchParams,
} from "../utils/listingQuery";

export function LandingPage() {
  const navigate = useNavigate();
  const { listings, total, dataSource, status, errorMessage, retry } =
    useListings();
  const { shortlistIds, toggleShortlist } = useShortlist();

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCity, setSelectedCity] = useState<string>("All cities");
  const [selectedRoomType, setSelectedRoomType] = useState<RoomType | "all">(
    "all"
  );
  const [maxBudget, setMaxBudget] = useState<number>(20000);
  const [vegOnly, setVegOnly] = useState(false);

  // Dynamically pick the hero residence from loaded data (no hardcoded ID).
  const heroListing = useMemo(
    () => listings.find((item) => item.featuredInHero) ?? listings[0] ?? null,
    [listings]
  );

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return listings
      .filter((item) => {
        if (selectedCity !== "All cities" && item.city !== selectedCity) {
          return false;
        }
        if (selectedRoomType !== "all" && item.roomType !== selectedRoomType) {
          return false;
        }
        if (
          maxBudget < 20000 &&
          (item.monthlyRent === null || item.monthlyRent > maxBudget)
        ) {
          return false;
        }
        if (vegOnly && !item.vegOnly) {
          return false;
        }
        if (q) {
          const haystack =
            `${item.title} ${item.city} ${item.neighborhood ?? ""} ${item.landmark ?? ""}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .slice(0, 6);
  }, [listings, searchQuery, selectedCity, selectedRoomType, maxBudget, vegOnly]);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    selectedCity !== "All cities" ||
    selectedRoomType !== "all" ||
    maxBudget < 20000 ||
    vegOnly;

  const handleResetFilters = () => {
    setSearchQuery("");
    setSelectedCity("All cities");
    setSelectedRoomType("all");
    setMaxBudget(20000);
    setVegOnly(false);
  };

  const handleSelectQuickCity = (city: string) => {
    const params = buildListingSearchParams({
      ...DEFAULT_QUERY_STATE,
      city,
    });
    navigate(`/browse?${params.toString()}`);
    window.scrollTo({ top: 0 });
  };

  const handleSubmitSearch = () => {
    const params = buildListingSearchParams({
      ...DEFAULT_QUERY_STATE,
      q: searchQuery.trim(),
      city: selectedCity === "All cities" ? "" : selectedCity,
      type: selectedRoomType,
      maxRent: maxBudget < 20000 ? maxBudget : null,
      veg: vegOnly,
    });
    const qs = params.toString();
    navigate(qs ? `/browse?${qs}` : "/browse");
    window.scrollTo({ top: 0 });
  };

  const isLoading = status === "loading";
  const totalCatalogCount = total > 0 ? total : listings.length;

  return (
    <>
      <HeroSection
        heroListing={heroListing}
        totalCatalogCount={totalCatalogCount}
        isLoading={isLoading}
        errorMessage={status === "error" ? errorMessage : null}
        onRetry={retry}
        selectedCity={selectedCity}
        selectedRoomType={selectedRoomType}
        maxBudget={maxBudget}
        searchQuery={searchQuery}
        onCityChange={setSelectedCity}
        onRoomTypeChange={setSelectedRoomType}
        onMaxBudgetChange={setMaxBudget}
        onSearchQueryChange={setSearchQuery}
        onSelectQuickCity={handleSelectQuickCity}
        onSubmitSearch={handleSubmitSearch}
      />

      <ManifestoBand
        listings={listings}
        totalCatalogCount={totalCatalogCount}
        isLoading={isLoading}
      />

      <ListingsSection
        listings={filteredListings}
        totalCatalogCount={listings.length}
        dataSource={dataSource}
        isLoading={isLoading}
        errorMessage={status === "error" ? errorMessage : null}
        onRetry={retry}
        shortlistIds={shortlistIds}
        selectedCity={selectedCity}
        selectedRoomType={selectedRoomType}
        vegOnly={vegOnly}
        hasActiveFilters={hasActiveFilters}
        onCityChange={setSelectedCity}
        onVegOnlyChange={setVegOnly}
        onResetFilters={handleResetFilters}
        onToggleShortlist={toggleShortlist}
      />

      <HowItWorksSection />

      <CityAtlasSection
        listings={listings}
        isLoading={isLoading}
        onSelectQuickCity={handleSelectQuickCity}
      />
    </>
  );
}
