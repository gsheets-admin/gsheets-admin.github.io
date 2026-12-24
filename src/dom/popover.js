/** Anchor a popover just below its menu button (the popover itself is shown by the browser). */
export function placePopover(popover, button) {
  const { left, bottom } = button.getBoundingClientRect();
  Object.assign(popover.style, { inset: 'auto', top: `${bottom + 4}px`, left: `${left}px` });
}
