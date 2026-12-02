import { SANDBOX_ROLLOUT_DEFAULTS, SANDBOX_ROLLOUT_LABELS, type SandboxRollout } from "@aria/protocol";
import { useAria } from "../store";
import { SettingsSection } from "./Settings";

const KEYS = Object.keys(SANDBOX_ROLLOUT_LABELS) as Array<keyof SandboxRollout>;

/**
 * Customize › Permissions › Rolling out (docs/sandbox-access-plan.md, Phase D): a switch for each of the plan's new
 * behaviours while they roll out. Off brings back how ARIA worked before, without changing your rules or sandbox
 * settings; a task that is running keeps what its session opened with.
 */
export function SandboxRolloutSettings({ busy, run }: { busy: boolean; run: (action: () => Promise<boolean>, done: string) => Promise<void> }) {
  const rollout = useAria((s) => s.policy.sandbox.rollout) ?? SANDBOX_ROLLOUT_DEFAULTS;
  const setSandboxRollout = useAria((s) => s.setSandboxRollout);
  return (
    <SettingsSection id="sandbox-rollout" testId="sandbox-rollout-settings" className="space-y-2">
      <div>
        <div className="font-medium">Rolling out</div>
        <div className="text-xs text-muted">
          New ways for tasks to reach what they need. Turn one off if it gets in your way: ARIA then works as it did before, and your rules and sandbox settings
          stay as they are.
        </div>
      </div>
      {KEYS.map((key) => (
        <label key={key} className="flex items-start gap-2 text-sm" data-testid="sandbox-rollout" data-switch={key}>
          <input
            type="checkbox"
            className="mt-1"
            data-testid="sandbox-rollout-switch"
            disabled={busy}
            checked={rollout[key]}
            onChange={(e) =>
              void run(
                () => setSandboxRollout({ [key]: e.target.checked }),
                `${e.target.checked ? "On" : "Off"}: ${SANDBOX_ROLLOUT_LABELS[key].label}. Applies to tasks that start or continue from now on.`,
              )
            }
          />
          <span>
            {SANDBOX_ROLLOUT_LABELS[key].label}
            <span className="block text-xs text-muted">Off: {SANDBOX_ROLLOUT_LABELS[key].off}</span>
          </span>
        </label>
      ))}
    </SettingsSection>
  );
}
