export function isEditing(event: KeyboardEvent): boolean {
  return event.composedPath().some((node) => node instanceof HTMLElement &&
    (node.isContentEditable || node.matches("input, textarea, select")));
}

export function shortcutBlocked(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.isComposing || !!document.querySelector("dialog[open]");
}
