/** Picks one of the PC's folders on another device, where the PC's own dialog can't open. */
import type { PcFolders } from "@aria/protocol";
import { CornerLeftUp, Folder, FolderGit2, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { FullScreen } from "../components/PhoneParts";
import { say } from "../pc";

export function FolderDialog({ title, list, close }: { title: string; list: (path?: string) => Promise<PcFolders>; close: (folder: string | undefined) => void }) {
  const [at, setAt] = useState<PcFolders | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);
  const open = useCallback(
    async (path?: string) => {
      const mine = ++asked.current;
      setError(null);
      try {
        const next = await list(path);
        // A second tap while the first was on its way: the last one counts.
        if (asked.current === mine) setAt(next);
      } catch (e) {
        if (asked.current === mine) setError(e instanceof Error ? e.message : String(e));
      }
    },
    [list],
  );
  useEffect(() => void open(), [open]);
  const row = "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-raised active:bg-raised";
  return (
    <FullScreen
      testId="folder-screen"
      title={title}
      onClose={() => close(undefined)}
      footer={
        <button type="button" data-testid="folder-choose" disabled={!at?.path} onClick={() => close(at?.path)} className="mt-2 w-full rounded-lg bg-accent px-4 py-2.5 font-medium text-white disabled:opacity-40">
          {at?.path ? "Use this folder" : "Open a folder first"}
        </button>
      }
    >
      <p className="mb-2 text-xs text-muted wrap-anywhere" data-testid="folder-path">
        {at?.path ?? say("The folders of your PC")}
      </p>
      {error && (
        <p className="mb-2 text-sm text-bad" data-testid="folder-error">
          {error}
        </p>
      )}
      {!at && !error && <LoaderCircle className="h-5 w-5 animate-spin text-muted" />}
      <ul>
        {at?.path && (
          <li>
            <button type="button" data-testid="folder-up" onClick={() => void open(at.parent)} className={row}>
              <CornerLeftUp className="h-5 w-5 shrink-0 text-muted" /> Up
            </button>
          </li>
        )}
        {at?.folders.map((folder) => (
          <li key={folder.path}>
            <button type="button" data-testid="folder-open" onClick={() => void open(folder.path)} className={row}>
              {folder.repo ? <FolderGit2 className="h-5 w-5 shrink-0 text-accent" /> : <Folder className="h-5 w-5 shrink-0 text-muted" />}
              <span className="min-w-0 wrap-anywhere">{folder.name}</span>
              {folder.repo && <span className="ml-auto shrink-0 text-xs text-muted">Git repository</span>}
            </button>
          </li>
        ))}
        {at && at.folders.length === 0 && <li className="px-2 py-2 text-sm text-muted">No folders in here.</li>}
      </ul>
    </FullScreen>
  );
}
