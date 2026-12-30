/** The app's first start: what this computer is for. Nothing of ARIA runs, and nothing is kept, until you chose. */
import type { AppShellState } from "@aria/protocol";
import { Laptop, Server, SquareStack } from "lucide-react";
import type { ReactNode } from "react";
import { tell } from "./state";

export const FirstStart = ({ app }: { app: AppShellState }) => (
  <div className="flex h-full items-center justify-center overflow-y-auto p-6" data-testid="first-start">
    <div className="w-full max-w-lg space-y-4">
      <h1 className="text-xl font-semibold">{app.productName}</h1>
      <p className="text-sm text-muted">Where does your ARIA run? You can change this later, in the app&apos;s settings.</p>
      <Choice what="here" title="On this computer" icon={<Laptop className="h-5 w-5" />}>
        Its tasks work in your projects here. It needs GitHub Copilot and git on this computer.
      </Choice>
      <Choice what="elsewhere" title="On another computer" icon={<Server className="h-5 w-5" />}>
        On your server, or on another PC. This app opens it, shows what needs you, and nothing else runs here.
        {app.service && ` ARIA runs as a service on this computer (${app.service.command}): choose this one to open it.`}
      </Choice>
      <Choice what="both" title="Both" icon={<SquareStack className="h-5 w-5" />}>
        One here and one or more elsewhere, next to each other in this window.
      </Choice>
    </div>
  </div>
);

const Choice = ({ what, title, icon, children }: { what: "here" | "elsewhere" | "both"; title: string; icon: ReactNode; children: ReactNode }) => (
  <button type="button" data-testid={`first-${what}`} onClick={() => tell({ do: "choose", what })} className="flex w-full items-start gap-3 rounded-lg border border-line bg-panel p-4 text-left hover:border-accent">
    <span className="pt-0.5 text-accent">{icon}</span>
    <span className="space-y-1">
      <span className="block font-medium">{title}</span>
      <span className="block text-xs text-muted">{children}</span>
    </span>
  </button>
);
