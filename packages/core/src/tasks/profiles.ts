/**
 * Worker profiles (PLAN.md §4.12): named model + effort presets for background tasks, chosen by you. Every model is
 * checked against the runtime's catalog in ARIA's own code (the runtime's allowedModels substitutes silently,
 * Phase 0), and the profile policy decides whether ARIA may pick a non-default profile.
 */
import { randomUUID } from "node:crypto";
import { readProfiles, type Profile, type ProfilePolicy, type ProfileReading, type TaskMode } from "@aria/protocol";
import { cheapestUsable, checkedModel, effortFor, modelName, usable, usableByPrice } from "../runtime/models.ts";
import type { RuntimeModel } from "../runtime/types.ts";
import type { Store, StoredProfile } from "../store/store.ts";

export interface ProfileInput {
  id?: string | undefined;
  name: string;
  description?: string | undefined;
  model: string;
  reasoningEffort?: string | undefined;
  agent?: string | null | undefined;
  mode: TaskMode;
  instructions?: string | undefined;
  budgetCredits?: number | null | undefined;
}

/** A budget that fits the model: about two million input tokens' worth, at least 5 credits. Pausing is harmless. */
const seedBudget = (m: RuntimeModel) => Math.max(5, Math.round((m.inputPrice ?? 10) * 2));

const runsOn = (id: string, models: readonly RuntimeModel[]) => models.some((m) => m.id === id && usable(m));
const joinNames = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`);

/**
 * Why a task can't start on this profile, or undefined when it can. A profile stored with a model that isn't available
 * to ARIA (one ARIA seeded before 2026-12-02, or one the runtime stopped offering) would fail at Copilot with a bare 400.
 * Undefined too before the catalog is loaded.
 */
export function profileModelProblem(profile: Pick<Profile, "name" | "model">, models: readonly RuntimeModel[]): string | undefined {
  if (models.length === 0 || runsOn(profile.model, models)) return undefined;
  return `${profile.name} uses ${modelName(profile.model, models)}, which isn't available to ARIA. Pick another model for ${profile.name} in Customize › Models, or start the task with another profile.`;
}

/** What to say at startup about profiles stored with a model that isn't available to ARIA, or undefined when there are none. */
export function unavailableProfilesNotice(profiles: ReadonlyArray<Pick<Profile, "name" | "model">>, models: readonly RuntimeModel[]): string | undefined {
  if (models.length === 0) return undefined;
  const stuck = profiles.filter((p) => !runsOn(p.model, models));
  if (stuck.length === 0) return undefined;
  if (stuck.length === 1) {
    const { name, model } = stuck[0]!;
    return `${name} uses ${modelName(model, models)}, which isn't available to ARIA, so ${name}'s tasks can't start. Pick another model for ${name} in Customize › Models.`;
  }
  const names = joinNames(stuck.map((p) => p.name));
  const used = [...new Set(stuck.map((p) => modelName(p.model, models)))].join(", ");
  return `${names} use models that aren't available to ARIA (${used}), so their tasks can't start. Pick other models for them in Customize › Models.`;
}

export class Profiles {
  constructor(
    private readonly deps: {
      db: () => Store;
      models: () => RuntimeModel[];
    },
  ) {}

  list(): Profile[] {
    const defaultId = this.defaultId();
    return this.deps
      .db()
      .listProfiles()
      .map((p) => ({ ...p, isDefault: p.id === defaultId }));
  }

  get(id: string): Profile | undefined {
    return this.list().find((p) => p.id === id);
  }

  byName(name: string): Profile | undefined {
    const key = name.trim().toLowerCase();
    return this.list().find((p) => p.name.toLowerCase() === key);
  }

  default(): Profile | undefined {
    return this.list().find((p) => p.isDefault);
  }

  private defaultId(): string | undefined {
    const db = this.deps.db();
    const all = db.listProfiles();
    const stored = db.getSetting<string>("profiles.defaultId");
    return all.some((p) => p.id === stored) ? stored : all[0]?.id;
  }

  policy(): ProfilePolicy {
    return this.deps.db().getSetting<ProfilePolicy>("profiles.policy") ?? "me";
  }

  setPolicy(policy: ProfilePolicy): void {
    this.deps.db().setSetting("profiles.policy", policy);
  }

  /** "Fix it uses" (D47): the profile you picked for Fix it's new tasks, if it's still there. */
  ciFixId(): string | undefined {
    const stored = this.deps.db().getSetting<string>("profiles.ciFixId");
    return stored && this.deps.db().listProfiles().some((p) => p.id === stored) ? stored : undefined;
  }

