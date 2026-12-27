import type { OutlookMailTriageMode, PhonePushProvider, PhonePushScope } from "@aria/protocol";
import { useEffect, useState } from "react";
import { useAria } from "../store";
import { SettingsSection, SettingsStatus } from "./Settings";

/**
 * Phone push notifications section in Customize › Notifications (Phase 8B, PLAN.md §4.7, §10 Phase 8B, D73).
 */
function PhonePushSection({ onSaved }: { onSaved: (msg: string) => void }) {
  const attention = useAria((s) => s.attention);
  const setAttention = useAria((s) => s.setAttention);
  const setPhonePushSecrets = useAria((s) => s.setPhonePushSecrets);
  const testPhonePush = useAria((s) => s.testPhonePush);

  const provider = attention.phonePushProvider ?? "off";
  const scope = attention.phonePushScope ?? "blocking";
  const [ntfyUrl, setNtfyUrl] = useState(attention.ntfyServerUrl ?? "https://ntfy.sh");
  const [ntfyTopic, setNtfyTopic] = useState(attention.ntfyTopic ?? "");
  const [ntfyToken, setNtfyToken] = useState("");
  const [pushoverAppToken, setPushoverAppToken] = useState("");
  const [pushoverUserKey, setPushoverUserKey] = useState("");
  const [pushoverDevice, setPushoverDevice] = useState(attention.pushoverDevice ?? "");
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setNtfyUrl(attention.ntfyServerUrl ?? "https://ntfy.sh");
    setNtfyTopic(attention.ntfyTopic ?? "");
    setPushoverDevice(attention.pushoverDevice ?? "");
  }, [attention.ntfyServerUrl, attention.ntfyTopic, attention.pushoverDevice]);

  return (
    <SettingsSection id="phone-push" testId="phone-push-section">
      <div className="font-medium">Phone push notifications</div>
      <p className="text-xs text-muted">
        Pushes sanitized plain-text notifications to your phone when you're away from your desk (including while your PC screen is locked). Milestones coalesce on a 30-second window.
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-fg">
          Provider
          <select
            data-testid="phone-push-provider"
            value={provider}
            onChange={(e) => {
              const next = e.target.value as PhonePushProvider;
              setTestResult(null);
              void setAttention({ phonePushProvider: next }).then((ok) => {
                if (ok) {
                  onSaved(
                    next === "off"
                      ? "Phone push notifications are off."
                      : next === "ntfy"
                        ? "Phone push provider set to ntfy."
                        : "Phone push provider set to Pushover.",
                  );
                }
              });
            }}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-accent"
          >
            <option value="off">Off</option>
            <option value="ntfy">ntfy (ntfy.sh or self-hosted)</option>
            <option value="pushover">Pushover</option>
          </select>
        </label>

        <label className="block text-xs font-medium text-fg">
          What to push while away
          <select
            data-testid="phone-push-scope"
            value={scope}
            onChange={(e) => {
              const next = e.target.value as PhonePushScope;
              void setAttention({ phonePushScope: next }).then((ok) => {
                if (ok) {
                  onSaved(
                    next === "blocking"
                      ? "Phone pushes only when something needs you."
                      : "Phone pushes milestones and blocking items.",
                  );
                }
              });
            }}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-accent"
          >
            <option value="blocking">Only when something needs me (blocking)</option>
            <option value="all">Milestones and blocking items (respects Focus mode)</option>
          </select>
        </label>
      </div>

      {provider === "ntfy" && (
        <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-3 text-xs">
          <div className="font-medium text-fg">ntfy settings</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block text-muted">
              Server URL
              <input
                type="text"
                data-testid="phone-ntfy-url"
                value={ntfyUrl}
                placeholder="https://ntfy.sh"
                onChange={(e) => setNtfyUrl(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
            <label className="block text-muted">
              Topic name
              <input
                type="text"
                data-testid="phone-ntfy-topic"
                value={ntfyTopic}
                placeholder="aria-alerts"
                onChange={(e) => setNtfyTopic(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="phone-ntfy-save"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const ok = await setAttention({
                  ntfyServerUrl: ntfyUrl.trim(),
                  ntfyTopic: ntfyTopic.trim(),
                });
                setBusy(false);
                if (ok) onSaved("Saved ntfy server and topic.");
              }}
              className="rounded bg-accent px-2.5 py-1 text-white disabled:opacity-40"
            >
              Save ntfy settings
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <label className="min-w-[200px] flex-1 text-muted">
              Access token (optional · {attention.hasNtfyToken ? "saved in OS keychain" : "not set"})
              <input
                type="password"
                data-testid="phone-ntfy-token"
                value={ntfyToken}
                placeholder={attention.hasNtfyToken ? "••••••••••••••••" : "tk_… (optional)"}
                onChange={(e) => setNtfyToken(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
            <button
              type="button"
              data-testid="phone-ntfy-token-save"
              disabled={busy || !ntfyToken.trim()}
              onClick={async () => {
                setBusy(true);
                const ok = await setPhonePushSecrets({ ntfyToken: ntfyToken.trim() });
                setBusy(false);
                if (ok) {
                  setNtfyToken("");
                  onSaved("Saved ntfy access token in OS keychain.");
                }
              }}
              className="rounded border border-line px-2.5 py-1 text-fg hover:border-accent disabled:opacity-40"
            >
              Save token
            </button>
            {attention.hasNtfyToken && (
              <button
                type="button"
                data-testid="phone-ntfy-token-clear"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const ok = await setPhonePushSecrets({ ntfyToken: null });
                  setBusy(false);
                  if (ok) onSaved("Cleared ntfy access token.");
                }}
                className="rounded border border-line px-2.5 py-1 text-muted hover:border-bad hover:text-bad disabled:opacity-40"
              >
                Clear token
              </button>
            )}
          </div>
        </div>
      )}

      {provider === "pushover" && (
        <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-3 text-xs">
          <div className="font-medium text-fg">
            Pushover credentials ({attention.hasPushoverCredentials ? "saved in OS keychain" : "not set"})
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="block text-muted">
              Application API token
              <input
                type="password"
                data-testid="phone-pushover-token"
                value={pushoverAppToken}
                placeholder={attention.hasPushoverCredentials ? "••••••••••••" : "App token…"}
                onChange={(e) => setPushoverAppToken(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
            <label className="block text-muted">
              User key
              <input
                type="password"
                data-testid="phone-pushover-user"
                value={pushoverUserKey}
                placeholder={attention.hasPushoverCredentials ? "••••••••••••" : "User key…"}
                onChange={(e) => setPushoverUserKey(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
            <label className="block text-muted">
              Device name (optional)
              <input
                type="text"
                data-testid="phone-pushover-device"
                value={pushoverDevice}
                placeholder="All devices"
                onChange={(e) => setPushoverDevice(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              data-testid="phone-pushover-save"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await setAttention({ pushoverDevice: pushoverDevice.trim() });
                if (pushoverAppToken.trim() || pushoverUserKey.trim()) {
                  await setPhonePushSecrets({
                    ...(pushoverAppToken.trim() ? { pushoverAppToken: pushoverAppToken.trim() } : {}),
                    ...(pushoverUserKey.trim() ? { pushoverUserKey: pushoverUserKey.trim() } : {}),
                  });
                  setPushoverAppToken("");
                  setPushoverUserKey("");
                }
                setBusy(false);
                onSaved("Saved Pushover settings.");
              }}
              className="rounded bg-accent px-2.5 py-1 text-white disabled:opacity-40"
            >
              Save Pushover settings
            </button>
            {attention.hasPushoverCredentials && (
              <button
                type="button"
                data-testid="phone-pushover-clear"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const ok = await setPhonePushSecrets({ pushoverAppToken: null, pushoverUserKey: null });
                  setBusy(false);
                  if (ok) onSaved("Cleared Pushover credentials.");
                }}
                className="rounded border border-line px-2.5 py-1 text-muted hover:border-bad hover:text-bad disabled:opacity-40"
              >
                Clear credentials
              </button>
            )}
          </div>
        </div>
      )}

      {provider !== "off" && <PushLinks provider={provider} onSaved={onSaved} />}

      {provider !== "off" && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            data-testid="phone-push-test"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setTestResult(null);
              const res = await testPhonePush();
              setBusy(false);
              setTestResult({
                ok: res.ok,
                text: res.ok ? "Test notification sent to your phone." : (res.error ?? "Phone notification test failed."),
              });
            }}
            className="rounded border border-line px-2.5 py-1 text-fg hover:border-accent disabled:opacity-40"
          >
            Test phone notification
          </button>
          {testResult && (
            <span
              data-testid="phone-push-test-result"
              className={testResult.ok ? "text-ok" : "text-bad"}
            >
              {testResult.text}
            </span>
          )}
        </div>
      )}
    </SettingsSection>
  );
}

