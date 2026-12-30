import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  buildProviderListingSearchParams,
  getPreviewListingPath,
  getProviderKpiHref,
  normalizeTelUri,
  parseProviderListingStatusFilter,
  parseRegistrationAccountType,
  resolveExternalPreviewUrl,
  shouldConfirmDeactivation,
} from "../src/utils/providerState.ts";

const readSrc = (relPath: string): string =>
  readFileSync(path.resolve(process.cwd(), "src", relPath), "utf8");

describe("Phase 9.3 — Confirmation safeguards (Inquiry close & Listing deactivation)", () => {
  it("requires explicit inline confirmation before closing an inquiry and supports cancelling without status change", () => {
    const src = readSrc("pages/provider/ProviderInquiryDetailPage.tsx");
    assert.ok(src.includes("confirmCloseOpen"));
    assert.ok(src.includes('role="alertdialog"'));
    assert.ok(src.includes("Yes, close inquiry"));
    assert.ok(src.includes("handleCancelClose"));
    assert.ok(src.includes("setConfirmCloseOpen(true)"));
    assert.ok(src.includes("setConfirmCloseOpen(false)"));
    assert.ok(src.includes('handleTransition("closed")'));
    // Trigger button opens confirm dialog instead of calling transition directly.
    const triggerIdx = src.indexOf("Close Inquiry");
    assert.ok(triggerIdx > 0);
    const triggerSnippet = src.slice(Math.max(0, triggerIdx - 500), triggerIdx);
    assert.ok(triggerSnippet.includes("setConfirmCloseOpen(true)"));
    assert.equal(triggerSnippet.includes('handleTransition("closed")'), false);
  });

  it("requires confirmation strictly when deactivating an existing active listing via edit form", () => {
    assert.equal(shouldConfirmDeactivation(true, "active", "inactive"), true);
    assert.equal(shouldConfirmDeactivation(true, "active", "active"), false);
    assert.equal(shouldConfirmDeactivation(true, "active", "draft"), false);
    assert.equal(shouldConfirmDeactivation(true, "draft", "inactive"), false);
    assert.equal(shouldConfirmDeactivation(true, "inactive", "active"), false);
    assert.equal(shouldConfirmDeactivation(false, "active", "inactive"), false);

    const src = readSrc("pages/provider/ProviderListingFormPage.tsx");
    assert.ok(src.includes("shouldConfirmDeactivation(isEdit, initialStatus, status)"));
    assert.ok(src.includes("Yes, deactivate listing"));
    assert.ok(src.includes("setConfirmDeactivateOpen(false)"));
  });
});

describe("Phase 9.3 — Provider discoverability & registration preselection", () => {
  it("preselects provider registration only for ?type=provider and safely falls back to student", () => {
    assert.equal(parseRegistrationAccountType(new URLSearchParams("type=provider")), "provider");
    assert.equal(parseRegistrationAccountType(new URLSearchParams("type=PROVIDER")), "provider");
    assert.equal(parseRegistrationAccountType(new URLSearchParams("type=student")), "student");
    assert.equal(parseRegistrationAccountType(new URLSearchParams("type=admin")), "student");
    assert.equal(parseRegistrationAccountType(new URLSearchParams("type=contractor")), "student");
    assert.equal(parseRegistrationAccountType(new URLSearchParams("")), "student");

    const footerSrc = readSrc("components/Footer.tsx");
    assert.ok(footerSrc.includes("/register?type=provider"));
    assert.ok(footerSrc.includes("List your PG"));

    const registerSrc = readSrc("pages/RegisterPage.tsx");
    assert.ok(registerSrc.includes("parseRegistrationAccountType(searchParams)"));
  });

  it("implements radiogroup keyboard navigation and roving tabIndex on RegisterPage", () => {
    const src = readSrc("pages/RegisterPage.tsx");
    assert.ok(src.includes('role="radiogroup"'));
    assert.ok(src.includes('event.key === "ArrowRight"'));
    assert.ok(src.includes('event.key === "ArrowLeft"'));
    assert.ok(src.includes('event.key === "Home"'));
    assert.ok(src.includes('event.key === "End"'));
    assert.ok(src.includes('tabIndex={accountType === "student" ? 0 : -1}'));
    assert.ok(src.includes('tabIndex={accountType === "provider" ? 0 : -1}'));
  });
});

describe("Phase 9.3 — KPI navigation, listing status URL params & preview visibility", () => {
  it("maps every KPI card to its exact filtered destination route", () => {
    assert.equal(getProviderKpiHref("active_listings"), "/provider/listings?status=active");
    assert.equal(getProviderKpiHref("draft_listings"), "/provider/listings?status=draft");
    assert.equal(getProviderKpiHref("inactive_listings"), "/provider/listings?status=inactive");
    assert.equal(getProviderKpiHref("new_inquiries"), "/provider/inquiries?status=new");
    assert.equal(getProviderKpiHref("contacted_inquiries"), "/provider/inquiries?status=contacted");

    assert.equal(parseProviderListingStatusFilter(new URLSearchParams("status=draft")), "draft");
    assert.equal(parseProviderListingStatusFilter(new URLSearchParams("status=invalid")), "all");
    assert.equal(buildProviderListingSearchParams("all").toString(), "");
    assert.equal(buildProviderListingSearchParams("inactive").toString(), "status=inactive");

    const overviewSrc = readSrc("pages/provider/ProviderOverviewPage.tsx");
    assert.ok(overviewSrc.includes("const isInteractive = !loading && card.value !== null"));
    assert.ok(overviewSrc.includes("getProviderKpiHref(card.key)"));
  });

  it("shows Preview listing link strictly for existing active listings with valid IDs", () => {
    assert.equal(getPreviewListingPath(true, "abc-123", "active"), "/pg/abc-123");
    assert.equal(getPreviewListingPath(true, "abc-123", "draft"), null);
    assert.equal(getPreviewListingPath(true, "abc-123", "inactive"), null);
    assert.equal(getPreviewListingPath(false, "abc-123", "active"), null);
    assert.equal(getPreviewListingPath(true, "", "active"), null);
    assert.equal(getPreviewListingPath(true, undefined, "active"), null);

    const formSrc = readSrc("pages/provider/ProviderListingFormPage.tsx");
    assert.ok(formSrc.includes("Preview listing"));
    assert.ok(formSrc.includes("getPreviewListingPath(isEdit, listingId, initialStatus)"));
  });
});

