/** Your keys and tokens, each where the engine looks for it: encrypted by the host's cipher, in the engine's own database. */
import {
  AriaSignIns,
  type AnthropicKeyStore,
  type LanCertificates,
  type LanSecretStore,
  type McpSecretStore,
  type McpServerSecrets,
  type OpenAIKeyStore,
  type PhonePushSecrets,
  type PhoneSecretStore,
  type StoredAriaSignIn,
  type TelegramSecretStore,
  type VoiceSecretStore,
} from "@aria/core";
import { needKeychain, secretRecord, secretValue, type SecretCipher, type SecretSlots } from "./secret-settings.ts";

export interface SecretStores {
  voice: VoiceSecretStore;
  mcp: McpSecretStore;
  /**
   * ARIA's own sign-ins to remote MCP servers, as apps your organization registered (docs/standalone-harness-plan.md,
   * Phase 2): the same for the engine (its MCP client, Customize › Integrations) and the native runtime's sessions.
   */
  signIns: AriaSignIns;
  phone: PhoneSecretStore;
  telegram: TelegramSecretStore;
  /** The Anthropic API key ARIA Preview's own runtime signs in with (Customize › Models & budget, D96). */
  anthropic: AnthropicKeyStore;
  /** The OpenAI API key ARIA Preview's own runtime signs in with (Customize › Models & budget, D92, D96). */
  openai: OpenAIKeyStore;
  lan: LanSecretStore;
}

export function secretStores(cipher: SecretCipher, slots: SecretSlots, warn: (message: string) => void): SecretStores {
  const voiceKey = secretValue(cipher, slots, "voiceCloudApiKey", "the cloud voice API key");
  const mcpSecrets = secretRecord<Record<string, McpServerSecrets>>(cipher, slots, "mcpSecrets", "MCP secrets", warn);
  const signIns = new AriaSignIns({
    store: secretRecord<Record<string, StoredAriaSignIn>>(cipher, slots, "ariaSignIns", "ARIA's own sign-ins", warn),
    log: warn,
  });
  const phoneSecrets = secretRecord<PhonePushSecrets>(cipher, slots, "phonePushSecrets", "phone push credentials", warn);
  const telegramToken = secretValue(cipher, slots, "telegramBotToken", "the Telegram bot token");
  const anthropicKey = secretValue(cipher, slots, "anthropicApiKey", "the Anthropic API key");
  const openaiKey = secretValue(cipher, slots, "openaiApiKey", "the OpenAI API key");
  const lanCertificates = secretValue(cipher, slots, "lanCertificates", "the certificate for other devices");

  const voice: VoiceSecretStore = {
    hasKey: () => voiceKey.has(),
    getKey: () => voiceKey.read(),
    setKey: (key) => voiceKey.write(key),
  };

  const mcp: McpSecretStore = {
    getServerSecrets(serverName: string): McpServerSecrets | undefined {
      // A cipher that says why can be without its key for a while (a locked keyring): the servers that need none work, and the others
      // once it's open.
      if (cipher.why && !cipher.isEncryptionAvailable()) return undefined;
      const secrets = mcpSecrets.read()[serverName];
      return secrets ? structuredClone(secrets) : undefined;
    },
    setServerSecrets(serverName: string, secrets: McpServerSecrets | null): void {
      mcpSecrets.update((all) => {
        const next = { ...all };
        if (!secrets || (!secrets.bearerToken && !secrets.fullUrl && !Object.keys(secrets.headers ?? {}).length && !Object.keys(secrets.env ?? {}).length)) {
          delete next[serverName];
        } else {
          next[serverName] = structuredClone(secrets);
        }
        return next;
      });
    },
    hasSecrets(serverName: string): boolean {
      const s = this.getServerSecrets(serverName);
      if (!s) return false;
      return Boolean(
        s.bearerToken?.trim() ||
          (s.headers && Object.keys(s.headers).length > 0) ||
          (s.env && Object.keys(s.env).length > 0) ||
          s.fullUrl,
      );
    },
  };

  const phone: PhoneSecretStore = {
    getSecrets: () => phoneSecrets.read(),
    setSecrets(patch): void {
      phoneSecrets.update((current) => {
        const next: PhonePushSecrets = { ...current };
        for (const field of ["ntfyToken", "pushoverAppToken", "pushoverUserKey"] as const) {
          const value = patch[field];
          if (value === undefined) continue;
          if (value && value.trim()) next[field] = value.trim();
          else delete next[field];
        }
        return next;
      });
    },
    hasNtfyToken(): boolean {
      return Boolean(this.getSecrets().ntfyToken?.trim());
    },
    hasPushoverCredentials(): boolean {
      const s = this.getSecrets();
      return Boolean(s.pushoverAppToken?.trim() && s.pushoverUserKey?.trim());
    },
  };

  const telegram: TelegramSecretStore = {
    hasBotToken: () => telegramToken.has(),
    getBotToken: () => telegramToken.read(),
    setBotToken: (token) => telegramToken.write(token?.trim() || null),
  };

  const lan: LanSecretStore = {
    read() {
      // ARIA may not have its key yet: then it says so, and doesn't make another certificate, which devices wouldn't know.
      needKeychain(cipher, "store", "the certificate for other devices");
      try {
        const kept = lanCertificates.read();
        return kept ? (JSON.parse(kept) as LanCertificates) : undefined;
      } catch {
        // Not readable (another keychain) or not whole: ARIA makes a new one.
        return undefined;
      }
    },
    write: (certificates) => lanCertificates.write(JSON.stringify(certificates)),
  };

  return {
    voice,
    mcp,
    signIns,
    phone,
    telegram,
    anthropic: { hasKey: () => anthropicKey.has(), getKey: () => anthropicKey.read(), setKey: (key) => anthropicKey.write(key) },
    openai: { hasKey: () => openaiKey.has(), getKey: () => openaiKey.read(), setKey: (key) => openaiKey.write(key) },
    lan,
  };
}
