/**
 * Explanations that a mouse shows in a tooltip (`title`), on a phone: a tap on the text shows it at the bottom until the next
 * tap. Also for a button that's off, whose tooltip says why. A button that works just does its thing.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePhone } from "../phone";

/** What a tap here explains, if anything. */
export function tipFor(target: Element | null): string | undefined {
  const el = target?.closest("[title]");
  const tip = el?.getAttribute("title")?.trim();
  if (!el || !tip) return undefined;
  const control = target!.closest("button, a[href], input, select, textarea, summary, label");
  if (control && !control.matches(":disabled")) return undefined;
  return tip;
}

export function TapTips() {
  const phone = usePhone();
  const [tip, setTip] = useState<{ text: string; host: Element } | null>(null);
  useEffect(() => {
    if (!phone) return;
    let from: { x: number; y: number } | undefined;
    const down = (e: PointerEvent) => {
      from = { x: e.clientX, y: e.clientY };
      setTip(null);
    };
    const up = (e: PointerEvent) => {
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 10) return;
      from = undefined;
      const at = document.elementFromPoint(e.clientX, e.clientY);
      const text = tipFor(at);
      // Inside the dialog on top, or it would be under it.
      if (text && at) setTip({ text, host: at.closest("dialog") ?? document.body });
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
    };
  }, [phone]);
  if (!phone || !tip) return null;
  return createPortal(
    <div role="status" data-testid="tap-tip" className="pointer-events-none fixed inset-x-4 bottom-20 z-50 mx-auto max-w-md rounded-lg border border-line bg-raised px-4 py-3 text-sm text-fg shadow-xl wrap-anywhere">
      {tip.text}
    </div>,
    tip.host,
  );
}
