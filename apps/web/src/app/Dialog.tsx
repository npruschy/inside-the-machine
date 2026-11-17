import { forwardRef, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";

type Props = ComponentPropsWithoutRef<"dialog"> & { dismiss: () => void; clickOutside?: boolean };

/** The browser keeps keyboard and pointer focus inside the topmost modal and restores it on close. */
export const Dialog = forwardRef<HTMLDialogElement, Props>(function Dialog({ dismiss, clickOutside, children, ...props }, forwarded) {
  const inner = useRef<HTMLDialogElement | null>(null);
  const latestDismiss = useRef(dismiss);
  useLayoutEffect(() => { latestDismiss.current = dismiss; }, [dismiss]);
  useLayoutEffect(() => {
    const el = inner.current!;
    const previous = document.activeElement;
    const tabStops = () => Array.from(el.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex]"))
      .filter((node) => !node.matches(":disabled") && node.tabIndex >= 0 && node.getClientRects().length > 0);
    el.showModal();
    if (!el.contains(document.activeElement)) tabStops()[0]?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (!el.matches(":modal") || !el.contains(document.activeElement)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        latestDismiss.current();
      } else if (e.key === "Tab") {
        const candidates = tabStops();
        const index = candidates.indexOf(document.activeElement as HTMLElement);
        if (candidates.length) {
          e.preventDefault();
          const next = index < 0 ? (e.shiftKey ? candidates.length - 1 : 0)
            : (index + (e.shiftKey ? -1 : 1) + candidates.length) % candidates.length;
          candidates[next]?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      el.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return <dialog {...props} ref={(el) => {
    inner.current = el;
    if (typeof forwarded === "function") forwarded(el);
    else if (forwarded) forwarded.current = el;
  }} onCancel={(e) => { e.preventDefault(); dismiss(); }}
  onClick={(e) => { if (clickOutside && e.target === e.currentTarget) dismiss(); }}>
    {children}
  </dialog>;
});
