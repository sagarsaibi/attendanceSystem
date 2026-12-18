import { Link } from "react-router-dom";

export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="brand-mark">
      <rect width="32" height="32" rx="7" fill="var(--color-board)" />
      <rect x="8" y="9" width="16" height="14" rx="2.5" fill="none" stroke="var(--color-board-type)" strokeWidth="1.9" />
      <path
        d="M12 16.2l2.7 2.7 5.6-6"
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="brand" aria-label="Rollcall admin home">
      <BrandMark />
      <span className="brand__name">Rollcall</span>
    </Link>
  );
}
