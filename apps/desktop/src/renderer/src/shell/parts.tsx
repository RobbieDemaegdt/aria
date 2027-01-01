/** What the app's own screens share. */
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { tell } from "./state";

export const FIELD = "block w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-fg outline-none focus:border-accent";

/** One of the app's own screens, in the place of an ARIA's. */
export function Screen({ title, testId, close, children }: { title: string; testId: string; close: boolean; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-canvas" data-testid={testId}>
      <div className="mx-auto max-w-2xl space-y-5 p-6 text-sm">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">{title}</h1>
          {close && (
            <button type="button" aria-label="Close" title="Close (Esc)" data-testid={`${testId}-close`} onClick={() => tell({ do: "panel" })} className="rounded p-1 text-muted hover:bg-raised hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          )}
        </header>
        {children}
      </div>
    </div>
  );
}

export const Card = ({ title, testId, children }: { title: string; testId?: string; children: ReactNode }) => (
  <section className="space-y-2 rounded-lg border border-line bg-panel p-4" data-testid={testId}>
    <h2 className="font-medium">{title}</h2>
    {children}
  </section>
);

export const Wrong = ({ error, testId }: { error: string | null | undefined; testId: string }) =>
  error ? (
    <p role="alert" className="text-xs text-bad wrap-anywhere" data-testid={testId}>
      {error}
    </p>
  ) : null;
