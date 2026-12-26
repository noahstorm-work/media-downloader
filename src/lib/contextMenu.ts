import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from "react";

export interface ContextMenuAnchor {
  x: number;
  y: number;
  focusTarget: HTMLElement;
}

/** Point and focus target for a context menu opened by pointer or keyboard. */
export function contextMenuAnchor(
  event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>,
): ContextMenuAnchor {
  event.preventDefault();
  const current = event.currentTarget;
  const keyboard =
    event.type === "keydown" ||
    ("clientX" in event && event.clientX === 0 && event.clientY === 0);
  if (keyboard) {
    const rect = current.getBoundingClientRect();
    const active = document.activeElement;
    return {
      x: rect.left + 16,
      y: rect.top + 16,
      focusTarget:
        active instanceof HTMLElement &&
        current.contains(active) &&
        active !== current
          ? active
          : current,
    };
  }
  const mouse = event as ReactMouseEvent<HTMLElement>;
  const target = mouse.target instanceof Element ? mouse.target : null;
  const interactive = target?.closest<HTMLElement>(
    'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  );
  return {
    x: mouse.clientX,
    y: mouse.clientY,
    focusTarget:
      interactive && current.contains(interactive) ? interactive : current,
  };
}

export function isContextMenuKey(event: ReactKeyboardEvent<HTMLElement>) {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}
