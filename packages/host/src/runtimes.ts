/** What runs the sessions: Copilot's runtime, and ARIA's own for the kinds of session you moved to it. */
import {
  AnthropicProvider,
  NATIVE_KINDS,
  NativeRuntime,
  nativeSwitch,
  OllamaProvider,
  OpenAIProvider,
  parseCreditsPerUsd,
  RoutingRuntime,
  type AgentRuntime,
} from "@aria/core";
import type { AppEdition } from "@aria/protocol";
import type { SecretStores } from "./secret-stores.ts";

export interface RuntimesOptions {
  copilot: AgentRuntime;
  /** `copilot` plays a script: everything stays on it. */
  scripted: boolean;
  edition: AppEdition;
  secrets: Pick<SecretStores, "anthropic" | "openai" | "signIns">;
  /** For GitHub's own MCP server, read-only, with the account gh has active: none in a test run (github-options.ts). */
  githubToken(): Promise<string | undefined>;
  env: NodeJS.ProcessEnv;
  warn(message: string): void;
}

export interface Runtimes {
  runtime: RoutingRuntime;
  localModels: OllamaProvider;
  /** `ARIA_NATIVE_RUNTIME` is set, and wins over what ARIA Preview's section says. */
  fromEnvironment: boolean;
}

/**
 * ARIA_NATIVE_RUNTIME=utility: the kinds of session that start on ARIA's own runtime instead of Copilot's
 * (docs/standalone-harness-plan.md, D92). It runs them on Anthropic's models, with the key ARIA Preview keeps encrypted or else the
 * credentials the Anthropic SDK finds itself (ANTHROPIC_API_KEY, or the profile `ant auth login` saved), on OpenAI's, with the key
 * ARIA Preview keeps or else OPENAI_API_KEY (with neither, they aren't offered), and on local models from Ollama (OLLAMA_HOST, else
 * 127.0.0.1:11434) once ARIA Preview's section turns them on. Its costs count in AI credits at ARIA_NATIVE_CREDITS_PER_USD, else the
 * rate ARIA Preview's section sets, else the one Copilot's prices give. Both switches are for development: a packaged build drops them.
 *
 * ARIA Preview has a switch of its own for those kinds, in Customize › Models & budget (D96), so it always has ARIA's own runtime to
 * move them to: that costs nothing until a session starts on it. ARIA_NATIVE_RUNTIME, when set, wins over it.
 */
export function runtimes({ copilot, scripted, edition, secrets, githubToken, env, warn }: RuntimesOptions): Runtimes {
  const kinds = nativeSwitch(env.ARIA_NATIVE_RUNTIME, scripted ? [] : NATIVE_KINDS);
  for (const warning of kinds.warnings) warn(warning);
  const creditsPerUsd = parseCreditsPerUsd(env.ARIA_NATIVE_CREDITS_PER_USD);
  // Off until ARIA Preview's section turns it on: until then ARIA doesn't connect to Ollama.
  const localModels = new OllamaProvider();
  const preview = edition === "preview";
  const native =
    kinds.kinds.length > 0 || preview
      ? new NativeRuntime({
          providers: [
            new AnthropicProvider(undefined, preview ? () => secrets.anthropic.getKey() : undefined),
            new OpenAIProvider(undefined, preview ? secrets.openai : undefined),
            localModels,
          ],
          copilotModels: () => copilot.listModels(),
          ...(creditsPerUsd !== undefined ? { creditsPerUsd } : {}),
          log: warn,
          mcpAccessToken: (server, url) => secrets.signIns.tokenFor(server, url),
          githubToken,
        })
      : undefined;
  return {
    runtime: new RoutingRuntime({ copilot, ...(native ? { native } : {}), nativeKinds: kinds.kinds }),
    localModels,
    fromEnvironment: Boolean(env.ARIA_NATIVE_RUNTIME?.trim()),
  };
}
