// Small inline SVG icon set (24x24, stroke or fill), so the interface needs no icon font or download.
import type { SVGProps } from "react";

const PATHS = {
  play: { d: "M7 4.5v15l12-7.5z", fill: true },
  pause: { d: "M7 4.5h3.5v15H7zM13.5 4.5H17v15h-3.5z", fill: true },
  forward: { d: "M5 4.5v15l10-7.5zM17.5 5v14", fill: false },
  back: { d: "M19 4.5v15L9 12zM6.5 5v14", fill: false },
  fast: { d: "M4 5v14l8-7zM12 5v14l8-7z", fill: true },
  restart: { d: "M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4.5v4.5H8", fill: false },
  flag: { d: "M5 21V4M5 4.5h11l-2.2 3.7L16 12H5", fill: false },
  code: { d: "M8 7l-5 5 5 5M16 7l5 5-5 5", fill: false },
  chevron: { d: "M6 9l6 6 6-6", fill: false },
  x: { d: "M6 6l12 12M18 6L6 18", fill: false },
  info: { d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.01", fill: false },
  cpu: { d: "M7 7h10v10H7zM10.5 10.5h3v3h-3zM9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3", fill: false },
  bug: { d: "M9 7a3 3 0 0 1 6 0v1H9zM7 11h10v3a5 5 0 0 1-10 0zM3 11h4M17 11h4M4 18l3-2M20 18l-3-2M5 6l3 2M19 6l-3 2", fill: false },
  layers: { d: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5", fill: false },
  more: { d: "M5 12h.01M12 12h.01M19 12h.01", fill: false },
  check: { d: "M5 12.5l4.5 4.5L19 7.5", fill: false },
  "arrow-right": { d: "M5 12h14M13 6l6 6-6 6", fill: false },
  "arrow-left": { d: "M19 12H5M11 6l-6 6 6 6", fill: false },
  route: { d: "M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6", fill: false },
  compile: { d: "M13 3L5 14h6l-1 7 8-11h-6z", fill: true },
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, "name">) {
  const p = PATHS[name];
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false" className="icon" {...rest}
      fill={p.fill ? "currentColor" : "none"} stroke={p.fill ? "none" : "currentColor"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={p.d} />
    </svg>
  );
}
