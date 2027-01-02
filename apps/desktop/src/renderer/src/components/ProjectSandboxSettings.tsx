import { SANDBOX_PROFILE_LABELS, SANDBOX_PROFILE_OPENS, SANDBOX_PROFILES, type SandboxProfile } from "@aria/protocol";
import { Plug, ShieldOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useAria } from "../store";
import { SettingsSection } from "./Settings";
import { isServer } from "../pc";

type Choice = SandboxProfile | "default";

const looser = (a: SandboxProfile, b: SandboxProfile) => SANDBOX_PROFILES.indexOf(a) > SANDBOX_PROFILES.indexOf(b);

/**
 * Customize › Permissions › Sandbox per project (docs/sandbox-access-plan.md, C1 and C2): a project's own sandbox
 * setting, and hosts and paths for its tasks only. A looser setting than the project has asks first, with what it opens.
 */
export function ProjectSandboxSettings({ busy, run }: { busy: boolean; run: (action: () => Promise<boolean>, done: string) => Promise<void> }) {
  const allProjects = useAria((s) => s.projects);
  const sandbox = useAria((s) => s.policy.sandbox);
  const setProjectSandbox = useAria((s) => s.setProjectSandbox);
  const projects = allProjects.filter((p) => !p.hidden);
  const own = (sandbox.projects ?? []).filter((o) => projects.some((p) => p.id === o.repoId));
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const repoId = picked !== undefined && projects.some((p) => p.id === picked) ? picked : (own[0]?.repoId ?? projects[0]?.id);
  const project = projects.find((p) => p.id === repoId);
  const mine = own.find((o) => o.repoId === repoId);
  const fallback: SandboxProfile = sandbox.enabled ? "workspace" : "off";
  const current = mine?.profile ?? fallback;
  const [confirming, setConfirming] = useState<Choice | null>(null);
  const savedHosts = (mine?.allowedHosts ?? []).join("\n");
  const savedPaths = (mine?.allowedPaths ?? []).join("\n");
  const [hosts, setHosts] = useState(savedHosts);
  const [paths, setPaths] = useState(savedPaths);
  useEffect(() => setHosts(savedHosts), [savedHosts, repoId]);
  useEffect(() => setPaths(savedPaths), [savedPaths, repoId]);
  useEffect(() => setConfirming(null), [repoId]);

  const hostList = hosts
    .split(/[\s,]+/)
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const pathList = paths
    .split(/[\r\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const changed = hostList.join("\n") !== savedHosts || pathList.join("\n") !== savedPaths;
  const field = "rounded-md border border-line bg-canvas px-2 py-1 text-sm outline-none focus:border-accent";
  const profileOf = (choice: Choice): SandboxProfile => (choice === "default" ? fallback : choice);

  const apply = (choice: Choice, confirm: boolean) => {
    if (!project) return;
    setConfirming(null);
    void run(
      () => setProjectSandbox({ repoId: project.id, profile: choice === "default" ? null : choice, ...(confirm ? { confirm: true } : {}) }),
      `Saved: ${project.name}'s tasks get ${SANDBOX_PROFILE_LABELS[profileOf(choice)]} when they start or continue from now on.`,
    );
  };
  const choose = (choice: Choice) => {
    if (profileOf(choice) === current && (choice === "default") === !mine?.profile) return;
    if (looser(profileOf(choice), current)) setConfirming(choice);
    else apply(choice, false);
  };

  return (
    <SettingsSection id="project-sandbox" testId="project-sandbox-settings" className="space-y-3">
      <div>
        <div className="font-medium">Sandbox per project</div>
        <div className="text-xs text-muted">
          A project follows <b>Run tasks in the sandbox</b> above (<b>Workspace</b> by default) unless you choose otherwise here. <b>Workspace</b> confines writes to
          the worktree while opening local dev tools, caches and network; <b>Strict</b> restricts outbound network to allowed registries/hosts; <b>Off</b> runs tasks
          without the sandbox, and your rules below still decide each command.
        </div>
        {sandbox.rollout?.projectSandbox === false && (
          <div className="mt-1 text-xs text-warn" data-testid="project-sandbox-paused">
            Sandbox per project is off under <b>Rolling out</b> below: every project follows Run tasks in the sandbox. What you set here is kept for when you turn it
            back on.
          </div>
        )}
        {!sandbox.supported && (
          <div className="mt-1 text-xs text-warn" data-testid="project-sandbox-unsupported">
            {isServer() ? "The server can't run the sandbox, so no task runs whatever you choose here." : "This PC can't run the sandbox, so tasks run without it whatever you choose here."}
          </div>
        )}
      </div>
      {!project ? (
        <div className="text-xs text-muted">No projects yet.</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Project"
              data-testid="project-sandbox-project"
              className={field}
              value={project.id}
              onChange={(e) => setPicked(Number(e.target.value))}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              aria-label={`Sandbox for ${project.name}`}
              data-testid="project-sandbox-profile"
              className={field}
              disabled={busy}
              value={confirming ?? mine?.profile ?? "default"}
              onChange={(e) => choose(e.target.value as Choice)}
            >
              <option value="default">Default: {SANDBOX_PROFILE_LABELS[fallback]}</option>
              {SANDBOX_PROFILES.map((p) => (
                <option key={p} value={p}>
                  {SANDBOX_PROFILE_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
          {confirming ? (
            <div className="rounded-md border border-warn/40 bg-canvas p-2 text-xs text-muted" data-testid="project-sandbox-confirm">
              <b className="text-fg">
                {SANDBOX_PROFILE_LABELS[profileOf(confirming)]} for {project.name}:
              </b>{" "}
              {SANDBOX_PROFILE_OPENS[profileOf(confirming)]}
              <div className="mt-2 flex gap-1.5">
                <button
                  data-testid="project-sandbox-confirm-button"
                  disabled={busy}
                  onClick={() => apply(confirming, true)}
                  className="rounded-md bg-accent px-3 py-1 text-xs text-white disabled:opacity-40"
                >
                  {profileOf(confirming) === "off" ? "Turn the sandbox off" : "Use Workspace sandbox"}
                </button>
                <button onClick={() => setConfirming(null)} className="rounded-md border border-line px-3 py-1 text-xs text-muted hover:text-fg">
                  Back
                </button>
              </div>
            </div>
          ) : (
            mine?.profile !== undefined && (
              <div className={`text-xs ${current === "off" ? "text-warn" : "text-muted"}`} data-testid="project-sandbox-opens">
                {SANDBOX_PROFILE_OPENS[current]}
              </div>
            )
          )}
          <label className="block space-y-1">
            <span className="text-xs text-muted">Hosts for {project.name}'s tasks only (one per line)</span>
            <textarea data-testid="project-sandbox-hosts" rows={2} className={`${field} w-full resize-y font-mono text-xs`} value={hosts} onChange={(e) => setHosts(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted">Folders or files {project.name}'s tasks may read (one per line)</span>
            <textarea data-testid="project-sandbox-paths" rows={2} className={`${field} w-full resize-y font-mono text-xs`} value={paths} onChange={(e) => setPaths(e.target.value)} />
          </label>
          <button
            data-testid="project-sandbox-save"
            disabled={busy || !changed}
            onClick={() =>
              void run(
                () => setProjectSandbox({ repoId: project.id, allowedHosts: hostList, allowedPaths: pathList }),
                `Saved ${project.name}'s hosts and paths. Applies to its tasks that start or continue from now on.`,
              )
            }
            className="rounded-md bg-accent px-3 py-1 text-sm text-white disabled:opacity-40"
          >
            Save hosts and paths
          </button>
          {own.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted" data-testid="project-sandbox-own">
              <span>Projects with their own:</span>
              {own.map((o) => {
                const name = projects.find((p) => p.id === o.repoId)?.name ?? `#${o.repoId}`;
                const extras = o.allowedHosts.length + o.allowedPaths.length;
                return (
                  <button
                    key={o.repoId}
                    onClick={() => setPicked(o.repoId)}
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-px hover:text-fg ${o.repoId === repoId ? "border-accent text-fg" : "border-line"}`}
                  >
                    {o.profile === "off" && <ShieldOff className="h-3 w-3 text-warn" />}
                    {o.profile === "workspace" && <Plug className="h-3 w-3" />}
                    {name}
                    {o.profile ? `: ${SANDBOX_PROFILE_LABELS[o.profile]}` : ""}
                    {extras > 0 ? ` (+${extras})` : ""}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </SettingsSection>
  );
}
