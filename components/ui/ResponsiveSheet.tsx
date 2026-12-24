"use client";

import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useMediaQuery } from "./useMediaQuery";

type Snap = "peek" | "half" | "full";
const SNAP_VISIBLE: Record<Snap, string> = {
  peek: "9.5rem",
  half: "55dvh",
  full: "88dvh",
};

export interface ResponsiveSheetProps {
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  /** Changing this key re-expands the sheet (e.g. when a new tower is selected). */
  focusKey: string | null;
  onBack?: () => void;
}

/**
 * Desktop (md+): collapsible right-hand drawer.
 * Mobile: draggable bottom sheet with peek / half / full snap points. It is only ever as tall as the part
 * that shows (from `top` to the bottom of the screen), so its list scrolls to the end at every snap point.
 */
export function ResponsiveSheet({ title, subtitle, children, focusKey, onBack }: ResponsiveSheetProps) {
  const desktop = useMediaQuery("(min-width: 768px)", true);
  const [collapsed, setCollapsed] = useState(false);
  const [snap, setSnap] = useState<Snap>("peek");
  const [dragY, setDragY] = useState<number | null>(null);
  const drag = useRef<{ startY: number; startTop: number } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  // Re-open when focus changes (adjust state during render, no effect needed).
  const [lastKey, setLastKey] = useState(focusKey);
  if (lastKey !== focusKey) {
    setLastKey(focusKey);
    setCollapsed(false);
    if (focusKey) setSnap("half");
  }

  if (desktop) {
    return (
      <aside
        className={`pointer-events-auto absolute top-0 right-0 bottom-0 z-20 flex w-[400px] transition-transform duration-300 ease-out ${collapsed ? "translate-x-full" : "translate-x-0"}`}
        aria-label="Tower details"
        data-keep-clear
        data-drawer={collapsed ? "collapsed" : "open"}
      >
        <button
          type="button"
          data-keep-clear
          onClick={() => setCollapsed((c) => !c)}
          className="absolute top-1/2 -left-9 flex h-16 w-9 -translate-y-1/2 items-center justify-center rounded-l-xl bg-neutral-900/90 text-neutral-300 shadow-lg ring-1 ring-white/10 backdrop-blur-xl hover:text-orange-400"
          aria-label={collapsed ? "Expand drawer" : "Collapse drawer"}
          aria-expanded={!collapsed}
        >
          {collapsed ? "‹" : "›"}
        </button>
        <div className="flex h-full w-full flex-col overflow-hidden border-l border-white/10 bg-neutral-950/85 text-white shadow-2xl backdrop-blur-xl">
          <SheetHeader title={title} subtitle={subtitle} onBack={onBack} />
          <div className="flex-1 overflow-y-auto px-5 pb-6">{children}</div>
        </div>
      </aside>
    );
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    drag.current = { startY: e.clientY, startTop: sheet.getBoundingClientRect().top };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const top = drag.current.startTop + (e.clientY - drag.current.startY);
    setDragY(Math.max(window.innerHeight * 0.12, Math.min(window.innerHeight - 80, top)));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const moved = e.clientY - drag.current.startY;
    drag.current = null;
    if (Math.abs(moved) < 6) {
      // Tap on the handle cycles snap points.
      setSnap((s) => (s === "peek" ? "half" : s === "half" ? "full" : "peek"));
      setDragY(null);
      return;
    }
    const visible = window.innerHeight - (dragY ?? 0);
    const vh = window.innerHeight;
    setSnap(visible > vh * 0.72 ? "full" : visible > vh * 0.3 ? "half" : "peek");
    setDragY(null);
  };

  return (
    <div
      ref={sheetRef}
      data-keep-clear
      className={`pointer-events-auto fixed inset-x-0 bottom-0 z-20 flex flex-col rounded-t-3xl bg-neutral-950/95 text-white shadow-[0_-8px_30px_rgba(0,0,0,0.5)] ring-1 ring-white/10 backdrop-blur-xl ${dragY === null ? "transition-[top] duration-300 ease-out" : ""}`}
      style={{ top: dragY !== null ? `${dragY}px` : `calc(100dvh - ${SNAP_VISIBLE[snap]})` }}
      aria-label="Tower details"
    >
      <div
        className="flex cursor-grab touch-none flex-col items-center pt-2 pb-1 active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        role="button"
        tabIndex={0}
        aria-label="Drag to resize"
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setSnap((s) => (s === "full" ? "peek" : s === "half" ? "full" : "half"));
        }}
      >
        <span className="h-1.5 w-12 rounded-full bg-white/25" />
      </div>
      <SheetHeader title={title} subtitle={subtitle} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">{children}</div>
    </div>
  );
}

function SheetHeader({ title, subtitle, onBack }: { title: ReactNode; subtitle?: ReactNode; onBack?: () => void }) {
  return (
    <div className="flex items-start gap-3 px-5 pt-3 pb-3 md:pt-5">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="mt-0.5 rounded-full border border-white/15 px-2.5 py-1 text-sm text-neutral-300 hover:bg-white/10"
          aria-label="Back to all towers"
        >
          ←
        </button>
      )}
      <div className="min-w-0">
        <h2 className="truncate text-lg font-semibold text-white">{title}</h2>
        {subtitle && <div className="text-sm text-neutral-400">{subtitle}</div>}
      </div>
    </div>
  );
}