/** A tap on a notification opens its card, on a phone that was added to ARIA (D111). */
function PushLinks({ provider, onSaved }: { provider: PhonePushProvider; onSaved: (msg: string) => void }) {
  const on = useAria((s) => s.attention.phonePushLinks === true);
  const setAttention = useAria((s) => s.setAttention);
  const lan = useAria((s) => s.lan);
  useEffect(() => {
    // Without an answer there's just no hint about what's missing.
    window.aria.getLanState?.().then((state) => useAria.setState({ lan: state })).catch(() => undefined);
  }, []);
  const ready = lan?.enabled === true && lan.devices.length > 0;
  const service = provider === "ntfy" ? "your ntfy server" : "Pushover";
  return (
    <div className="space-y-1 text-xs">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="phone-push-links"
          checked={on}
          onChange={(e) => {
            const next = e.target.checked;
            void setAttention({ phonePushLinks: next }).then((ok) => ok && onSaved(next ? "A tap on a notification opens its card." : "Notifications have no link to ARIA."));
          }}
        />
        A tap on a notification opens its card in ARIA
      </label>
      <p className="text-muted">
        Your PC&apos;s address on your network then goes through {service}. It lets nobody in: only a device you added can open it, on the same network as the PC.
      </p>
      {on && lan && !ready && (
        <p className="text-warn" data-testid="phone-push-links-missing">
          Add your phone first, in Customize › General › Devices. Until then notifications have no link.
        </p>
      )}
    </div>
  );
}

