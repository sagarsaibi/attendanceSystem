import { useState } from "react";
import type { FormEvent } from "react";
import { KeyRound, Loader2, ShieldCheck } from "lucide-react";

import { InlineNote } from "../components/Feedback";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import * as api from "../lib/api";
import { ApiError } from "../lib/api";
import { errorMessage, getInitials } from "../lib/format";

interface PasswordErrors {
  current?: string;
  next?: string;
  confirm?: string;
}

export function AccountPage() {
  const { admin } = useAuth();
  const { showToast } = useToast();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const nextErrors: PasswordErrors = {};
    if (!currentPassword) nextErrors.current = "Enter your current password.";
    if (newPassword.length < 8) nextErrors.next = "Use at least 8 characters.";
    else if (newPassword.length > 72) nextErrors.next = "Use 72 characters or fewer.";
    else if (newPassword === currentPassword) nextErrors.next = "Choose a password that differs from the current one.";
    if (!confirmPassword) nextErrors.confirm = "Re-enter the new password.";
    else if (confirmPassword !== newPassword) nextErrors.confirm = "The new passwords do not match.";

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      const first = Object.keys(nextErrors)[0];
      document.getElementById(`account-${first}`)?.focus();
      return;
    }

    setSaving(true);
    try {
      const result = await api.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setErrors({});
      showToast(result.message);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "wrong_password") {
        setErrors({ current: caught.message });
        document.getElementById("account-current")?.focus();
      } else {
        setFormError(errorMessage(caught));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Account</h1>
          <p className="page-sub">Your admin profile and password.</p>
        </div>
      </header>

      <div className="account-grid">
        <section className="sheet account-profile" aria-labelledby="profile-heading">
          <div className="sheet__head">
            <div>
              <h2 id="profile-heading">Admin profile</h2>
              <p className="sheet__meta">The account signed in on this device.</p>
            </div>
          </div>

          <div className="profile-card">
            <span className="avatar avatar--lg" aria-hidden="true">
              {getInitials(admin?.display_name ?? admin?.username ?? "A")}
            </span>
            <div>
              <p className="profile-card__name">{admin?.display_name}</p>
              <p className="profile-card__username mono">{admin?.username}</p>
            </div>
          </div>

          <dl className="profile-facts">
            <div>
              <dt>Access</dt>
              <dd>
                <ShieldCheck size={16} strokeWidth={1.8} aria-hidden="true" />
                Admin desk
              </dd>
            </div>
            <div>
              <dt>Session</dt>
              <dd>Stays signed in until the session expires or you sign out.</dd>
            </div>
          </dl>

          <p className="account-note">
            Student photos are processed for face matching and never stored. Only the mathematical face template
            and attendance records stay in the database.
          </p>
        </section>

        <section className="sheet" aria-labelledby="password-heading">
          <div className="sheet__head">
            <div>
              <h2 id="password-heading">Change password</h2>
              <p className="sheet__meta">
                {admin?.username === "admin"
                  ? "If this account still uses the first-run password, replace it now."
                  : "Use at least 8 characters and avoid passwords used elsewhere."}
              </p>
            </div>
            <KeyRound size={20} strokeWidth={1.7} aria-hidden="true" className="sheet__icon" />
          </div>

          <form className="form-stack" onSubmit={handleSubmit} noValidate>
            <div className="field">
              <label htmlFor="account-current">Current password</label>
              <input
                id="account-current"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  if (errors.current) setErrors((value) => ({ ...value, current: undefined }));
                }}
                aria-invalid={Boolean(errors.current)}
                aria-describedby={errors.current ? "error-account-current" : undefined}
              />
              {errors.current ? (
                <p className="field-error" id="error-account-current" role="alert">
                  {errors.current}
                </p>
              ) : null}
            </div>

            <div className="field">
              <label htmlFor="account-next">New password</label>
              <input
                id="account-next"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  if (errors.next) setErrors((value) => ({ ...value, next: undefined }));
                }}
                aria-invalid={Boolean(errors.next)}
                aria-describedby={errors.next ? "error-account-next" : "hint-account-next"}
              />
              {errors.next ? (
                <p className="field-error" id="error-account-next" role="alert">
                  {errors.next}
                </p>
              ) : (
                <p className="field-hint" id="hint-account-next">
                  8 to 72 characters.
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="account-confirm">Confirm new password</label>
              <input
                id="account-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  if (errors.confirm) setErrors((value) => ({ ...value, confirm: undefined }));
                }}
                aria-invalid={Boolean(errors.confirm)}
                aria-describedby={errors.confirm ? "error-account-confirm" : undefined}
              />
              {errors.confirm ? (
                <p className="field-error" id="error-account-confirm" role="alert">
                  {errors.confirm}
                </p>
              ) : null}
            </div>

            {formError ? <InlineNote tone="error">{formError}</InlineNote> : null}

            <div className="editor-actions">
              <button type="submit" className="btn btn--ink" disabled={saving}>
                {saving ? <Loader2 className="spin" size={17} aria-hidden="true" /> : null}
                {saving ? "Updating password…" : "Update password"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
