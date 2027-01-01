// Pieces of the phone layout (docs/lan-access-plan.md, "On a phone") that other screens and the cards use too.
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBackLayer, usePhone } from "../phone";
import { Button } from "./CardParts";

/** Little height: a phone on its side, or with its keyboard up. Then the whole screen scrolls, not a strip in its middle. */
const SHORT = {
  screen: "[@media(max-height:499.98px)]:h-auto",
  header: "[@media(max-height:499.98px)]:sticky [@media(max-height:499.98px)]:top-0 [@media(max-height:499.98px)]:z-10",
  body: "[@media(max-height:499.98px)]:overflow-visible",
};

/** The arrow at the start of a phone screen's header. */
export function BackButton({ label, onClick, testId }: { label: string; onClick: () => void; testId?: string }) {
  return (
    <button type="button" aria-label={label} data-testid={testId} onClick={onClick} className="-ml-2 inline-flex shrink-0 items-center justify-center rounded-lg text-muted active:bg-raised">
      <ArrowLeft className="h-5 w-5" />
    </button>
  );
}

/**
 * Something that takes the phone's whole screen until you go back: with the arrow, Escape or the phone's back gesture. A
 * real dialog, so what's under it is out of reach meanwhile.
 */
export function FullScreen({ title, onClose, children, footer, testId }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; testId: string }) {
  const element = useRef<HTMLDialogElement>(null);
  useBackLayer(true, onClose);
  useEffect(() => {
    if (element.current && !element.current.open) element.current.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={element}
      data-testid={testId}
      aria-labelledby={`${testId}-title`}
      className="m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-canvas p-0 text-fg"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className={`flex h-full flex-col pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] ${SHORT.screen}`}>
        <header className={`flex min-h-14 shrink-0 items-center gap-1 border-b border-line bg-canvas px-4 py-1.5 ${SHORT.header}`}>
          <BackButton label="Back" testId={`${testId}-back`} onClick={onClose} />
          <div id={`${testId}-title`} className="line-clamp-2 min-w-0 flex-1 wrap-anywhere font-semibold">
            {title}
          </div>
        </header>
        <div className={`min-h-0 flex-1 overflow-y-auto p-4 ${SHORT.body}`}>{children}</div>
        {footer && <div className="shrink-0 border-t border-line bg-panel px-4 pb-3 pt-1">{footer}</div>}
      </div>
    </dialog>,
    document.body,
  );
}

/** A form that opens in its place in the window, and as a screen of its own on a phone. */
export function FormScreen({ title, onClose, children, testId }: { title: ReactNode; onClose: () => void; children: ReactNode; testId: string }) {
  if (!usePhone()) return children;
  return (
    <FullScreen title={title} onClose={onClose} testId={testId}>
      {children}
    </FullScreen>
  );
}

/** More than a card on a phone can show at once: what you decide on is then read on a screen of its own. */
export const isLongRead = (text: string): boolean => text.length > 400 || text.split("\n").length > 8;

/**
 * On a phone, for a decision about a long text: the start of it and a button to read it all, in place of the buttons that
 * decide. Those are at the end of that screen (`footer`), so you don't approve what you haven't been shown.
 */
export function useReadFirst(text: string): boolean {
  return usePhone() && isLongRead(text);
}

export function ReadFirstButton({ onClick, testId, children = "Read it all, then decide" }: { onClick: () => void; testId: string; children?: ReactNode }) {
  return (
    <div className="mt-2 flex flex-col">
      <Button testId={testId} primary onClick={onClick}>
        {children}
      </Button>
    </div>
  );
}