/**
 * Two-way Telegram relay section in Customize › Notifications (Phase 8B, PLAN.md §4.7, §10 Phase 8B, D74).
 */
function TelegramSection({ onSaved }: { onSaved: (msg: string) => void }) {
  const attention = useAria((s) => s.attention);
  const telegram = useAria((s) => s.telegram);
  const setAttention = useAria((s) => s.setAttention);
  const setTelegramBotToken = useAria((s) => s.setTelegramBotToken);
  const testTelegramRelay = useAria((s) => s.testTelegramRelay);

  const enabled = attention.telegramEnabled === true;
  const outboundScope = attention.telegramOutboundScope ?? "all";
  const [chatId, setChatId] = useState(attention.telegramChatId ?? "");
  const [botToken, setBotToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setChatId(attention.telegramChatId ?? "");
  }, [attention.telegramChatId]);

  const statusText =
    telegram.state === "polling"
      ? `Polling${telegram.botUsername ? ` (@${telegram.botUsername})` : ""}`
      : telegram.state === "starting"
        ? "Starting…"
        : telegram.state === "error"
          ? `Error: ${telegram.error ?? "connection failed"}`
          : "Off";

  return (
    <SettingsSection id="telegram" testId="telegram-section">
      <div className="flex items-center justify-between gap-2">
        <div className="font-medium">Telegram two-way relay</div>
        <span
          data-testid="telegram-status"
          data-state={telegram.state}
          className={`rounded px-2 py-0.5 text-xs ${
            telegram.state === "polling"
              ? "bg-ok/15 text-ok"
              : telegram.state === "error"
                ? "bg-bad/15 text-bad"
                : "bg-raised text-muted"
          }`}
        >
          {statusText}
        </span>
      </div>

      <label className="flex items-center gap-2 font-medium text-xs">
        <input
          type="checkbox"
          data-testid="telegram-enabled"
          checked={enabled}
          onChange={(e) => {
            const next = e.target.checked;
            void setAttention({ telegramEnabled: next }).then((ok) => {
              if (ok) {
                onSaved(next ? "Telegram two-way relay is enabled." : "Telegram two-way relay is off.");
              }
            });
          }}
        />
        Enable two-way Telegram relay
      </label>
      <p className="text-xs text-muted">
        Chat with ARIA, answer task questions (<code className="font-mono">Q-1</code>), approve permissions (<code className="font-mono">approve P-1</code>), or message a task (<code className="font-mono">@slug</code>) from a private 1:1 Telegram bot chat. Only messages from your numeric Chat / User ID are accepted.
      </p>

      <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-3 text-xs">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block text-muted">
            Authorized numeric Chat / User ID
            <input
              type="text"
              data-testid="telegram-chat-id"
              value={chatId}
              placeholder="123456789"
              onChange={(e) => setChatId(e.target.value)}
              className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
            />
          </label>
          <label className="block text-muted">
            Outbound notifications scope
            <select
              data-testid="telegram-outbound-scope"
              value={outboundScope}
              onChange={(e) => {
                const next = e.target.value as PhonePushScope;
                void setAttention({ telegramOutboundScope: next }).then((ok) => {
                  if (ok) onSaved("Updated Telegram outbound scope.");
                });
              }}
              className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
            >
              <option value="all">Milestones and blocking items</option>
              <option value="blocking">Only blocking items (questions, approvals, failures)</option>
            </select>
          </label>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="telegram-save"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await setAttention({ telegramChatId: chatId.trim() });
              setBusy(false);
              if (ok) onSaved("Saved Telegram Chat ID.");
            }}
            className="rounded bg-accent px-2.5 py-1 text-white disabled:opacity-40"
          >
            Save Telegram settings
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-2 pt-1">
          <label className="min-w-[200px] flex-1 text-muted">
            Bot token ({attention.hasTelegramBotToken ? "saved in OS keychain" : "not set"})
            <input
              type="password"
              data-testid="telegram-bot-token"
              value={botToken}
              placeholder={attention.hasTelegramBotToken ? "••••••••••••••••" : "123456:ABC-DEF…"}
              onChange={(e) => setBotToken(e.target.value)}
              className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
            />
          </label>
          <button
            type="button"
            data-testid="telegram-token-save"
            disabled={busy || !botToken.trim()}
            onClick={async () => {
              setBusy(true);
              const ok = await setTelegramBotToken(botToken.trim());
              setBusy(false);
              if (ok) {
                setBotToken("");
                onSaved("Saved Telegram bot token in OS keychain.");
              }
            }}
            className="rounded border border-line px-2.5 py-1 text-fg hover:border-accent disabled:opacity-40"
          >
            Save token
          </button>
          {attention.hasTelegramBotToken && (
            <button
              type="button"
              data-testid="telegram-token-clear"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const ok = await setTelegramBotToken(null);
                setBusy(false);
                if (ok) onSaved("Cleared Telegram bot token.");
              }}
              className="rounded border border-line px-2.5 py-1 text-muted hover:border-bad hover:text-bad disabled:opacity-40"
            >
              Clear token
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            data-testid="telegram-test"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setTestResult(null);
              const res = await testTelegramRelay();
              setBusy(false);
              setTestResult({
                ok: res.ok,
                text: res.ok
                  ? `Connected${res.botUsername ? ` as @${res.botUsername}` : ""} and sent test message.`
                  : (res.error ?? "Telegram relay test failed."),
              });
            }}
            className="rounded border border-line px-2.5 py-1 text-fg hover:border-accent disabled:opacity-40"
          >
            Test Telegram relay
          </button>
          {testResult && (
            <span
              data-testid="telegram-test-result"
              className={testResult.ok ? "text-ok" : "text-bad"}
            >
              {testResult.text}
            </span>
          )}
        </div>
      </div>
    </SettingsSection>
  );
}

