/**
 * Customize › Plugins & skills (D81, PLAN.md §4.13): plugin marketplaces and their catalogs, the installed plugins and
 * plugin folders, and the agents and skills sessions can use. They were at the bottom of Integrations.
 */
import type { MarketplaceCatalogPlugin } from "@aria/protocol";
import { ChevronDown, ChevronRight, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { useAria } from "../store";
import { SettingsSection } from "./Settings";

const button = "inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-muted hover:border-accent hover:text-fg disabled:opacity-40";
const field = "rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function MarketplacesAndPluginsSection() {
  const integrations = useAria((s) => s.integrations);
  const addMarketplace = useAria((s) => s.addMarketplace);
  const removeMarketplace = useAria((s) => s.removeMarketplace);
  const browseMarketplace = useAria((s) => s.browseMarketplace);
  const refreshMarketplaces = useAria((s) => s.refreshMarketplaces);
  const installPlugin = useAria((s) => s.installPlugin);
  const uninstallPlugin = useAria((s) => s.uninstallPlugin);
  const updatePlugin = useAria((s) => s.updatePlugin);
  const setPluginEnabled = useAria((s) => s.setPluginEnabled);
  const addPluginDirectory = useAria((s) => s.addPluginDirectory);
  const removePluginDirectory = useAria((s) => s.removePluginDirectory);

  const [mpSource, setMpSource] = useState("");
  const [mpBusy, setMpBusy] = useState(false);
  const [mpStatus, setMpStatus] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [browsed, setBrowsed] = useState<Record<string, MarketplaceCatalogPlugin[]>>({});
  const [browsing, setBrowsing] = useState<Record<string, boolean>>({});
  const [openMp, setOpenMp] = useState<Record<string, boolean>>({});
  const [forceRemoveMp, setForceRemoveMp] = useState<{ name: string; deps: string[] } | null>(null);

  const [pluginSpec, setPluginSpec] = useState("");
  const [pluginDirInput, setPluginDirInput] = useState("");
  const [pluginBusy, setPluginBusy] = useState(false);
  const [pluginStatus, setPluginStatus] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const marketplaces = integrations.marketplaces ?? [];
  const plugins = integrations.plugins ?? [];
  const pluginDirs = integrations.pluginDirectories ?? [];

  const handleAddMarketplace = async () => {
    const src = mpSource.trim();
    if (!src) return;
    setMpBusy(true);
    setMpStatus(null);
    const res = await addMarketplace(src);
    setMpBusy(false);
    if (res.error) {
      setMpStatus({ tone: "bad", text: res.error });
      return;
    }
    setMpSource("");
    setMpStatus({ tone: "ok", text: `Added marketplace “${res.name ?? src}”.` });
  };

  const handleBrowse = async (name: string) => {
    const nextOpen = !openMp[name];
    setOpenMp((prev) => ({ ...prev, [name]: nextOpen }));
    if (!nextOpen || browsed[name]) return;
    setBrowsing((prev) => ({ ...prev, [name]: true }));
    const res = await browseMarketplace(name);
    setBrowsing((prev) => ({ ...prev, [name]: false }));
    if (res.error) {
      setMpStatus({ tone: "bad", text: res.error });
      return;
    }
    setBrowsed((prev) => ({ ...prev, [name]: res.plugins ?? [] }));
  };

  const handleRemoveMarketplace = async (name: string, force?: boolean) => {
    setMpBusy(true);
    setMpStatus(null);
    const res = await removeMarketplace(name, force);
    setMpBusy(false);
    if (res.error) {
      setMpStatus({ tone: "bad", text: res.error });
      return;
    }
    if (!res.removed && res.dependentPlugins?.length) {
      setForceRemoveMp({ name, deps: res.dependentPlugins });
      return;
    }
    setForceRemoveMp(null);
    setMpStatus({ tone: "ok", text: `Removed marketplace “${name}”.` });
  };

  const handleInstallPlugin = async (spec: string) => {
    const clean = spec.trim();
    if (!clean) return;
    setPluginBusy(true);
    setPluginStatus(null);
    const res = await installPlugin(clean);
    setPluginBusy(false);
    if (res.error) {
      setPluginStatus({ tone: "bad", text: res.error });
      return;
    }
    if (spec === pluginSpec) setPluginSpec("");
    const extra = res.postInstallMessage ? ` ${res.postInstallMessage}` : "";
    setPluginStatus({
      tone: "ok",
      text: `Installed plugin “${res.plugin?.name ?? clean}” (${plural(res.skillsInstalled ?? 0, "skill")} discovered).${extra}`,
    });
  };

  const handleUpdatePlugin = async (name?: string) => {
    setPluginBusy(true);
    setPluginStatus(null);
    const res = await updatePlugin(name);
    setPluginBusy(false);
    if (res.error) {
      setPluginStatus({ tone: "bad", text: res.error });
      return;
    }
    setPluginStatus({ tone: "ok", text: res.message ?? "Updated plugins." });
  };

  return (
    <div className="space-y-5">
      <SettingsSection id="marketplaces" testId="integrations-marketplaces" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-medium">Plugin marketplaces</div>
            <div className="text-xs text-muted">
              Register marketplaces (GitHub `owner/repo`, URL, or local path) and browse their catalogs to install agent plugins.
            </div>
          </div>
          <button
            data-testid="marketplace-refresh-all"
            className={button}
            disabled={mpBusy || !integrations.runtimeUp}
            onClick={async () => {
              setMpBusy(true);
              const err = await refreshMarketplaces();
              setMpBusy(false);
              setMpStatus(err ? { tone: "bad", text: err } : { tone: "ok", text: "Refreshed marketplace catalogs." });
            }}
          >
            <RefreshCw className="h-3 w-3" /> Refresh catalogs
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            data-testid="marketplace-add-input"
            className={`${field} w-72`}
            placeholder="e.g. microsoft/work-iq or owner/repo"
            value={mpSource}
            onChange={(e) => setMpSource(e.target.value)}
          />
          <button
            data-testid="marketplace-add-btn"
            className={button}
            disabled={mpBusy || !mpSource.trim() || !integrations.runtimeUp}
            onClick={() => void handleAddMarketplace()}
          >
            <Plus className="h-3 w-3" /> Add marketplace
          </button>
        </div>

        {mpStatus && (
          <div className={`text-xs ${mpStatus.tone === "ok" ? "text-ok" : "text-bad"}`} data-testid="marketplace-status">
            {mpStatus.text}
          </div>
        )}

        {forceRemoveMp && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-warn/50 bg-warn/5 p-2 text-xs" data-testid="marketplace-force-remove">
            <span className="text-warn">
              Marketplace “{forceRemoveMp.name}” has installed plugins ({forceRemoveMp.deps.join(", ")}). Remove it and uninstall them?
            </span>
            <button
              data-testid="marketplace-force-confirm"
              className={`${button} border-bad/60 text-bad`}
              onClick={() => void handleRemoveMarketplace(forceRemoveMp.name, true)}
            >
              Remove marketplace &amp; plugins
            </button>
            <button className={button} onClick={() => setForceRemoveMp(null)}>
              Cancel
            </button>
          </div>
        )}

        {marketplaces.length === 0 ? (
          <div className="text-xs text-muted">No marketplaces registered yet.</div>
        ) : (
          <div className="space-y-1.5">
            {marketplaces.map((mp) => {
              const isOpen = Boolean(openMp[mp.name]);
              const catalog = browsed[mp.name] ?? [];
              return (
                <div key={mp.name} className="space-y-1.5 border-t border-line/60 pt-2 text-xs" data-testid="marketplace-row" data-marketplace={mp.name}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{mp.name}</span>
                    <span className="text-muted">{mp.source}</span>
                    {mp.isDefault && <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-muted">default</span>}
                    {mp.managed && <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-muted">managed</span>}
                    <div className="ml-auto flex items-center gap-1.5">
                      <button
                        data-testid="marketplace-browse"
                        className={button}
                        disabled={!integrations.runtimeUp}
                        onClick={() => void handleBrowse(mp.name)}
                      >
                        {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />} Browse plugins
                      </button>
                      {!mp.isDefault && !mp.managed && (
                        <button
                          data-testid="marketplace-remove"
                          className={`${button} text-bad hover:border-bad`}
                          disabled={mpBusy || !integrations.runtimeUp}
                          onClick={() => void handleRemoveMarketplace(mp.name)}
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </button>
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <div className="ml-4 space-y-1 rounded border border-line bg-canvas p-2.5" data-testid="marketplace-catalog">
                      {browsing[mp.name] ? (
                        <div className="text-muted">Loading marketplace catalog…</div>
                      ) : catalog.length === 0 ? (
                        <div className="text-muted">No plugins listed in this marketplace.</div>
                      ) : (
                        catalog.map((item) => {
                          const alreadyInstalled = plugins.some((p) => p.name === item.name && p.marketplace === mp.name);
                          return (
                            <div key={item.name} className="flex flex-wrap items-center justify-between gap-2 border-t border-line/40 py-1 first:border-t-0" data-testid="marketplace-catalog-item" data-plugin={item.name}>
                              <div>
                                <span className="font-mono font-medium">{item.name}</span>
                                {item.description && <span className="ml-2 text-muted">{item.description}</span>}
                              </div>
                              <button
                                data-testid="marketplace-install-plugin"
                                className={button}
                                disabled={pluginBusy || alreadyInstalled || !integrations.runtimeUp}
                                onClick={() => void handleInstallPlugin(`${item.name}@${mp.name}`)}
                              >
                                {alreadyInstalled ? "Installed" : "Install"}
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SettingsSection>

      <SettingsSection id="installed-plugins" testId="integrations-plugins" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-medium">Installed agent plugins</div>
            <div className="text-xs text-muted">
              Plugins can bundle custom agents, skills (`SKILL.md`), and MCP servers.
            </div>
          </div>
          {plugins.length > 0 && (
            <button
              data-testid="plugin-update-all"
              className={button}
              disabled={pluginBusy || !integrations.runtimeUp}
              onClick={() => void handleUpdatePlugin()}
            >
              <RefreshCw className="h-3 w-3" /> Update all
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            data-testid="plugin-install-input"
            className={`${field} w-72`}
            placeholder="plugin@marketplace, owner/repo, or path"
            value={pluginSpec}
            onChange={(e) => setPluginSpec(e.target.value)}
          />
          <button
            data-testid="plugin-install-btn"
            className={button}
            disabled={pluginBusy || !pluginSpec.trim() || !integrations.runtimeUp}
            onClick={() => void handleInstallPlugin(pluginSpec)}
          >
            <Plus className="h-3 w-3" /> Install plugin
          </button>
        </div>

        {pluginStatus && (
          <div className={`text-xs ${pluginStatus.tone === "ok" ? "text-ok" : "text-bad"}`} data-testid="plugin-status">
            {pluginStatus.text}
          </div>
        )}

        {plugins.length === 0 ? (
          <div className="text-xs text-muted">No plugins installed yet.</div>
        ) : (
          <div className="space-y-1.5">
            {plugins.map((p) => {
              const key = `${p.name}@${p.marketplace || p.directSourceId || "local"}`;
              const spec = p.marketplace ? `${p.name}@${p.marketplace}` : p.name;
              return (
                <div key={key} className="flex flex-wrap items-center gap-2 border-t border-line/60 py-1.5 text-xs" data-testid="plugin-row" data-plugin={p.name}>
                  <span className="text-sm font-medium">{p.name}</span>
                  {p.marketplace && <span className="font-mono text-muted">@{p.marketplace}</span>}
                  {p.version && <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted">v{p.version}</span>}
                  <span className={p.enabled ? "text-ok" : "text-muted"} data-testid="plugin-enabled-state">
                    {p.enabled ? "enabled" : "disabled"}
                  </span>
                  {p.installedFrom && <span className="truncate font-mono text-[11px] text-muted" title={p.installedFrom}>{p.installedFrom}</span>}
                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      data-testid="plugin-toggle"
                      className={button}
                      disabled={pluginBusy || !integrations.runtimeUp}
                      onClick={async () => {
                        const err = await setPluginEnabled(spec, !p.enabled);
                        if (err) setPluginStatus({ tone: "bad", text: err });
                      }}
                    >
                      {p.enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      data-testid="plugin-update"
                      className={button}
                      disabled={pluginBusy || !integrations.runtimeUp}
                      onClick={() => void handleUpdatePlugin(spec)}
                    >
                      Update
                    </button>
                    <button
                      data-testid="plugin-uninstall"
                      className={`${button} text-bad hover:border-bad`}
                      disabled={pluginBusy || !integrations.runtimeUp}
                      onClick={async () => {
                        setPluginBusy(true);
                        const err = await uninstallPlugin(spec, p.directSourceId);
                        setPluginBusy(false);
                        setPluginStatus(err ? { tone: "bad", text: err } : { tone: "ok", text: `Uninstalled plugin “${p.name}”.` });
                      }}
                    >
                      <Trash2 className="h-3 w-3" /> Uninstall
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="border-t border-line/60 pt-2.5 text-xs">
          <div className="mb-1.5 font-medium text-muted">Local plugin directories</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              data-testid="plugin-dir-input"
              className={`${field} w-72`}
              placeholder="Absolute path to a local plugin directory"
              value={pluginDirInput}
              onChange={(e) => setPluginDirInput(e.target.value)}
            />
            <button
              data-testid="plugin-dir-add"
              className={button}
              disabled={!pluginDirInput.trim()}
              onClick={async () => {
                const err = await addPluginDirectory(pluginDirInput.trim());
                if (err) setPluginStatus({ tone: "bad", text: err });
                else setPluginDirInput("");
              }}
            >
              <Plus className="h-3 w-3" /> Add folder
            </button>
          </div>
          {pluginDirs.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {pluginDirs.map((dir) => (
                <span key={dir} className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px]" data-testid="plugin-dir-chip">
                  {dir}
                  <button
                    data-testid="plugin-dir-remove"
                    className="text-muted hover:text-bad"
                    title="Remove folder"
                    onClick={() => void removePluginDirectory(dir)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </SettingsSection>
    </div>
  );
}

function AgentsAndSkillsSection() {
  const integrations = useAria((s) => s.integrations);
  const openNewSession = useAria((s) => s.openNewSession);
  const setSkillEnabled = useAria((s) => s.setSkillEnabled);
  const addSkillDirectory = useAria((s) => s.addSkillDirectory);
  const removeSkillDirectory = useAria((s) => s.removeSkillDirectory);
  const addAgentDirectory = useAria((s) => s.addAgentDirectory);
  const removeAgentDirectory = useAria((s) => s.removeAgentDirectory);

  const [agentFilter, setAgentFilter] = useState("");
  const [skillFilter, setSkillFilter] = useState("");
  const [agentDirInput, setAgentDirInput] = useState("");
  const [skillDirInput, setSkillDirInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const agents = integrations.agents ?? [];
  const skills = integrations.skills ?? [];
  const agentDirs = integrations.agentDirectories ?? [];
  const skillDirs = integrations.skillDirectories ?? [];

  const aq = agentFilter.trim().toLowerCase();
  const filteredAgents = aq
    ? agents.filter(
        (a) =>
          a.id.toLowerCase().includes(aq) ||
          a.name.toLowerCase().includes(aq) ||
          a.displayName.toLowerCase().includes(aq) ||
          a.description.toLowerCase().includes(aq) ||
          (a.source ?? "").toLowerCase().includes(aq),
      )
    : agents;

  const sq = skillFilter.trim().toLowerCase();
  const filteredSkills = sq
    ? skills.filter(
        (s) =>
          s.name.toLowerCase().includes(sq) ||
          s.description.toLowerCase().includes(sq) ||
          s.source.toLowerCase().includes(sq) ||
          (s.pluginName ?? "").toLowerCase().includes(sq),
      )
    : skills;

  return (
    <div className="space-y-5">
      {error && <div className="text-xs text-bad">{error}</div>}

      <SettingsSection id="agents" testId="integrations-agents" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-medium">Installed agents ({agents.length})</div>
            <div className="text-xs text-muted">
              Custom, plugin, project, and built-in agents available to sessions. Select an agent in <b>+ New session</b>, bind one to a worker profile in <b>Customize › Models &amp; budget</b>, or ask ARIA in chat.
            </div>
          </div>
          <input
            data-testid="agents-filter"
            className={`${field} w-56`}
            placeholder="Filter agents…"
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
          />
        </div>

        {filteredAgents.length === 0 ? (
          <div className="text-xs text-muted">No agents found.</div>
        ) : (
          <div className="space-y-1.5">
            {filteredAgents.map((a) => (
              <div key={a.id} className="space-y-1 border-t border-line/60 py-1.5 text-xs" data-testid="agent-row" data-agent={a.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{a.displayName || a.name}</span>
                  <span className="font-mono text-muted">{a.id}</span>
                  {a.source && (
                    <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-muted" data-testid="agent-source">
                      {a.source}
                    </span>
                  )}
                  {a.userInvocable === false && (
                    <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-muted">sub-agent only</span>
                  )}
                  {a.model && (
                    <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {a.model}
                    </span>
                  )}
                  {a.userInvocable !== false && (
                    <button
                      data-testid="agent-start-session"
                      className={`${button} ml-auto`}
                      onClick={() => openNewSession(undefined, a.id)}
                    >
                      <Play className="h-3 w-3" /> Use in new session…
                    </button>
                  )}
                </div>
                {a.description && <div className="text-muted">{a.description}</div>}
                {a.skills && a.skills.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted">
                    <span>Preloaded skills:</span>
                    {a.skills.map((s) => (
                      <span key={s} className="rounded bg-raised px-1.5 py-0.5 font-mono">
                        {s}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-line/60 pt-2.5 text-xs">
          <div className="mb-1.5 font-medium text-muted">Additional agent directories</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              data-testid="agent-dir-input"
              className={`${field} w-72`}
              placeholder="Absolute path to a custom agents folder"
              value={agentDirInput}
              onChange={(e) => setAgentDirInput(e.target.value)}
            />
            <button
              data-testid="agent-dir-add"
              className={button}
              disabled={!agentDirInput.trim()}
              onClick={async () => {
                const err = await addAgentDirectory(agentDirInput.trim());
                if (err) setError(err);
                else setAgentDirInput("");
              }}
            >
              <Plus className="h-3 w-3" /> Add folder
            </button>
          </div>
          {agentDirs.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {agentDirs.map((dir) => (
                <span key={dir} className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px]" data-testid="agent-dir-chip">
                  {dir}
                  <button
                    data-testid="agent-dir-remove"
                    className="text-muted hover:text-bad"
                    onClick={() => void removeAgentDirectory(dir)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </SettingsSection>

      <SettingsSection id="skills" testId="integrations-skills" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-medium">Installed skills ({skills.length})</div>
            <div className="text-xs text-muted">
              Skills (`SKILL.md`) discovered from built-in, personal (`~/.copilot/skills`), project, and plugin sources. Enabled skills can be loaded by ARIA and background tasks with the `skill` tool.
            </div>
          </div>
          <input
            data-testid="skills-filter"
            className={`${field} w-56`}
            placeholder="Filter skills…"
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value)}
          />
        </div>

        {filteredSkills.length === 0 ? (
          <div className="text-xs text-muted">No skills found.</div>
        ) : (
          <div className="space-y-1.5">
            {filteredSkills.map((s) => (
              <div key={s.name} className="space-y-1 border-t border-line/60 py-1.5 text-xs" data-testid="skill-row" data-skill={s.name}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium">{s.name}</span>
                  <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-muted" data-testid="skill-source">
                    {s.pluginName ? `plugin: ${s.pluginName}` : s.source}
                  </span>
                  <span className={s.enabled ? "text-ok" : "text-muted"} data-testid="skill-enabled-state">
                    {s.enabled ? "enabled" : "disabled"}
                  </span>
                  <button
                    data-testid="skill-toggle"
                    className={`${button} ml-auto`}
                    onClick={async () => {
                      const err = await setSkillEnabled(s.name, !s.enabled);
                      if (err) setError(err);
                    }}
                  >
                    {s.enabled ? "Disable" : "Enable"}
                  </button>
                </div>
                {s.description && <div className="text-muted">{s.description}</div>}
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-line/60 pt-2.5 text-xs">
          <div className="mb-1.5 font-medium text-muted">Additional skill directories</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              data-testid="skill-dir-input"
              className={`${field} w-72`}
              placeholder="Absolute path to a custom skills folder"
              value={skillDirInput}
              onChange={(e) => setSkillDirInput(e.target.value)}
            />
            <button
              data-testid="skill-dir-add"
              className={button}
              disabled={!skillDirInput.trim()}
              onClick={async () => {
                const err = await addSkillDirectory(skillDirInput.trim());
                if (err) setError(err);
                else setSkillDirInput("");
              }}
            >
              <Plus className="h-3 w-3" /> Add folder
            </button>
          </div>
          {skillDirs.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {skillDirs.map((dir) => (
                <span key={dir} className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px]" data-testid="skill-dir-chip">
                  {dir}
                  <button
                    data-testid="skill-dir-remove"
                    className="text-muted hover:text-bad"
                    onClick={() => void removeSkillDirectory(dir)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </SettingsSection>
    </div>
  );
}

export function CustomizePlugins() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-5 p-6 phone:p-3">
        <MarketplacesAndPluginsSection />
        <AgentsAndSkillsSection />
      </div>
    </div>
  );
}