describe("Phase 9.3 — R2 503 UX, external image preview & form accessibility", () => {
  it("disables upload input and hides retry when R2 storage is confirmed unavailable", () => {
    const src = readSrc("pages/provider/ProviderListingImagesPanel.tsx");
    assert.ok(src.includes("disabled={uploading || storageUnavailable}"));
    assert.ok(src.includes("if (uploading || storageUnavailable || itemsToUpload.length === 0) return;"));
    assert.ok(src.includes("{!storageUnavailable && ("));
    assert.ok(src.includes("external image URL"));
    assert.ok(src.includes("peer-focus-visible:ring-2"));
  });

  it("validates external preview URLs safely and handles broken images gracefully", () => {
    assert.equal(resolveExternalPreviewUrl("https://example.com/a.jpg"), "https://example.com/a.jpg");
    assert.equal(resolveExternalPreviewUrl("http://example.com/a.png"), "http://example.com/a.png");
    assert.equal(resolveExternalPreviewUrl("javascript:alert(1)"), null);
    assert.equal(resolveExternalPreviewUrl("/relative/path.jpg"), null);
    assert.equal(resolveExternalPreviewUrl(""), null);
    assert.equal(resolveExternalPreviewUrl(`https://example.com/${"a".repeat(500)}`), null);

    const src = readSrc("pages/provider/ProviderListingFormPage.tsx");
    assert.ok(src.includes("onError={() => setImagePreviewError(true)}"));
    assert.ok(src.includes("Preview unavailable"));
    assert.ok(src.includes("update this URL automatically"));
  });

  it("wires accessible error relationships, focus-within indicators, and food field helper text", () => {
    const formSrc = readSrc("pages/provider/ProviderListingFormPage.tsx");
    assert.ok(formSrc.includes('id="listing-title-error"'));
    assert.ok(formSrc.includes("aria-invalid={Boolean(fieldErrors.title) || undefined}"));
    assert.ok(formSrc.includes("aria-describedby={fieldErrors.title ? \"listing-title-error\" : undefined}"));
    assert.ok(formSrc.includes("focus-within:ring-2 focus-within:ring-accent"));
    assert.ok(formSrc.includes("listing-food-help"));
    assert.ok(formSrc.includes("listing-veg-help"));
    assert.ok(formSrc.includes("listing-amenities-help"));

    const profileSrc = readSrc("pages/provider/ProviderProfilePage.tsx");
    assert.ok(profileSrc.includes('id="provider-profile-name-error"'));
    assert.ok(profileSrc.includes('id="provider-profile-phone-error"'));
    assert.ok(profileSrc.includes("aria-invalid={Boolean(fieldErrors.fullName) || undefined}"));
    assert.ok(profileSrc.includes("aria-invalid={Boolean(fieldErrors.phone) || undefined}"));
  });

  it("sets aria-pressed on status filter buttons across listings and inquiries pages", () => {
    assert.ok(readSrc("pages/provider/ProviderListingsPage.tsx").includes("aria-pressed={isActive}"));
    assert.ok(readSrc("pages/provider/ProviderInquiriesPage.tsx").includes("aria-pressed={isActive}"));
  });
});

describe("Phase 9.3 — Inquiry note textarea, tel URI normalization & navigation polish", () => {
  it("uses textarea with 1000-char counter and normalizes tel: URIs while preserving display format", () => {
    assert.equal(normalizeTelUri("+91 98765 43210"), "tel:+919876543210");
    assert.equal(normalizeTelUri("(022) 2345-6789"), "tel:02223456789");
    assert.equal(normalizeTelUri("98765-43210"), "tel:9876543210");
    assert.equal(normalizeTelUri("   "), "");

    const src = readSrc("pages/provider/ProviderInquiryDetailPage.tsx");
    assert.ok(src.includes("<textarea"));
    assert.ok(src.includes("maxLength={1000}"));
    assert.ok(src.includes("{note.length}/1000"));
    assert.ok(src.includes("normalizeTelUri(inquiry.contact_phone)"));
    assert.ok(src.includes("{inquiry.contact_phone}"));
  });

  it("updates stale login copy, removes duplicate desktop Sign out, and keeps email normal-case", () => {
    const loginSrc = readSrc("pages/LoginPage.tsx");
    assert.equal(loginSrc.includes("once the provider workspace opens"), false);
    assert.ok(loginSrc.includes("Provider Workspace"));

    const layoutSrc = readSrc("pages/provider/ProviderPortalLayout.tsx");
    assert.ok(layoutSrc.includes("Provider Workspace"));
    assert.ok(layoutSrc.includes("normal-case"));
    assert.ok(layoutSrc.includes("md:hidden"));

    const navbarSrc = readSrc("components/Navbar.tsx");
    assert.ok(navbarSrc.includes("Provider Workspace"));
    assert.ok(navbarSrc.includes("Add listing"));
  });
});
