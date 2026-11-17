import { useId, type ReactNode } from "react";

/** The logo of the app: a chip with its pins. One drawing, used in the header, the landing page and the tour. */
export function Logo({ size = 28 }: { size?: number }) {
  const id = useId();
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" className="logo">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#38bdf8" /><stop offset="1" stopColor="#818cf8" /></linearGradient></defs>
      <rect x="6" y="6" width="20" height="20" rx="5" fill="none" stroke={`url(#${id})`} strokeWidth="2.4" />
      <rect x="12" y="12" width="8" height="8" rx="2" fill={`url(#${id})`} />
      <path d="M11 2v4M16 2v4M21 2v4M11 26v4M16 26v4M21 26v4M2 11h4M2 16h4M2 21h4M26 11h4M26 16h4M26 21h4" stroke={`url(#${id})`} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** Logo and name: always a button that takes the student back to the intro page. */
export function Brand({ onClick, title = "Back to the intro", children }: { onClick: () => void; title?: string; children?: ReactNode }) {
  return (
    <button type="button" className="brand brand-btn" title={title} onClick={onClick}>
      <Logo />
      <span className="wordmark">Inside the <b>Machine</b></span>
      {children}
    </button>
  );
}
