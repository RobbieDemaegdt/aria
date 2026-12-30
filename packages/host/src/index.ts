/** What an ARIA is made of, whatever it runs in (docs/linux-plan.md, "One engine, two hosts"). No Electron in here: a test holds it to that. */
export { dropDevSwitches, ownRepo } from "./dev-switches.ts";
export { githubOptions, isTestRun, TEST_GITHUB_TOKEN, type GitHubChoice } from "./github-options.ts";
export { createHost, type AriaHost, type AriaHostOptions, type KeptNetworks } from "./host.ts";
export { IDLE_AWAY_SECONDS, PresenceController, type IdleState, type PresenceDeps, type WindowState, watchPresence } from "./presence.ts";
export { needKeychain, secretRecord, secretValue, type SecretCipher, type SecretRecord, type SecretSlots, type SecretValue } from "./secret-settings.ts";
export { secretStores, type SecretStores } from "./secret-stores.ts";
