/**
 * Numeric fields are typed, not stepped.
 *
 * A native `<input type="number">` steps its value on a wheel turn while it
 * has focus, so an operator scrolling the deck with the cursor over a price or
 * quantity they were editing can change it without touching the keyboard.
 * Dropping focus on that wheel tick keeps the typed value, lets the page
 * scroll normally, and leaves deliberate arrow-key stepping available.
 */

export function isNumberInput(node) {
  return Boolean(node) && node.tagName === "INPUT" && node.type === "number";
}

/**
 * Releases the numeric field before the browser applies its step-on-wheel
 * default action. It blurs the field under the wheel and, as a fallback for
 * browsers that step the focused field from anywhere, any focused number
 * field that is not the wheel target.
 */
export function releaseNumberInputOnWheel(event) {
  const target = event?.target;
  const focused = typeof document === "undefined" ? null : document.activeElement;
  if (isNumberInput(target)) target.blur();
  if (isNumberInput(focused) && focused !== target) focused.blur();
}

/** Installs the deck-wide wheel guard; returns its removal. */
export function installNumberInputWheelGuard(target = window) {
  target.addEventListener("wheel", releaseNumberInputOnWheel, { capture: true, passive: true });
  return () => target.removeEventListener("wheel", releaseNumberInputOnWheel, { capture: true });
}
