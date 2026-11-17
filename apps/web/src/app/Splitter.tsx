import { useCallback, useEffect } from "react";
import { MAX_CODE, MIN_CODE, writePrefs } from "./prefs";
import { useApp } from "./store";

/**
 * The divider between the code panel and the rest: drag it, or focus it and press the arrow keys. The width is a
 * CSS custom property on the page root (set through the CSSOM, which the strict CSP allows).
 */
export function Splitter() {
  const width = useApp((s) => s.codeWidth);
  const hidden = useApp((s) => s.codeHidden);

  useEffect(() => {
    document.documentElement.style.setProperty("--code-w", hidden ? "0px" : `${width}px`);
  }, [width, hidden]);

  const resize = useCallback((w: number) => {
    const v = Math.min(MAX_CODE, Math.max(MIN_CODE, Math.round(w)));
    useApp.setState({ codeWidth: v });
    writePrefs({ codeWidth: v });
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX, start = width;
    const move = (ev: PointerEvent) => resize(start + ev.clientX - startX);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (hidden) return <div className="splitter hidden" aria-hidden="true" />;
  return (
    <div className="splitter" role="separator" aria-orientation="vertical" aria-label="Width of the code panel" tabIndex={0}
      aria-valuemin={MIN_CODE} aria-valuemax={MAX_CODE} aria-valuenow={width} onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 80 : 24;
        if (e.key === "ArrowLeft") { e.preventDefault(); resize(width - step); }
        else if (e.key === "ArrowRight") { e.preventDefault(); resize(width + step); }
        else if (e.key === "Home") { e.preventDefault(); resize(MIN_CODE); }
        else if (e.key === "End") { e.preventDefault(); resize(MAX_CODE); }
      }}
      onDoubleClick={() => resize(320)} title="Drag to resize (arrow keys work too; double-click resets)" />
  );
}
