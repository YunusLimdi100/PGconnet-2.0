import { useEffect, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, CheckCircle2, Heart, Info } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  classifyInquirySubmitError,
  createInquiry,
} from "../../api/inquiriesApi";
import { validatePhoneNumber } from "../../api/profileApi";
import { useAuth } from "../../context/AuthContext";
import {
  formatINR,
  formatMonthlyRent,
  getMoveInBreakdown,
  type PgListing,
} from "../../data/listings";

interface DetailCostCardProps {
  listing: PgListing;
  isShortlisted: boolean;
  inquiryOpen: boolean;
  onToggleShortlist: () => void;
  onToggleInquiry: () => void;
}

const missingListFormatter = new Intl.ListFormat("en", {
  style: "long",
  type: "conjunction",
});

/**
 * Architectural Cost Schedule (sticky right dossier card).
 * Hosts the consent-bound "I'm Interested" inquiry form.
 * Never fabricates maintenance, deposit, or move-in totals when absent.
 */
export function DetailCostCard({
  listing,
  isShortlisted,
  inquiryOpen,
  onToggleShortlist,
  onToggleInquiry,
}: DetailCostCardProps) {
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const breakdown = getMoveInBreakdown(listing);

  const [contactName, setContactName] = useState(user?.full_name ?? "");
  const [contactPhone, setContactPhone] = useState(user?.phone ?? "");
  const [contactEmail, setContactEmail] = useState(user?.email ?? "");
  const [message, setMessage] = useState("");
  const [consentChecked, setConsentChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [inquiryError, setInquiryError] = useState<string | null>(null);
  const [duplicateConflict, setDuplicateConflict] = useState(false);
  const [createdInquiryId, setCreatedInquiryId] = useState<string | null>(null);

  const isStudent = isAuthenticated && user?.role === "user";

  // Pre-fill from authenticated profile whenever user loads or listing changes.
  useEffect(() => {
    setContactName(user?.full_name ?? "");
    setContactPhone(user?.phone ?? "");
    setContactEmail(user?.email ?? "");
  }, [user?.full_name, user?.phone, user?.email, listing.id]);

  // Reset consent and transient errors when navigating to another listing.
  useEffect(() => {
    setConsentChecked(false);
    setInquiryError(null);
    setDuplicateConflict(false);
    setCreatedInquiryId(null);
    setMessage("");
  }, [listing.id]);

  const handleSubmitInquiry = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setInquiryError(null);
    setDuplicateConflict(false);

    const trimmedName = contactName.trim();
    const trimmedPhone = contactPhone.trim();
    const trimmedEmail = contactEmail.trim();

    if (!trimmedName) {
      setInquiryError("Please enter your full name.");
      return;
    }
    const phoneErr = validatePhoneNumber(trimmedPhone);
    if (phoneErr) {
      setInquiryError(phoneErr);
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setInquiryError("Please enter a valid email address.");
      return;
    }
    if (message.trim().length > 1000) {
      setInquiryError("Message must not exceed 1,000 characters.");
      return;
    }
    if (!consentChecked) {
      setInquiryError(
        "Please confirm consent to share your contact details with the property provider."
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await createInquiry({
        listing_id: listing.id,
        confirm_contact_share: true,
        contact_name: trimmedName,
        contact_phone: trimmedPhone,
        contact_email: trimmedEmail,
        message: message.trim() || undefined,
      });
      setCreatedInquiryId(created.id);
      navigate(`/account/inquiries/${created.id}`, {
        state: { justSubmitted: true },
      });
    } catch (err) {
      const classified = classifyInquirySubmitError(err);
      setDuplicateConflict(classified.isDuplicateConflict);
      setInquiryError(classified.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      id="inquiry-card"
      aria-label="Cost schedule and inquiry actions"
      className="scroll-mt-24 border border-line-strong bg-card shadow-[0_18px_40px_-24px_rgba(23,32,51,0.18)] lg:sticky lg:top-24"
    >
      {/* Deep-navy schedule header */}
      <div className="bg-ink px-5 py-5 text-card sm:px-6">
        <div className="flex items-center justify-between gap-2 font-mono text-[11px] tracking-[0.08em] text-white/65 uppercase tabular-nums">
          <span>Cost Schedule</span>
          <span>{listing.code}</span>
        </div>

        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
          <div className="font-mono text-[28px] leading-none font-medium text-[#6ee7b7] tabular-nums sm:text-[32px]">
            {formatMonthlyRent(listing.monthlyRent)}
            {listing.monthlyRent !== null && (
              <span className="ml-1.5 font-sans text-[13px] font-normal text-white/70">
                /mo
              </span>
            )}
          </div>

          {listing.discountPct !== undefined && listing.discountPct > 0 && (
            <span className="border border-white/25 bg-white/10 px-2 py-0.5 font-mono text-[11px] text-card tabular-nums">
              {listing.discountPct}% off
            </span>
          )}
        </div>
        <p className="mt-1.5 text-[12px] text-white/70">Listed monthly rent</p>
      </div>

      {/* Hairline ledger body */}
      <div className="p-5 sm:p-6">
        <dl className="divide-y divide-line text-[14px]">
          <div className="flex items-center justify-between gap-3 py-3 first:pt-0">
            <dt className="text-ink-secondary">Monthly rent</dt>
            <dd className="font-mono text-ink tabular-nums">
              {formatMonthlyRent(breakdown.monthlyRent)}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-3 py-3">
            <dt className="text-ink-secondary">Maintenance</dt>
            <dd
              className={
                breakdown.maintenanceMonthly !== null
                  ? "font-mono text-ink tabular-nums"
                  : "font-mono text-[12px] text-ink-muted"
              }
            >
              {breakdown.maintenanceMonthly !== null
                ? formatINR(breakdown.maintenanceMonthly)
                : "Not specified"}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-3 py-3">
            <dt className="text-ink-secondary">
              Refundable deposit
              {breakdown.depositMonths !== null
                ? ` (${breakdown.depositMonths} mo)`
                : ""}
            </dt>
            <dd
              className={
                breakdown.depositAmount !== null
                  ? "font-mono text-ink tabular-nums"
                  : "font-mono text-[12px] text-ink-muted"
              }
            >
              {breakdown.depositAmount !== null
                ? formatINR(breakdown.depositAmount)
                : "Not specified"}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-line-strong py-3.5 font-medium">
            <dt className="text-ink">Estimated move-in</dt>
            <dd
              className={
                breakdown.estimatedMoveIn !== null
                  ? "font-mono text-[16px] text-ink tabular-nums"
                  : "font-mono text-[12px] font-normal text-ink-muted"
              }
            >
              {breakdown.estimatedMoveIn !== null
                ? formatINR(breakdown.estimatedMoveIn)
                : "Unavailable"}
            </dd>
          </div>
        </dl>

        <p className="mt-2 text-[12px] leading-[18px] text-ink-muted">
          {breakdown.isComplete
            ? listing.isFixture
              ? "Estimate calculated from synthetic development fixture values."
              : "Estimate based on listed rent, maintenance, and deposit terms."
            : `Full move-in estimate cannot be calculated reliably because ${missingListFormatter.format(breakdown.missingFields)} ${breakdown.missingFields.length === 1 ? "is" : "are"} not provided.`}
        </p>

        {/* Actions */}
        <div className="mt-6 space-y-2.5">
          <button
            type="button"
            onClick={onToggleInquiry}
            aria-expanded={inquiryOpen}
            className="inline-flex h-12 w-full cursor-pointer items-center justify-center bg-accent px-4 text-[14px] font-medium text-card transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-accent-hover hover:shadow-[0_10px_22px_-8px_rgba(24,72,216,0.48)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
          >
            I&apos;m Interested
          </button>

          <button
            type="button"
            onClick={onToggleShortlist}
            aria-pressed={isShortlisted}
            className={`inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 border px-4 text-[14px] font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none ${
              isShortlisted
                ? "border-accent bg-raised text-accent hover:bg-card"
                : "border-line-strong bg-canvas text-ink hover:border-ink hover:bg-raised"
            }`}
          >
            <Heart
              size={16}
              strokeWidth={1.5}
              fill={isShortlisted ? "currentColor" : "none"}
              aria-hidden="true"
            />
            <span>
              {isShortlisted ? "Saved to shortlist" : "Save to shortlist"}
            </span>
          </button>
        </div>

        {/* Consent-bound "I'm Interested" inquiry form */}
        <AnimatePresence initial={false}>
          {inquiryOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0, y: -6 }}
              animate={{
                height: "auto",
                opacity: 1,
                y: 0,
                transition: { duration: 0.26, ease: [0.16, 1, 0.3, 1] },
              }}
              exit={{
                height: 0,
                opacity: 0,
                y: -4,
                transition: { duration: 0.18, ease: [0.4, 0, 1, 1] },
              }}
              className="overflow-hidden"
            >
              <div className="mt-4 border border-line-strong bg-raised p-4 text-[13px] leading-[19px] text-ink-secondary">
                {!isAuthenticated ? (
                  <div>
                    <p className="font-medium text-ink">Sign in to inquire</p>
                    <p className="mt-1">
                      Sign in with your Student account to share your contact
                      details with the property provider. Submitting an inquiry
                      does not book or reserve this room.
                    </p>
                    <Link
                      to="/login"
                      state={{ from: location }}
                      className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-[13px] font-medium text-card hover:bg-accent-hover"
                    >
                      <span>Sign in</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                ) : !isStudent ? (
                  <div className="flex items-start gap-2">
                    <Info
                      size={16}
                      className="mt-0.5 shrink-0 text-accent"
                      aria-hidden="true"
                    />
                    <p>
                      Student inquiries can only be submitted by Student
                      accounts. Your current account role is{" "}
                      <span className="font-mono text-ink">
                        {user?.role === "contractor"
                          ? "property provider"
                          : user?.role}
                      </span>
                      .
                    </p>
                  </div>
                ) : createdInquiryId ? (
                  <div role="status" aria-live="polite">
                    <p className="inline-flex items-center gap-1.5 font-medium text-success-text">
                      <CheckCircle2 size={16} aria-hidden="true" />
                      <span>Inquiry sent</span>
                    </p>
                    <p className="mt-1">
                      Your contact details were shared with the property
                      provider. This is not a booking or confirmed reservation.
                    </p>
                    <Link
                      to={`/account/inquiries/${createdInquiryId}`}
                      className="mt-3 inline-flex items-center gap-1 font-medium text-accent hover:underline"
                    >
                      <span>View inquiry details</span>
                      <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitInquiry} noValidate className="space-y-3">
                    <p className="text-[12px] leading-[17px] text-ink-secondary">
                      Share your contact details so the property provider can
                      reach out directly. This is an inquiry only, not a booking
                      or room reservation.
                    </p>

                    <div>
                      <label
                        htmlFor="inquiry-contact-name"
                        className="block font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted"
                      >
                        Full name
                      </label>
                      <input
                        id="inquiry-contact-name"
                        type="text"
                        maxLength={120}
                        required
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="inquiry-contact-phone"
                        className="block font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted"
                      >
                        Phone number
                      </label>
                      <input
                        id="inquiry-contact-phone"
                        type="tel"
                        maxLength={20}
                        required
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        placeholder="+91 98765 43210"
                        className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 font-mono text-[13px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="inquiry-contact-email"
                        className="block font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted"
                      >
                        Email address
                      </label>
                      <input
                        id="inquiry-contact-email"
                        type="email"
                        required
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="inquiry-message"
                          className="block font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted"
                        >
                          Message (optional)
                        </label>
                        <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                          {message.length}/1000
                        </span>
                      </div>
                      <textarea
                        id="inquiry-message"
                        rows={3}
                        maxLength={1000}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder="Mention preferred move-in window or questions for the provider."
                        className="mt-1 w-full rounded-[6px] border border-line-strong bg-card px-3 py-2 text-[13px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                      />
                    </div>

                    <label
                      htmlFor="inquiry-consent"
                      className="flex cursor-pointer items-start gap-2.5 rounded-[6px] border border-line bg-card p-3 text-[12px] leading-[17px] text-ink-secondary"
                    >
                      <input
                        id="inquiry-consent"
                        type="checkbox"
                        checked={consentChecked}
                        onChange={(e) => setConsentChecked(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-accent"
                      />
                      <span>
                        I agree to share my name, phone number, and email
                        address with the property provider so they can contact
                        me about this listing.
                      </span>
                    </label>

                    {inquiryError && (
                      <div
                        role="alert"
                        className="rounded-[6px] border border-danger/30 bg-danger/5 px-3 py-2 text-[12px] text-danger-text"
                      >
                        <p>{inquiryError}</p>
                        {duplicateConflict && (
                          <Link
                            to="/account/inquiries"
                            className="mt-1.5 inline-flex items-center gap-1 font-medium text-accent hover:underline"
                          >
                            <span>Go to My Inquiries</span>
                            <ArrowRight size={12} aria-hidden="true" />
                          </Link>
                        )}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="inline-flex h-10 w-full cursor-pointer items-center justify-center rounded-[6px] bg-ink px-3.5 text-[13px] font-medium text-card transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {submitting ? "Sending inquiry..." : "Send inquiry"}
                    </button>
                  </form>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </aside>
  );
}
