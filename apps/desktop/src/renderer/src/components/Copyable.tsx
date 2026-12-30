/** A line you take somewhere else: a command to run on the server, or a folder there (docs/linux-plan.md, Phase G). */
import { Check, Copy, FolderOpen } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "./CardParts";

/** Selects it and copies that: it needs no permission, and where the browser refuses it's selected at least. */
function copy(element: HTMLElement | null): boolean {
  const selection = window.getSelection();
  if (!element || !selection) return false;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
  return document.execCommand("copy");
}

export function Copyable({ text, testId }: { text: string; testId: string }) {
  const box = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-xs">
      <code ref={box} data-testid={testId} className="min-w-0 select-all rounded border border-line bg-canvas px-2 py-1 font-mono text-fg wrap-anywhere">
        {text}
      </code>
      <Button testId={`${testId}-copy`} title="Copy" onClick={() => setCopied(copy(box.current))}>
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? "Copied" : "Copy"}
      </Button>
    </span>
  );
}

/** A server can't open a folder for you, so it says where it is. */
export function WhereItIs({ children, find, testId }: { children: ReactNode; find: () => Promise<string | undefined> | undefined; testId: string }) {
  const [folder, setFolder] = useState<string>();
  if (folder !== undefined) return <Copyable text={folder} testId={`${testId}-path`} />;
  return (
    <Button testId={testId} onClick={() => void find()?.then(setFolder)}>
      <FolderOpen className="h-3 w-3" /> {children}
    </Button>
  );
}