  /** The profile Fix it's new tasks (an adopted branch, a red default branch) run with: yours for it, else Default. */
  ciFix(): Profile | undefined {
    const id = this.ciFixId();
    return (id ? this.get(id) : undefined) ?? this.default();
  }

  setCiFix(id: string | null): void {
    if (id !== null && !this.get(id)) throw new Error("That profile doesn't exist anymore.");
    this.deps.db().setSetting("profiles.ciFixId", id);
  }

  /** First start with a model catalog: Default, Quick and Deep from what the runtime offers (you can change them). */
  seedIfEmpty(): boolean {
    const db = this.deps.db();
    if (db.listProfiles().length > 0) return false;
    const models = this.deps.models();
    // Only models a task can run on (runtime/models.ts): the cheapest "lightweight" one was a model Copilot refuses
    // for apps on the Copilot SDK, and every Quick task failed with a 400.
    const usableModels = usableByPrice(models);
    if (usableModels.length === 0) return false;
    const everyday = cheapestUsable(models, "versatile")!;
    const quick = cheapestUsable(models, "lightweight")!;
    const deep = usableModels.find((m) => m.category === "powerful") ?? usableModels.at(-1)!;
    const seeds: Array<{ name: string; description: string; model: RuntimeModel; effort: string | undefined }> = [
      { name: "Default", description: "Everyday tasks.", model: everyday, effort: effortFor(everyday, ["medium"]) },
      { name: "Quick", description: "Small fixes, docs and renames.", model: quick, effort: effortFor(quick, ["low"]) },
      { name: "Deep", description: "Features and refactors that need more thought. Costs more.", model: deep, effort: effortFor(deep, ["high"], "high") },
      // D47: new installs only (an existing setup gets no profile by itself); Fix it's new tasks use it.
      { name: "CI fix", description: "Fix it's new tasks: a red CI run's fix on a branch it takes over, or on a new branch from the default branch.", model: everyday, effort: effortFor(everyday, ["medium"]) },
    ];
    // Saved through save(), so a seeded profile passes the same checks as one you save: a model a task can run on and
    // an effort that model accepts (a model with efforts refuses a save without one).
    const [defaultProfile, , , ciFix] = seeds.map((seed) =>
      this.save({
        name: seed.name,
        description: seed.description,
        model: seed.model.id,
        reasoningEffort: seed.effort,
        mode: "autopilot",
        budgetCredits: seedBudget(seed.model),
      }),
    );
    db.setSetting("profiles.defaultId", defaultProfile!.id);
    db.setSetting("profiles.ciFixId", ciFix!.id);
    return true;
  }

  /** Creates or updates a profile after checking its model and effort against the catalog. */
  save(input: ProfileInput): Profile {
    const picked = checkedModel(this.deps.models(), input.model, input.reasoningEffort);
    const db = this.deps.db();
    const existing = input.id ? db.listProfiles().find((p) => p.id === input.id) : undefined;
    if (input.id && !existing) throw new Error("That profile doesn't exist anymore.");
    const agent = input.agent === null ? undefined : input.agent !== undefined ? input.agent.trim() || undefined : existing?.agent;
    const profile: StoredProfile = {
      id: existing?.id ?? randomUUID(),
      name: input.name.trim(),
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...picked,
      ...(agent ? { agent } : {}),
      mode: input.mode,
      ...(input.instructions?.trim() ? { instructions: input.instructions.trim() } : {}),
      ...(input.budgetCredits ? { budgetCredits: input.budgetCredits } : {}),
    };
    db.saveProfile(profile, existing ? undefined : db.listProfiles().length);
    return this.get(profile.id)!;
  }

  /**
   * Saves a profile as it came, from a settings file: also with a model that isn't available here, or not yet, before Copilot is signed in.
   * It isn't changed for you (D91): ARIA says which profiles can't start, and a task on one is refused with its name.
   */
  keep(profile: Omit<StoredProfile, "id"> & { id?: string }): StoredProfile {
    const db = this.deps.db();
    const saved: StoredProfile = { ...profile, id: profile.id ?? randomUUID() };
    db.saveProfile(saved, db.listProfiles().length);
    return saved;
  }

  delete(id: string): void {
    const db = this.deps.db();
    const all = db.listProfiles();
    if (!all.some((p) => p.id === id)) return;
    if (all.length === 1) throw new Error("Keep at least one profile: tasks need one.");
    const wasDefault = this.defaultId() === id;
    db.deleteProfile(id);
    if (wasDefault) db.setSetting("profiles.defaultId", db.listProfiles()[0]!.id);
  }