/**
 * Proactive Outlook email alerts section in Customize › Notifications.
 */
function OutlookSection({ onSaved }: { onSaved: (msg: string) => void }) {
  const attention = useAria((s) => s.attention);
  const setAttention = useAria((s) => s.setAttention);

  const enabled = attention.outlookWatchEnabled !== false;
  const triageMode = attention.outlookTriageMode ?? "rules_and_utility";
  const [pollMinutes, setPollMinutes] = useState(String(attention.outlookPollMinutes ?? 5));
  const [vipInput, setVipInput] = useState((attention.outlookVipSenders ?? []).join(", "));
  const [ignoreInput, setIgnoreInput] = useState((attention.outlookIgnoreSenders ?? []).join(", "));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPollMinutes(String(attention.outlookPollMinutes ?? 5));
    setVipInput((attention.outlookVipSenders ?? []).join(", "));
    setIgnoreInput((attention.outlookIgnoreSenders ?? []).join(", "));
  }, [attention.outlookPollMinutes, attention.outlookVipSenders, attention.outlookIgnoreSenders]);

  const pollVal = Number(pollMinutes);
  const pollValid = Number.isInteger(pollVal) && pollVal >= 1 && pollVal <= 60;

  return (
    <SettingsSection id="outlook" testId="outlook-section">
      <div className="font-medium">Outlook email alerts</div>
      <label className="flex items-center gap-2 font-medium text-xs">
        <input
          type="checkbox"
          data-testid="outlook-watch-enabled"
          checked={enabled}
          onChange={(e) => {
            const next = e.target.checked;
            void setAttention({ outlookWatchEnabled: next }).then((ok) => {
              if (ok) {
                onSaved(next ? "Outlook email watcher is on." : "Outlook email watcher is off.");
              }
            });
          }}
        />
        Watch unread Outlook emails and ping me when something needs my attention
      </label>
      <p className="text-xs text-muted">
        Polls <code className="font-mono">Work IQ Mail</code> or <code className="font-mono">workiq</code> for unread emails, filters out automated noise, and uses plain-code rules + your optional Utility model to surface emails that need a reply or action from you.
      </p>

      <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-3 text-xs">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block text-muted">
            Triage mode
            <select
              data-testid="outlook-triage-mode"
              value={triageMode}
              onChange={(e) => {
                const next = e.target.value as OutlookMailTriageMode;
                void setAttention({ outlookTriageMode: next }).then((ok) => {
                  if (ok) {
                    onSaved(
                      next === "rules_and_utility"
                        ? "Using plain-code filter + Utility model triage."
                        : "Using plain-code rules only (zero AI credits).",
                    );
                  }
                });
              }}
              className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
            >
              <option value="rules_and_utility">Two-stage: plain-code pre-filter + Utility model triage</option>
              <option value="rules_only">Plain-code rules only (zero AI credits)</option>
            </select>
          </label>
          <label className="block text-muted">
            Check interval (1–60 minutes)
            <input
              type="number"
              min={1}
              max={60}
              data-testid="outlook-poll-minutes"
              value={pollMinutes}
              onChange={(e) => setPollMinutes(e.target.value)}
              className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
            />
          </label>
        </div>

        <label className="block text-muted">
          VIP senders (comma-separated emails or names — always ping as Urgent)
          <input
            type="text"
            data-testid="outlook-vip-senders"
            value={vipInput}
            placeholder="alice@example.com, Thomas"
            onChange={(e) => setVipInput(e.target.value)}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
          />
        </label>

        <label className="block text-muted">
          Ignored senders or subjects (comma-separated)
          <input
            type="text"
            data-testid="outlook-ignore-senders"
            value={ignoreInput}
            placeholder="newsletter@, Daily Digest"
            onChange={(e) => setIgnoreInput(e.target.value)}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
          />
        </label>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            data-testid="outlook-save"
            disabled={busy || !pollValid}
            onClick={async () => {
              setBusy(true);
              const vips = vipInput
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 50);
              const ignores = ignoreInput
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 50);
              const ok = await setAttention({
                outlookPollMinutes: pollVal,
                outlookVipSenders: vips,
                outlookIgnoreSenders: ignores,
              });
              setBusy(false);
              if (ok) onSaved("Saved Outlook email watcher settings.");
            }}
            className="rounded bg-accent px-2.5 py-1 text-white disabled:opacity-40"
          >
            Save Outlook settings
          </button>
        </div>
      </div>
    </SettingsSection>
  );
}

