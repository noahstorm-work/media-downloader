import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 4;

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

const MenuFocusContext = createContext<(() => void) | null>(null);

/**
 * Keyboard behavior shared by both menus: focus an item on open, move with
 * arrows/Home/End, close on Escape and let Tab move on.
 */
function useMenuKeyboard(
  menuRef: RefObject<HTMLDivElement | null>,
  ready: boolean,
  initialFocus: "first" | "last",
  onClose: (restoreFocus?: boolean) => void,
) {
  useEffect(() => {
    if (!ready) return;
    const menu = menuRef.current;
    if (!menu) return;

    const items = () =>
      Array.from(
        menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'),
      );
    const initial = items();
    (initialFocus === "last"
      ? initial[initial.length - 1]
      : initial[0]
    )?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose(true);
        return;
      }
      if (event.key === "Tab") {
        onClose(true);
        return;
      }
      const list = items();
      if (list.length === 0) return;
      const current = list.indexOf(document.activeElement as HTMLElement);
      let next: number;
      switch (event.key) {
        case "ArrowDown":
          next = current < list.length - 1 ? current + 1 : 0;
          break;
        case "ArrowUp":
          next = current > 0 ? current - 1 : list.length - 1;
          break;
        case "Home":
          next = 0;
          break;
        case "End":
          next = list.length - 1;
          break;
        default:
          return;
      }
      event.preventDefault();
      list[next]?.focus();
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuRef, ready, initialFocus, onClose]);
}

function useMenuDismiss(
  menuRef: RefObject<HTMLDivElement | null>,
  triggerRef: RefObject<HTMLElement | null> | null,
  onClose: (restoreFocus?: boolean) => void,
) {
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (triggerRef?.current?.contains(target)) return;
      onClose(false);
    };
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      onClose(false);
    };
    const onResize = () => onClose(false);
    // A scroll that was already queued before the menu opened (for example
    // Playwright or the browser revealing the trigger) must not close it.
    const frame = requestAnimationFrame(() => {
      window.addEventListener("scroll", onScroll, true);
    });
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [menuRef, triggerRef, onClose]);
}

const menuClassName =
  "border-border bg-popover text-popover-foreground pointer-events-auto z-50 min-w-44 rounded-md border p-1 shadow-md focus:outline-none";

function menuStyle(position: { left: number; top: number } | null) {
  return {
    position: "fixed" as const,
    left: position?.left ?? 0,
    top: position?.top ?? 0,
    visibility: position ? ("visible" as const) : ("hidden" as const),
    maxHeight: "calc(100vh - 16px)",
    maxWidth: "calc(100vw - 16px)",
    overflowY: "auto" as const,
  };
}

/**
 * Right-click menu positioned at the pointer and kept inside the window.
 * Closes on outside click, Escape, scroll or resize.
 */
export function ContextMenu({
  x,
  y,
  label,
  onClose,
  returnFocus,
  children,
}: {
  x: number;
  y: number;
  label: string;
  onClose: () => void;
  /** Element that opened the menu; focus returns here when it closes. */
  returnFocus?: HTMLElement | null;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);

  useLayoutEffect(() => {
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }, []);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    setPosition({
      left: clamp(
        x,
        VIEWPORT_MARGIN,
        window.innerWidth - rect.width - VIEWPORT_MARGIN,
      ),
      top: clamp(
        y,
        VIEWPORT_MARGIN,
        window.innerHeight - rect.height - VIEWPORT_MARGIN,
      ),
    });
  }, [x, y]);

  const restoreFocus = useCallback(() => {
    if (returnFocus?.isConnected) {
      returnFocus.focus();
      return;
    }
    const previous = previouslyFocused.current;
    if (previous?.isConnected) previous.focus();
  }, [returnFocus]);

  const handleClose = useCallback(
    (restoreFocusNow?: boolean) => {
      if (restoreFocusNow) restoreFocus();
      onClose();
    },
    [onClose, restoreFocus],
  );

  useMenuDismiss(menuRef, null, handleClose);
  useMenuKeyboard(menuRef, position !== null, "first", handleClose);

  return createPortal(
    <div
      role="region"
      aria-label={label}
      className="pointer-events-none fixed inset-0 z-50"
    >
      <MenuFocusContext.Provider value={restoreFocus}>
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          data-context-menu
          style={menuStyle(position)}
          className={menuClassName}
        >
          {children}
        </div>
      </MenuFocusContext.Provider>
    </div>,
    document.body,
  );
}

/**
 * Menu anchored to a trigger button. It renders in a portal at viewport
 * coordinates, flips above the trigger when needed and stays on screen.
 */
export function AnchoredMenu<T extends HTMLElement>({
  anchorRef,
  label,
  initialFocus = "first",
  onClose,
  children,
}: {
  anchorRef: RefObject<T | null>;
  label: string;
  initialFocus?: "first" | "last";
  onClose: (restoreFocus?: boolean) => void;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);

  useLayoutEffect(() => {
    const element = menuRef.current;
    const anchor = anchorRef.current;
    if (!element || !anchor) return;
    const rect = element.getBoundingClientRect();
    const trigger = anchor.getBoundingClientRect();
    const fitsBelow =
      trigger.bottom + ANCHOR_GAP + rect.height <=
      window.innerHeight - VIEWPORT_MARGIN;
    const preferredTop = fitsBelow
      ? trigger.bottom + ANCHOR_GAP
      : trigger.top - ANCHOR_GAP - rect.height;
    setPosition({
      left: clamp(
        trigger.right - rect.width,
        VIEWPORT_MARGIN,
        window.innerWidth - rect.width - VIEWPORT_MARGIN,
      ),
      top: clamp(
        preferredTop,
        VIEWPORT_MARGIN,
        window.innerHeight - rect.height - VIEWPORT_MARGIN,
      ),
    });
  }, [anchorRef]);

  useMenuDismiss(menuRef, anchorRef, onClose);
  useMenuKeyboard(menuRef, position !== null, initialFocus, onClose);

  return createPortal(
    <div
      role="region"
      aria-label={label}
      className="pointer-events-none fixed inset-0 z-50"
    >
      <div
        ref={menuRef}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        style={menuStyle(position)}
        className={menuClassName}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon: Icon,
  children,
  onClick,
  destructive,
  disabled,
}: {
  icon: LucideIcon;
  children: ReactNode;
  onClick: () => void;
  destructive?: boolean;
  disabled?: boolean;
}) {
  const restoreFocus = useContext(MenuFocusContext);
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        restoreFocus?.();
        onClick();
      }}
      className={cn(
        "focus-visible:ring-ring hover:bg-accent flex min-h-11 w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
        destructive && "text-destructive hover:bg-destructive/10",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {children}
    </button>
  );
}
