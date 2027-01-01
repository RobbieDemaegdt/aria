/** Open in VS Code: at the PC ARIA opens it there. For a task on a server it's VS Code on your laptop, over SSH. */
import { editorLink, isSshName, type AppEdition, type Task } from "@aria/protocol";
import { Code } from "lucide-react";
import { useState, type ReactNode } from "react";
import { isServer, onThePc } from "../pc";
import { useAria } from "../store";
import { useDeviceKind } from "../web/deviceKind";
import { inApp } from "../web/in-app";
import { setSshName, useSshName } from "../web/ssh";
import { Button } from "./CardParts";
import { FullScreen } from "./PhoneParts";

/** The README of what this ARIA was made from. */
const help = (edition: AppEdition) => `https://github.com/RobbieDemaegdt/aria/blob/${edition === "preview" ? "preview" : "main"}/README.md#a-tasks-folder-in-vs-code`;

/** Whether VS Code can be on this device: not on a phone or a tablet. */
function useHasEditor(): boolean {
  const kind = useDeviceKind();
  return kind !== "android" && kind !== "samsung" && kind !== "ios";
}

export function OpenInEditor({ task, testId, className, role, icon, done }: { task: Task; testId: string; className: string; role?: "menuitem"; icon: string; done?: () => void }) {
  const openInEditor = useAria((s) => s.openInEditor);
  const name = useSshName();
  const hasEditor = useHasEditor();
  if (!task.worktreePath || (isServer() && !hasEditor)) return null;
  const label: ReactNode = (
    <>
      <Code className={icon} /> Open in VS Code{isServer() ? "" : onThePc()}
    </>
  );
  const app = inApp();
  if (isServer() && name && !app) {
    return (
      <a role={role} data-testid={testId} href={editorLink(name, task.worktreePath)} onClick={done} className={className} title={`${task.worktreePath} on ${name}`}>
        {label}
      </a>
    );
  }
  const open = async () => {
    // The app has its own name for this ARIA, and asks for it when it hasn't.
    if (isServer() && app) app.say({ say: "folder", path: task.worktreePath! });
    else if (isServer()) useAria.setState({ askingSshName: true });
    else await openInEditor(task.id);
    done?.();
  };
  return (
    <button type="button" role={role} data-testid={testId} onClick={() => void open()} className={className} title={task.worktreePath}>
      {label}
    </button>
  );
}

function SshNameForm({ saved }: { saved?: () => void }) {
  const kept = useSshName();
  const edition = useAria((s) => s.appEdition);
  // ARIA's own user there, which alone can read the folder, at the address you're at now.
  const likely = `${document.documentElement.dataset.server ?? "aria"}@${location.hostname}`;
  const [name, setName] = useState(kept ?? (isSshName(likely) ? likely : ""));
  const fits = isSshName(name.trim());
  return (
    <form
      className="space-y-2 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (!fits) return;
        setSshName(name.trim());
        saved?.();
      }}
    >
      <label className="block font-medium text-fg">
        What SSH calls the server on this device
        <input
          data-testid="ssh-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="aria@my-server"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="mt-1 block w-full rounded border border-line bg-canvas px-2.5 py-1.5 font-mono text-fg outline-none focus:border-accent"
        />
      </label>
      <p className="text-muted">
        Only the user ARIA runs as can read a task&apos;s folder, so it has to sign in as that one.{" "}
        <a href={help(edition)} target="_blank" rel="noopener noreferrer" className="underline">
          How to set that up
        </a>
      </p>
      <div className="flex gap-2">
        <Button testId="ssh-name-save" type="submit" primary disabled={!fits || name.trim() === kept}>
          Save
        </Button>
        {kept && !saved && (
          <Button testId="ssh-name-forget" onClick={() => setSshName("")}>
            Forget it
          </Button>
        )}
      </div>
    </form>
  );
}

/** Asked the first time you open a task's folder on this device. Then the button is a link, which your next click opens. */
export function AskSshName() {
  const asking = useAria((s) => s.askingSshName);
  if (!asking) return null;
  const close = () => useAria.setState({ askingSshName: false });
  return (
    <FullScreen testId="ssh-name-screen" title="VS Code over SSH" onClose={close}>
      <div className="mx-auto max-w-md space-y-3">
        <p className="text-sm">The task&apos;s folder is on the server. VS Code on this device opens it over SSH. You say once how to get there, and then click Open in VS Code again.</p>
        <SshNameForm saved={close} />
      </div>
    </FullScreen>
  );
}

/** The same in Customize › General › Devices, to change it. */
export function EditorSetting() {
  if (!useHasEditor()) return null;
  return (
    <details className="text-sm" data-testid="editor-setting">
      <summary className="cursor-pointer font-medium">VS Code on this device</summary>
      <div className="pt-2">
        <SshNameForm />
      </div>
    </details>
  );
}
