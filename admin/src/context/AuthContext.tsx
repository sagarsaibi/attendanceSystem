import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import * as api from "../lib/api";
import { TOKEN_KEY } from "../lib/api";
import type { Admin } from "../lib/types";

interface AuthValue {
  admin: Admin | null;
  checking: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  updateAdmin: (admin: Admin) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [checking, setChecking] = useState<boolean>(() => Boolean(localStorage.getItem(TOKEN_KEY)));

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setAdmin(null);
      setChecking(false);
      return;
    }
    setChecking(true);
    api
      .fetchMe()
      .then((profile) => {
        if (!cancelled) setAdmin(profile);
      })
      .catch(() => {
        if (cancelled) return;
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setAdmin(null);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    const onUnauthorized = () => {
      setToken(null);
      setAdmin(null);
    };
    window.addEventListener("rollcall:unauthorized", onUnauthorized);
    return () => window.removeEventListener("rollcall:unauthorized", onUnauthorized);
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const result = await api.login(username, password);
    localStorage.setItem(TOKEN_KEY, result.token);
    setChecking(false);
    setAdmin(result.admin);
    setToken(result.token);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setAdmin(null);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ admin, checking, login, logout, updateAdmin: setAdmin }),
    [admin, checking, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
