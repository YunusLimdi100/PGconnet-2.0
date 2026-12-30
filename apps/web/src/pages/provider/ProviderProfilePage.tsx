import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2 } from "lucide-react";
import { ApiError } from "../../api/client";
import { updateMyProfile, validatePhoneNumber } from "../../api/profileApi";
import { useAuth } from "../../context/AuthContext";
import { ProviderPortalLayout } from "./ProviderPortalLayout";

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ProviderProfilePage() {
  const { user, setAuthenticatedUser } = useAuth();
  const [fullName, setFullName] = useState(user?.full_name ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ fullName?: string; phone?: string }>({});
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setFullName(user?.full_name ?? "");
    setPhone(user?.phone ?? "");
  }, [user?.full_name, user?.phone]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setFieldErrors({});
    setSavedNotice(false);

    const nextFieldErrors: { fullName?: string; phone?: string } = {};
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      nextFieldErrors.fullName = "Full name must not be blank.";
    } else if (trimmedName.length > 120) {
      nextFieldErrors.fullName = "Full name must not exceed 120 characters.";
    }

    const trimmedPhone = phone.trim();
    if (trimmedPhone) {
      const phoneError = validatePhoneNumber(trimmedPhone);
      if (phoneError) {
        nextFieldErrors.phone = phoneError;
      }
    }

    if (nextFieldErrors.fullName || nextFieldErrors.phone) {
      setFieldErrors(nextFieldErrors);
      const targetId = nextFieldErrors.fullName
        ? "provider-profile-name"
        : "provider-profile-phone";
      const targetEl = document.getElementById(targetId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        targetEl.focus({ preventScroll: true });
      }
      return;
    }

    setSaving(true);
    try {
      const updated = await updateMyProfile({
        full_name: trimmedName,
        phone: trimmedPhone || null,
      });
      setAuthenticatedUser(updated);
      setSavedNotice(true);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to update profile. Please try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ProviderPortalLayout
      title="Provider Profile"
      subtitle="Update your display name and phone number. Account role and status are managed by the platform."
    >
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          noValidate
          className="rounded-[12px] border border-line bg-card p-6 sm:p-8 lg:col-span-6"
        >
          <h2 className="font-serif text-[24px] text-ink">Contact details</h2>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger-text"
            >
              {error}
            </div>
          )}

          {savedNotice && (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 flex items-center gap-2 rounded-[8px] border border-success/30 bg-success/10 px-4 py-3 text-[13px] text-success-text"
            >
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>Profile updated.</span>
            </div>
          )}

          <div className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="provider-profile-name"
                className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
              >
                Full name
              </label>
              <input
                id="provider-profile-name"
                type="text"
                maxLength={120}
                required
                value={fullName}
                aria-invalid={Boolean(fieldErrors.fullName) || undefined}
                aria-describedby={fieldErrors.fullName ? "provider-profile-name-error" : undefined}
                onChange={(e) => {
                  setFullName(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
                  setSavedNotice(false);
                }}
                className={`mt-1.5 h-11 w-full rounded-[8px] border bg-raised px-3.5 text-[15px] text-ink focus:border-accent focus:outline-none ${
                  fieldErrors.fullName ? "border-danger" : "border-line"
                }`}
              />
              {fieldErrors.fullName && (
                <p id="provider-profile-name-error" role="alert" className="mt-1 text-[12px] text-danger-text">
                  {fieldErrors.fullName}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="provider-profile-phone"
                className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
              >
                Phone number (optional)
              </label>
              <input
                id="provider-profile-phone"
                type="tel"
                maxLength={20}
                value={phone}
                aria-invalid={Boolean(fieldErrors.phone) || undefined}
                aria-describedby={
                  fieldErrors.phone
                    ? "provider-profile-phone-error provider-profile-phone-help"
                    : "provider-profile-phone-help"
                }
                onChange={(e) => {
                  setPhone(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, phone: undefined }));
                  setSavedNotice(false);
                }}
                placeholder="+91 98765 43210"
                className={`mt-1.5 h-11 w-full rounded-[8px] border bg-raised px-3.5 font-mono text-[14px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none ${
                  fieldErrors.phone ? "border-danger" : "border-line"
                }`}
              />
              {fieldErrors.phone && (
                <p id="provider-profile-phone-error" role="alert" className="mt-1 text-[12px] text-danger-text">
                  {fieldErrors.phone}
                </p>
              )}
              <p id="provider-profile-phone-help" className="mt-1.5 text-[12px] text-ink-muted">
                7–15 digits. Leave blank to clear.
              </p>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="mt-5 inline-flex h-10 cursor-pointer items-center justify-center rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save changes"}
          </button>
        </form>

        <div className="rounded-[12px] border border-line bg-card p-6 sm:p-8 lg:col-span-6">
          <h2 className="font-serif text-[24px] text-ink">Account details</h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Read-only account metadata verified by the backend.
          </p>

          <dl className="mt-5 divide-y divide-line text-[14px]">
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-secondary">Email</dt>
              <dd className="truncate font-mono text-[13px] text-ink">
                {user?.email ?? "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-secondary">Phone</dt>
              <dd className="font-mono text-[13px] text-ink tabular-nums">
                {user?.phone ?? "Not set"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-secondary">Account type</dt>
              <dd className="font-mono text-[12px] uppercase text-accent">
                Property Provider
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-secondary">Account status</dt>
              <dd className="font-mono text-[12px] uppercase text-success-text">
                {user?.status ?? "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-secondary">Member since</dt>
              <dd className="font-mono text-[12px] text-ink tabular-nums">
                {formatDateTime(user?.created_at ?? null)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-secondary">Last sign-in</dt>
              <dd className="font-mono text-[12px] text-ink tabular-nums">
                {formatDateTime(user?.last_login_at ?? null)}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </ProviderPortalLayout>
  );
}