/**
 * Customize › Notifications (PLAN.md §4.5, §5.5, D25, D81): Focus mode, when the "while you were away" card shows, and
 * the ways ARIA reaches you away from your desk (Outlook alerts, phone push, Telegram). Toasts only ever come while
 * you're away from ARIA.
 */
export function CustomizeNotifications() {
  const attention = useAria((s) => s.attention);
  const setAttention = useAria((s) => s.setAttention);
  const actionError = useAria((s) => s.actionError);
  const [minutes, setMinutes] = useState(String(attention.awayMinutes ?? 15));
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    if (attention.awayMinutes !== null) setMinutes(String(attention.awayMinutes));
  }, [attention.awayMinutes]);
  const value = Number(minutes);
  const valid = Number.isInteger(value) && value >= 1 && value <= 1440;
  const save = async (patch: Parameters<typeof setAttention>[0], done: string) => {
    setSaved(null);
    if (await setAttention(patch)) setSaved(done);
  };
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl space-y-5 p-6 phone:p-3 text-sm">
        <SettingsStatus saved={saved} error={actionError} savedTestId="notifications-saved">
          <SettingsSection id="focus-mode" className="space-y-1">
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" data-testid="notifications-focus" checked={attention.focusMode} onChange={(e) => void save({ focusMode: e.target.checked }, e.target.checked ? "Focus mode is on." : "Focus mode is off.")} />
              Focus mode
            </label>
            <p className="text-xs text-muted">
              While you're away, only questions, approvals, plans, budget pauses and failures pop up. Finished tasks wait for the "while you were away" card, which then shows when you come back, however long you were gone. Also in the chat header and the tray menu.
            </p>
          </SettingsSection>
          <SettingsSection id="away-summary" className="space-y-1.5">
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                data-testid="away-enabled"
                checked={attention.awayMinutes !== null}
                onChange={(e) => void save({ awayMinutes: e.target.checked ? (valid ? value : 15) : null }, e.target.checked ? "The summary is on." : "The summary is off (it still shows after Focus mode held something back).")}
              />
              "While you were away" summary
            </label>
            <div className="flex items-center gap-2 text-xs text-muted phone:flex-wrap">
              <span>When I come back after</span>
              <input
                data-testid="away-minutes"
                aria-label="Minutes away"
                type="number"
                min={1}
                max={1440}
                value={minutes}
                disabled={attention.awayMinutes === null}
                onChange={(e) => {
                  setMinutes(e.target.value);
                  setSaved(null);
                }}
                className="w-20 rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent disabled:opacity-50"
              />
              <span className="phone:basis-3/4">minutes or more away, one card sums up what finished, failed and needs you.</span>
              <button
                data-testid="away-save"
                disabled={attention.awayMinutes === null || !valid || value === attention.awayMinutes}
                onClick={() => void save({ awayMinutes: value }, `Saved: after ${value} minute${value === 1 ? "" : "s"}.`)}
                className="rounded bg-accent px-2 py-1 text-white disabled:opacity-40"
              >
                Save
              </button>
            </div>
            {!valid && attention.awayMinutes !== null && <div className="text-xs text-bad">Between 1 and 1440 minutes.</div>}
          </SettingsSection>
          <OutlookSection onSaved={(msg) => setSaved(msg)} />
          <PhonePushSection onSaved={(msg) => setSaved(msg)} />
          <TelegramSection onSaved={(msg) => setSaved(msg)} />
          <SettingsSection id="toasts" className="space-y-1 text-xs text-muted">
            <div className="text-sm font-medium text-fg">Toasts</div>
            <p>
              Toasts come only while you're away: the window isn't in front, the screen is locked, the PC sleeps, or there's been no input for 5 minutes. While ARIA is in front, the cards and the "needs you" count show everything.
            </p>
            <p>Windows may only show toasts for an installed app (one with a Start Menu shortcut). While ARIA runs from its source folder they may not appear; the chat and the tray dot still show everything.</p>
          </SettingsSection>
        </SettingsStatus>
      </div>
    </div>
  );
}
