/**
 * The `skill` tool on ARIA's own runtime (docs/standalone-harness-plan.md, Phase 3): it lists your skills (the ones the
 * engine gives, `ConductorConfig.skills`: those in Customize › Plugins & skills that you haven't turned off) and, for the
 * one the model picks, gives it that skill's instructions (its SKILL.md, read through the policy) and the folder its
 * other files are in. Takes the argument Copilot's `skill` tool takes.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { SkillRef } from "../types.ts";
import type { BuiltinTool } from "./tools.ts";

/** Skills the tool lists, and where each one's description is cut. */
const MAX_SKILLS = 100;
const MAX_DESCRIPTION = 300;
/** Where a SKILL.md is cut. */
const MAX_SKILL_TEXT = 100_000;

const skillArgs = z.object({
  skill: z.string().min(1).describe('The skill name to invoke. E.g., "pdf" or "code-reviewer"'),
});

/** The skill's SKILL.md: its `path` is the file or its folder. */
export const skillFile = (skill: SkillRef): string => (/(^|[\\/])SKILL\.md$/i.test(skill.path) ? skill.path : path.join(skill.path, "SKILL.md"));

const oneLine = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** The tool for these skills; none when there are none. */
export function skillTool(skills: readonly SkillRef[]): BuiltinTool<z.infer<typeof skillArgs>> | undefined {
  const offered = [...new Map(skills.filter((s) => s.name.trim() && s.path.trim()).map((s) => [s.name, s])).values()].slice(0, MAX_SKILLS);
  if (offered.length === 0) return undefined;
  const listing = offered.map((s) => `- ${s.name}${s.description.trim() ? `: ${oneLine(s.description, MAX_DESCRIPTION)}` : ""}`).join("\n");
  return {
    name: "skill",
    description: `Run one of the user's skills: it gives you the skill's instructions to follow, and the folder its other files are in. When a skill fits the request, run it before you answer, and follow it.\n\nSkills:\n${listing}`,
    parameters: skillArgs,
    async run(args, context) {
      const wanted = args.skill.trim().replace(/^\//, "");
      const skill = offered.find((s) => s.name === wanted) ?? offered.find((s) => s.name.toLowerCase() === wanted.toLowerCase());
      if (!skill) throw new Error(`There's no skill named ${wanted}. The skills: ${offered.map((s) => s.name).join(", ")}.`);
      const file = skillFile(skill);
      const refused = await context.mayRead(file);
      if (refused) throw new Error(refused);
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch (error) {
        throw new Error(`ARIA couldn't read the skill ${skill.name} (${file}): ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      // Its front matter (name, description) is what the listing said; the instructions follow it.
      const body = text.replace(/^\uFEFF/, "").replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "").trim();
      const cut = body.length > MAX_SKILL_TEXT ? `${body.slice(0, MAX_SKILL_TEXT)}\n[The skill's instructions are cut here: view ${file} for the rest.]` : body;
      return `<skill name="${skill.name}">\nBase directory for this skill: ${path.dirname(file)}\n\n${cut}\n</skill>`;
    },
  };
}
