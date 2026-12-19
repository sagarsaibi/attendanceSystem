import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { LogOut } from "lucide-react";

import { useAuth } from "../context/AuthContext";
import { getInitials } from "../lib/format";
import { BrandMark } from "./Brand";

function navClass({ isActive }: { isActive: boolean }): string {
  return `nav-link${isActive ? " nav-link--active" : ""}`;
}

export function AppShell() {
  const { admin, logout } = useAuth();
  const navigate = useNavigate();

  const signOut = () => {
    logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="container-app topbar__inner">
          <NavLink to="/" className="brand" aria-label="Rollcall admin overview">
            <BrandMark />
            <span className="brand__name">Rollcall</span>
            <span className="brand__tag">Admin</span>
          </NavLink>

          <nav className="topbar__nav" aria-label="Admin pages">
            <NavLink to="/" end className={navClass}>
              Overview
            </NavLink>
            <NavLink to="/students" className={navClass}>
              Students
            </NavLink>
            <NavLink to="/attendance" className={navClass}>
              Attendance
            </NavLink>
            <NavLink to="/reports" className={navClass}>
              Reports
            </NavLink>
            {/* The public scanner is a separate app at /user; open it in its own tab with no way back in. */}
            <a
              href="/user"
              target="_blank"
              rel="noopener noreferrer"
              className="nav-link"
              title="Open the public scanner in a new tab"
            >
              Scanner
            </a>
          </nav>

          <div className="topbar__account">
            <NavLink to="/account" className="account-link" title="Account settings">
              <span className="avatar avatar--sm" aria-hidden="true">
                {getInitials(admin?.display_name ?? admin?.username ?? "A")}
              </span>
              <span className="account-link__name">{admin?.display_name ?? admin?.username}</span>
            </NavLink>
            <button type="button" className="btn btn--quiet btn--compact" onClick={signOut}>
              <LogOut size={16} strokeWidth={1.8} aria-hidden="true" />
              <span className="topbar__signout-label">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="shell container-app">
        <Outlet />
      </main>

      <footer className="app-footer container-app">
        <p>Rollcall attendance desk</p>
        <p>Face data stays on your server. Photos are never stored.</p>
      </footer>
    </div>
  );
}
