import type { ModelOption, SandboxProfile, TaskPermissionPolicy } from "@aria/protocol";

export type PermissionPresetKey =
  | "standard"
  | "ask_every"
  | "allow_all_sandboxed"
  | "allow_all_unrestricted"
  | "custom";

export interface PermissionPresetMeta {
  key: Exclude<PermissionPresetKey, "custom">;
  label: string;
  shortLabel: string;
  hint: string;
  permissionPolicy: TaskPermissionPolicy;
  sandboxOverride: SandboxProfile | null;
}

export const PERMISSION_PRESETS: readonly PermissionPresetMeta[] = [
  {
    key: "standard",
    label: "Standard rules (default)",
    shortLabel: "Standard",
    hint: "Follows your project sandbox and Customize › Permissions rules.",
    permissionPolicy: "standard",
    sandboxOverride: null,
  },
  {
    key: "ask_every",
    label: "Approve every step",
    shortLabel: "Approve every step",
    hint: "Asks on a card before every shell command, file write, or external/MCP action.",
    permissionPolicy: "ask_every",
    sandboxOverride: null,
  },
  {
    key: "allow_all_sandboxed",
    label: "Allow all (sandboxed)",
    shortLabel: "Allow all (sandboxed)",
    hint: "Auto-approves ordinary actions inside the workspace sandbox; hard git/gh and credential rules still apply.",
    permissionPolicy: "allow_all",
    sandboxOverride: "workspace",
  },
  {
    key: "allow_all_unrestricted",
    label: "Full autopilot (no sandbox)",
    shortLabel: "Full autopilot",
    hint: "Runs without sandbox and auto-approves ordinary actions; hard git/gh safety rules still apply.",
    permissionPolicy: "allow_all",
    sandboxOverride: "off",
  },
];

export const PERMISSION_POLICY_LABELS: Record<TaskPermissionPolicy, string> = {
  ask_every: "Approve every step",
  standard: "Standard rules",
  allow_all: "Allow all",
};

export function permissionPresetFor(
  permissionPolicy: TaskPermissionPolicy | undefined,
  sandboxOverride: SandboxProfile | null | undefined,
): PermissionPresetKey {
  const policy = permissionPolicy ?? "standard";
  const sandbox = sandboxOverride ?? null;
  const hit = PERMISSION_PRESETS.find((p) => p.permissionPolicy === policy && p.sandboxOverride === sandbox);
  return hit ? hit.key : "custom";
}

export function permissionSummaryLabel(
  permissionPolicy: TaskPermissionPolicy | undefined,
  sandboxOverride: SandboxProfile | null | undefined,
): string {
  const preset = permissionPresetFor(permissionPolicy, sandboxOverride);
  if (preset !== "custom") {
    return PERMISSION_PRESETS.find((p) => p.key === preset)!.shortLabel;
  }
  const policyText = PERMISSION_POLICY_LABELS[permissionPolicy ?? "standard"];
  if (!sandboxOverride) return policyText;
  return `${policyText} · Sandbox: ${sandboxOverride}`;
}

export function defaultEffortForModel(model: ModelOption | undefined, preferred?: string): string {
  if (!model || model.efforts.length === 0) return "";
  if (preferred && model.efforts.includes(preferred)) return preferred;
  return model.efforts.find((e) => e === "medium") ?? model.efforts.find((e) => e !== "none") ?? model.efforts[0]!;
}

/**
 * Friendly permission posture selector with quick presets plus optional custom sandbox override.
 */
export function PermissionPosturePicker({
  permissionPolicy,
  sandboxOverride,
  onChange,
  compact = false,
  allowCustomSandbox = true,
  testIdPrefix = "permission-posture",
}: {
  permissionPolicy: TaskPermissionPolicy;
  sandboxOverride: SandboxProfile | null;
  onChange: (next: { permissionPolicy: TaskPermissionPolicy; sandboxOverride: SandboxProfile | null }) => void;
  compact?: boolean;
  allowCustomSandbox?: boolean;
  testIdPrefix?: string;
}) {
  const presetKey = permissionPresetFor(permissionPolicy, sandboxOverride);
  const selectClass = compact
    ? "rounded border border-line bg-canvas px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent"
    : "w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-sm text-fg outline-none focus:border-accent";

  const activePreset = PERMISSION_PRESETS.find((p) => p.key === presetKey);

  return (
    <div className={compact ? "flex flex-wrap items-center gap-1.5" : "space-y-1.5"}>
      <select
        aria-label="Permissions"
        data-testid={`${testIdPrefix}-preset`}
        className={selectClass}
        value={presetKey}
        onChange={(e) => {
          const val = e.target.value as PermissionPresetKey;
          if (val === "custom") return;
          const preset = PERMISSION_PRESETS.find((p) => p.key === val)!;
          onChange({ permissionPolicy: preset.permissionPolicy, sandboxOverride: preset.sandboxOverride });
        }}
      >
        {PERMISSION_PRESETS.map((p) => (
          <option key={p.key} value={p.key}>
            {compact ? p.shortLabel : p.label}
          </option>
        ))}
        {presetKey === "custom" && (
          <option value="custom">Custom ({permissionSummaryLabel(permissionPolicy, sandboxOverride)})</option>
        )}
      </select>
      {allowCustomSandbox && (
        <select
          aria-label="Sandbox override"
          data-testid={`${testIdPrefix}-sandbox`}
          className={compact ? selectClass : "w-full rounded-md border border-line bg-canvas px-2 py-1 text-xs text-muted outline-none focus:border-accent"}
          value={sandboxOverride ?? "default"}
          onChange={(e) => {
            const val = e.target.value;
            onChange({
              permissionPolicy,
              sandboxOverride: val === "default" ? null : (val as SandboxProfile),
            });
          }}
        >
          <option value="default">Sandbox: Project default</option>
          <option value="strict">Sandbox: Strict</option>
          <option value="workspace">Sandbox: Workspace</option>
          <option value="off">Sandbox: Off</option>
        </select>
      )}
      {!compact && activePreset && (
        <div className="text-[11px] text-muted" data-testid={`${testIdPrefix}-hint`}>
          {activePreset.hint}
        </div>
      )}
    </div>
  );
}
