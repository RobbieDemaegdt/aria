/** What moving settings needs of this ARIA: Customize's own functions, and the stores they save in. */
import type { HostKind, SettingsGroup } from "@aria/protocol";
import type { PhoneSecretStore } from "../attention/phone.ts";
import type { AriaEngine } from "../engine.ts";
import type { Integrations } from "../integrations/integrations.ts";
import type { PolicyStore } from "../policy/settings.ts";
import type { PromptLibrary } from "../prompts/library.ts";
import type { TelegramSecretStore } from "../relay/telegram.ts";
import type { AnthropicKeyStore } from "../runtime/native/anthropic.ts";
import type { OpenAIKeyStore } from "../runtime/native/openai.ts";
import type { SessionKind } from "../runtime/routing.ts";
import type { RuntimeModel } from "../runtime/types.ts";
import type { Store } from "../store/store.ts";
import type { Profiles } from "../tasks/profiles.ts";
import type { Logger } from "../util/logger.ts";
import type { VoiceSecretStore } from "../voice/voice.ts";

export interface TransferDeps {
  engine: AriaEngine;
  db: () => Store;
  integrations: Integrations;
  profiles: () => Profiles;
  policy: PolicyStore;
  prompts: PromptLibrary;
  dataDir: string;
  host: HostKind;
  /** Your home folder (tests: another one). */
  home?: string;
  platform?: NodeJS.Platform;
  /** Folders that never become projects: ARIA's own repository. */
  excludePaths: readonly string[];
  /** The tracker in use, as you chose it; undefined when nothing says so (tests hand the engine one). */
  tracker: () => { config: string | null; servers?: string[] } | undefined;
  /** What a kind of session can run on; none before Copilot is signed in. */
  modelsFor: (kind: SessionKind) => RuntimeModel[];
  /** The same model on the runtime this kind runs on here. */
  modelHere: (kind: SessionKind, model: string) => string | undefined;
  /** The accounts signed in to GitHub CLI, when ARIA knows them. */
  githubLogins: () => string[];
  /** Where your keys are kept, but for the servers' (integrations): sealed by this computer's keychain. */
  keyStores: { voice?: VoiceSecretStore; phone?: PhoneSecretStore; telegram?: TelegramSecretStore; anthropic?: AnthropicKeyStore; openai?: OpenAIKeyStore };
  /** Why ARIA can't read or keep a key now, on Linux: no keyring, or a locked one. */
  keyTrouble: () => string | undefined;
  /** The rows of these groups were put back in the database: whoever holds a copy of them reads them again, and the window gets them. */
  settingsPutBack: (groups: readonly SettingsGroup[]) => Promise<void>;
  /** Null: ARIA's own choice of folders again. */
  setProjectRoots: (roots: string[] | null) => Promise<void>;
  /** Profiles were saved past `engine.saveProfile`: the window and ARIA's tools get them. */
  profilesChanged: () => Promise<void>;
  timeRulesChanged: () => void;
  /** The GitHub inbox watch, on or off; saved also while there's no GitHub to watch. */
  setInbox: (on: boolean) => Promise<void>;
  newId: () => string;
  /** The model picked for the chat, saved before there are models to check it against. */
  keepChatModel: (chat: { model: string; reasoningEffort?: string | undefined }) => void;
  log: () => Logger | undefined;
}
