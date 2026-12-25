/**
 * The built-in tools a native session gets (docs/standalone-harness-plan.md, Phase 3): those its scope names
 * (`availableTools`: `builtin:view`, `builtin:glob`, `builtin:grep`, `builtin:skill`, the Conductor's `CONDUCTOR_BUILTINS`),
 * as Copilot's runtime offers its own. Paths are taken from the session's working directory.
 */
import type { ConductorConfig } from "../types.ts";
import { globTool, grepTool, viewTool } from "./files.ts";
import { skillTool } from "./skills.ts";
import type { AnyBuiltinTool } from "./tools.ts";

export function builtinTools(config: Pick<ConductorConfig, "availableTools" | "workingDirectory" | "skills">): AnyBuiltinTool[] {
  const named = new Set(config.availableTools);
  const cwd = config.workingDirectory;
  const tools: AnyBuiltinTool[] = [viewTool(cwd), globTool(cwd), grepTool(cwd)].filter((tool) => named.has(`builtin:${tool.name}`));
  if (named.has("builtin:skill")) {
    const skill = skillTool(config.skills?.() ?? []);
    if (skill) tools.push(skill);
  }
  return tools;
}
