import { useState } from "react";
import type { FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import type { Location } from "react-router-dom";
import { Check, Eye, EyeOff, Loader2 } from "lucide-react";

import { BrandMark } from "../components/Brand";
import { InlineNote } from "../components/Feedback";
import { useAuth } from "../context/AuthContext";
import { errorMessage } from "../lib/format";

export function LoginPage() {
  const { admin, login } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = (location.state as { from?: Location } | null)?.from;
  const destination = from ? `${from.pathname}${from.search}` : "/";

  if (admin) return <Navigate to={destination} replace />;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError("Enter your username and password.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (caught) {
      setError(errorMessage(caught));
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page desk">
      <div className="login-sheet sheet">
        <section className="login-sheet__board" aria-label="About Rollcall">
          <div className="login-brand">
            <BrandMark size={32} />
            <span>Rollcall</span>
          </div>
          <div className="login-board__copy">
            <p className="login-board__line">Attendance, marked the moment a face is recognised.</p>
            <span className="stamp stamp--board" aria-hidden="true">
              Present
            </span>
          </div>
          <ul className="login-points">
            <li>
              <Check size={16} strokeWidth={2} aria-hidden="true" />
              Register students with one clear photo
            </li>
            <li>
              <Check size={16} strokeWidth={2} aria-hidden="true" />
              Follow check-ins and check-outs as they happen
            </li>
            <li>
              <Check size={16} strokeWidth={2} aria-hidden="true" />
              Export attendance reports as CSV
            </li>
          </ul>
        </section>

        <section className="login-sheet__form">
          <h1>Sign in to the admin desk</h1>
          <p className="page-sub">Register students, follow today's roll, and export attendance reports.</p>

          <form className="form-stack" onSubmit={handleSubmit} noValidate>
            <div className="field">
              <label htmlFor="login-username">Username</label>
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="admin"
                autoFocus
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">Password</label>
              <div className="input-affix">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Your password"
                />
                <button
                  type="button"
                  className="input-affix__btn"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? (
                    <EyeOff size={17} strokeWidth={1.8} aria-hidden="true" />
                  ) : (
                    <Eye size={17} strokeWidth={1.8} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {error ? <InlineNote tone="error">{error}</InlineNote> : null}

            <button type="submit" className="btn btn--ink btn--wide" disabled={submitting}>
              {submitting ? <Loader2 className="spin" size={17} aria-hidden="true" /> : null}
              {submitting ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </section>
      </div>
      <p className="login-foot">Rollcall admin. Report times follow the campus timezone set on the server.</p>
    </div>
  );
}
