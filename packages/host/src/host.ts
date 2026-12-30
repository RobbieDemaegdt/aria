/**
 * Puts an ARIA together: the engine, its runtimes, your keys, whether you're there, and the server for your devices. The desktop app and
 * a service without a screen both do it with this, and give what only they have (docs/linux-plan.md, "One engine, two hosts").
 */
import path from "node:path";
import {
  AriaEngine,
  ariaActions,
  CopilotRuntime,
  LanAccess,
  type ActionTable,
  type AgentRuntime,
  type EngineOptions,
  type Firewall,
  type GitHubOptions,
  type LanAccessOptions,
  type Shell,
} from "@aria/core";
import type { AppEdition, EngineEvent, HostKind } from "@aria/protocol";
import { PresenceController, type IdleState, type WindowState } from "./presence.ts";
import { runtimes } from "./runtimes.ts";
import type { SecretCipher } from "./secret-settings.ts";
import { secretStores } from "./secret-stores.ts";

/** Where ARIA made its rule in ufw, on Linux: ARIA may not read it there. */
export interface KeptNetworks {
  read(): readonly string[];
  write(networks: readonly string[]): void;
}

export interface AriaHostOptions {
  kind: HostKind;
  appVersion: string;
  edition: AppEdition;
  /** ARIA, or ARIA Preview. */
  productName: string;
  dataDir: string;
  /** What encrypts your keys and tokens before they go in the database. */
  cipher: SecretCipher;
  /** Left out, this ARIA has no GitHub at all (github-options.ts). */
  github?: GitHubOptions | undefined;
  /** Plays a script in place of Copilot's runtime: tests and demos. */
  scripted?: AgentRuntime | undefined;
  /** What ARIA does on this PC's own screen, or says instead where there's none. */
  shell(engine: AriaEngine): Shell;
  /** Everything that happens. Your devices get it too, by themselves. */
  onEvent(event: EngineEvent): void;
  /** The screen ARIA is on, if it has one. Without it you're there when one of your devices has ARIA open. */
  screen?: { window(): WindowState; idle(): IdleState | Promise<IdleState> };
  lan: Pick<LanAccessOptions, "webRoot" | "port" | "keepAwake" | "addresses" | "allowOwnAddress" | "choosesNetworks" | "command" | "answersToName" | "fromYou"> & {
    firewall?: ((allowed: KeptNetworks) => Firewall) | undefined;
  };
  /** What else only this host has, such as how it installs an update. */
  engine?: Partial<EngineOptions>;
  env: NodeJS.ProcessEnv;
  now?(): number;
  warn(message: string): void;
}

export interface AriaHost {
  readonly engine: AriaEngine;
  readonly lan: LanAccess;
  readonly presence: PresenceController;
  /** Everything a client can ask (core's api/actions.ts): the window over IPC, other devices through `lan`. */
  readonly actions: ActionTable;
  /** Copilot's runtime or the scripted one, without the routing in front of it. */
  readonly copilot: AgentRuntime;
  /** The engine, and then the server for your devices. Rejects when the engine can't start: then there's no ARIA. */
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Nothing runs yet, and nothing is read or written, until `start`. */
export function createHost(options: AriaHostOptions): AriaHost {
  const { edition, env, warn } = options;
  // Everything here knows each other. What looks for a key before there's an engine finds none.
  let engine!: AriaEngine;
  const secrets = secretStores(
    options.cipher,
    { get: (key) => engine?.getEncryptedSetting(key), set: (key, value) => engine.setEncryptedSetting(key, value) },
    warn,
  );
  const copilot = options.scripted ?? new CopilotRuntime();
  const { runtime, localModels, fromEnvironment } = runtimes({
    copilot,
    scripted: options.scripted !== undefined,
    edition,
    secrets,
    githubToken: () => engine.githubMcpToken(),
    env,
    warn,
  });

  engine = new AriaEngine({
    dataDir: options.dataDir,
    runtime,
    appVersion: options.appVersion,
    host: options.kind,
    command: options.lan.command,
    heardElsewhere: () => lan.anyone(),
    devices: () => lan.view(),
    deviceLink: (target) => lan.link(target),
    ...(options.github ? { github: options.github } : {}),
    voiceSecretStore: secrets.voice,
    mcpSecretStore: secrets.mcp,
    ariaSignIns: secrets.signIns,
    nativeRuntimeFromEnvironment: fromEnvironment,
    ...(edition === "preview" ? { anthropicKeyStore: secrets.anthropic, openaiKeyStore: secrets.openai, localModels } : {}),
    phoneSecretStore: secrets.phone,
    telegramSecretStore: secrets.telegram,
    ...fromSwitches(env),
    ...options.engine,
  });

  // Other devices on the network (D109): the same actions as the window's, over ARIA's own server.
  let watched = false;
  const { firewall, ...server } = options.lan;
  const lan: LanAccess = new LanAccess({
    ...server,
    settings: engine.lanSettings(),
    secrets: secrets.lan,
    actions: () => actions,
    appName: options.productName,
    emit: (event) => options.onEvent(event),
    watched(now) {
      watched = now;
      presence.recompute();
    },
    log: () => engine.logger("lan"),
    ...(firewall
      ? {
          firewall: firewall({
            read: () => engine.lanSettings().read().firewallNetworks ?? [],
            write: (networks) => engine.lanSettings().write({ ...engine.lanSettings().read(), firewallNetworks: [...networks] }),
          }),
        }
      : {}),
  });

  // Whether you're there (PLAN.md §4.5, D25).
  const presence = new PresenceController({
    window: () => options.screen?.window() ?? { exists: false, visible: false, minimized: false, focused: false },
    idle: () => options.screen?.idle() ?? { state: "unknown", seconds: 0 },
    elsewhere: () => watched,
    report: (present, since, locked) => engine.setPresence(present, since, locked),
    now: options.now ?? Date.now,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
  });

  const actions = ariaActions(engine, options.shell(engine), lan);

  engine.onEvent((event) => {
    lan.publish(event);
    options.onEvent(event);
  });

  return {
    engine,
    lan,
    presence,
    actions,
    copilot,
    async start() {
      presence.start();
      await engine.start();
      void lan.start();
    },
    async stop() {
      presence.stop();
      await Promise.all([engine.stop(), lan.stop()]);
    },
  };
}

/** Development switches that move something of the engine's. An installed ARIA has dropped them by now (dev-switches.ts). */
function fromSwitches(env: NodeJS.ProcessEnv): Partial<EngineOptions> {
  return {
    ...(env.ARIA_CLI_MCP_CONFIG ? { cliMcpConfigPath: path.resolve(env.ARIA_CLI_MCP_CONFIG) } : {}),
    ...(env.ARIA_PROJECT_ROOTS ? { projectRoots: env.ARIA_PROJECT_ROOTS.split(path.delimiter).filter(Boolean) } : {}),
    ...(env.ARIA_CONDUCTOR_ID ? { conductorSessionId: env.ARIA_CONDUCTOR_ID } : {}),
    ...(env.ARIA_MODEL ? { defaultModel: env.ARIA_MODEL } : {}),
    ...(env.ARIA_WORKTREE_ROOT ? { worktreeRoot: path.resolve(env.ARIA_WORKTREE_ROOT) } : {}),
  };
}
