import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useAuth } from "../context/AuthContext";
import { BootScreen } from "./Feedback";

export function RequireAuth({ children }: { children: ReactNode }) {
  const { admin, checking } = useAuth();
  const location = useLocation();

  if (checking) return <BootScreen />;
  if (!admin) return <Navigate to="/login" replace state={{ from: location }} />;
  return <>{children}</>;
}
