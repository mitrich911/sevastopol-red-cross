/**
 * Index of the element that should receive focus when Tab / Shift+Tab is pressed
 * inside a modal, or null when the browser's default movement is fine.
 * `current` is the index of the focused element in the dialog's tab order (-1 if outside).
 */
export function trapTabTarget(count: number, current: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (current < 0) return shift ? count - 1 : 0;
  if (shift && current === 0) return count - 1;
  if (!shift && current === count - 1) return 0;
  return null;
}

export interface Focusable {
  focus(): void;
}

export interface TrapKeyEvent {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
}

/** Applies the Tab trap to `items` (dialog tab order). Returns true when the event was handled. */
export function handleTrapKey<T extends Focusable>(e: TrapKeyEvent, items: T[], active: unknown): boolean {
  if (e.key !== 'Tab') return false;
  const target = trapTabTarget(items.length, items.findIndex((el) => el === active), e.shiftKey);
  if (target === null) return false;
  e.preventDefault();
  items[target].focus();
  return true;
}

/**
 * Focuses the first candidate that is currently rendered and focusable.
 * Used to restore focus after closing the menu: the opener may be hidden by CSS
 * (e.g. text size switched back to normal on a wide screen), so later candidates are fallbacks.
 */
export function focusFirstAvailable<T extends Focusable>(candidates: Array<T | null | undefined>, isAvailable: (el: T) => boolean): T | null {
  for (const el of candidates) {
    if (el && isAvailable(el)) {
      el.focus();
      return el;
    }
  }
  return null;
}

export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
