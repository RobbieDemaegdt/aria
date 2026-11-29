/**
 * The parts every Customize page is made of (D81): a section with an id the side menu, the search and links scroll to,
 * one card style, and the "Saved" or error line in the section you changed, not at the bottom of a long page.
 */
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { settingDomId } from "../settingsIndex";

/** The section Customize scrolled to, highlighted for a moment. */
export const HighlightedSection = createContext<string | null>(null);

interface StatusValue {
  owner: string | null;
  saved: string | null;
  error: string | null;
  savedTestId: string;
  activate(section: string): void;
}

const SectionStatus = createContext<StatusValue | null>(null);

function StatusLines({ saved, error, savedTestId }: { saved: string | null; error: string | null; savedTestId: string }) {
  return (
    <>
      {saved && (
        <div className="text-xs text-ok" data-testid={savedTestId} role="status">
          {saved}
        </div>
      )}
      {error && (
        <div className="text-xs text-bad" role="alert">
          {error}
        </div>
      )}
    </>
  );
}

/**
 * A page's "Saved" and error lines, shown in the section you last used (clicked, typed in or tabbed into). A message
 * that comes when no section was used yet stays at the bottom of the page, as before.
 */
export function SettingsStatus({ saved, error, savedTestId, children }: { saved: string | null; error: string | null; savedTestId: string; children: ReactNode }) {
  const active = useRef<string | null>(null);
  const [activeAtChange, setActiveAtChange] = useState<string | null>(null);
  const [shown, setShown] = useState<{ saved: string | null; error: string | null }>({ saved, error });
  // A new message belongs to the section in use when it came, even after you've moved on to another one.
  if (shown.saved !== saved || shown.error !== error) {
    setShown({ saved, error });
    if (saved || error) setActiveAtChange(active.current);
  }
  const value = useMemo<StatusValue>(
    () => ({
      owner: activeAtChange,
      saved,
      error,
      savedTestId,
      activate: (section) => {
        active.current = section;
      },
    }),
    [activeAtChange, saved, error, savedTestId],
  );
  return (
    <SectionStatus.Provider value={value}>
      {children}
      {activeAtChange === null && <StatusLines saved={saved} error={error} savedTestId={savedTestId} />}
    </SectionStatus.Provider>
  );
}

export const CARD = "rounded-lg border border-line bg-panel p-4";

/**
 * One section of a Customize page. `card={false}` for a section that holds cards of its own (the memory groups).
 * Its element's id is `setting-<id>`; `testId` keeps the section's own test id.
 */
export function SettingsSection({
  id,
  testId,
  className = "space-y-3",
  card = true,
  children,
}: {
  id: string;
  testId?: string;
  className?: string;
  card?: boolean;
  children: ReactNode;
}) {
  const status = useContext(SectionStatus);
  const highlighted = useContext(HighlightedSection) === id;
  const mine = status !== null && status.owner === id;
  return (
    <section
      id={settingDomId(id)}
      data-setting-section={id}
      data-testid={testId}
      data-highlighted={highlighted ? "true" : undefined}
      onPointerDownCapture={() => status?.activate(id)}
      onFocusCapture={() => status?.activate(id)}
      className={`scroll-mt-4 rounded-lg transition-shadow duration-700 ${card ? CARD : ""} ${highlighted ? "ring-2 ring-accent" : ""} ${className}`}
    >
      {children}
      {mine && <StatusLines saved={status.saved} error={status.error} savedTestId={status.savedTestId} />}
    </section>
  );
}