  setDefault(id: string): void {
    if (!this.deps.db().listProfiles().some((p) => p.id === id)) throw new Error("That profile doesn't exist anymore.");
    this.deps.db().setSetting("profiles.defaultId", id);
  }

  /** Changes only a profile's instructions (Customize › Prompts). */
  setInstructions(id: string, instructions: string): void {
    const db = this.deps.db();
    const existing = db.listProfiles().find((p) => p.id === id);
    if (!existing) throw new Error("That profile doesn't exist anymore.");
    const { instructions: _old, ...rest } = existing;
    db.saveProfile({ ...rest, ...(instructions.trim() ? { instructions: instructions.trim() } : {}) });
  }

  /** What your message asks for by `!profile`, says in words, or only sounds like (protocol's profile-match.ts). */
  read(text: string): ProfileReading<Profile> {
    return readProfiles(text, this.list(), this.deps.models());
  }

  /**
   * The profile on a model and effort you picked for one session (D106): the saved profile stays as it is. So a profile
   * whose own model isn't available can still start on another one.
   */
  onModel(profile: Profile, picked: { model?: string | undefined; reasoningEffort?: string | undefined }): { profile: Profile; note?: string } {
    if (picked.model === undefined && picked.reasoningEffort === undefined) return { profile };
    const { reasoningEffort: own, ...rest } = profile;
    const next = checkedModel(this.deps.models(), picked.model ?? profile.model, picked.reasoningEffort);
    if (next.model === profile.model && next.reasoningEffort === own) return { profile };
    return { profile: { ...rest, ...next }, note: `You picked ${modelName(next.model, this.deps.models())}${next.reasoningEffort ? ` · ${next.reasoningEffort}` : ""} for this session.` };
  }

  /**
   * The profile for a task ARIA starts, enforced in code (PLAN.md §4.12), from the message ARIA is answering:
   * - a `!profile` in it is your choice, under every policy (D132);
   * - policy "me": the default, unless your words ask for a profile. A word that only sounds like one ("deep copy")
   *   doesn't switch it (D131);
   * - policy "aria": any of your profiles, with ARIA's reason shown on the card;
   * - policy "ask": the same as "aria", but the task only starts once you press Start on ARIA's proposal.
   * Tasks you start yourself use the profile you picked.
   */
  forTask(options: { requested?: string; startedBy: "aria" | "you"; lastUserMessage?: string; reason?: string }): { profile: Profile; note?: string } {
    const fallback = this.default();
    if (!fallback) throw new Error("There are no worker profiles yet. Add one in Customize › Models.");
    const requested = options.requested ? (this.get(options.requested) ?? this.byName(options.requested)) : undefined;
    if (options.requested && !requested) {
      const names = this.list().map((p) => p.name).join(", ");
      throw new Error(`There's no profile called ${options.requested}. The profiles are: ${names}.`);
    }
    if (options.startedBy === "you") {
      return { profile: !requested || requested.id === fallback.id ? fallback : requested };
    }
    const asked = (profile: Profile) => ({ profile, note: `You asked for ${profile.name}.` });
    const { references, said } = options.lastUserMessage ? this.read(options.lastUserMessage) : { references: [], said: [] };
    const chosen = [...new Map(references.map((r) => [r.profile.id, r.profile])).values()];
    if (chosen.length > 0) {
      const picked = chosen.find((p) => p.id === requested?.id) ?? (chosen.length === 1 ? chosen[0] : undefined);
      if (picked) return asked(picked);
      throw new Error(`The user chose ${chosen.map((p) => p.name).join(" or ")} for this message: pass one of them as profile.`);
    }
    if (requested && requested.id !== fallback.id && this.policy() !== "me") {
      return { profile: requested, note: options.reason?.trim() || `ARIA picked ${requested.name}.` };
    }
    // The one ARIA passes, if your words ask for it; else the only one they ask for.
    const named = said.find((p) => p.id === requested?.id) ?? (said.length === 1 ? said[0] : undefined);
    if (named && (named.id !== fallback.id || (requested && requested.id !== fallback.id))) return asked(named);
    if (requested && requested.id !== fallback.id) {
      return { profile: fallback, note: `${fallback.name}: you didn't name a profile, so ARIA didn't use ${requested.name}.` };
    }
    return { profile: fallback };
  }
}
