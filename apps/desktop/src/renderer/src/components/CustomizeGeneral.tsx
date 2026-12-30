/**
 * Customize › General (D81): how ARIA starts with Windows, its global shortcut, voice, and updates. These were under
 * Notifications, where nobody looked for them.
 */
import {
  ARIA_RELEASES_PAGE,
  PRODUCT_NAMES,
  type AppEdition,
  type KeyStoreState,
  type SpokenAnnouncementsScope,
  type SttProvider,
  type TtsProvider,
  type UpdateCheckResult,
} from "@aria/protocol";
import { useEffect, useState } from "react";
import { openPage } from "../openPage";
import { useAria } from "../store";
import { isRemote, isServer, onServer } from "../pc";
import { chooseVoice, listSystemVoices, speakAnnouncement } from "../voice";
import { Button } from "./CardParts";
import { DevicesSection } from "./CustomizeDevices";
import { SettingsSection, SettingsStatus } from "./Settings";
import { useWords } from "../words";

/** Start at login, start minimized, and the quick prompt's global hotkey (Phase 6C, PLAN.md §4.1, §5.5). */
function DesktopSection({ onSaved }: { onSaved: (msg: string | null) => void }) {
  const words = useWords();
  const attention = useAria((s) => s.attention);
  const setAttention = useAria((s) => s.setAttention);
  const save = async (patch: Parameters<typeof setAttention>[0], done: string) => {
    onSaved(null);
    if (await setAttention(patch)) onSaved(done);
  };
  return (
    <SettingsSection id="desktop" testId="desktop-section" className="space-y-2">
      <div className="font-medium">Desktop & shortcuts</div>
      {isRemote() && <p className="text-xs text-muted">These are about ARIA on your PC, not on this device.</p>}
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          data-testid="start-at-login"
          checked={attention.startAtLogin === true}
          onChange={(e) =>
            void save(
              { startAtLogin: e.target.checked },
              e.target.checked ? `ARIA will start when you ${words.signInTo}.` : "Start at login is off.",
            )
          }
        />
        Start ARIA when I {words.signInTo}
      </label>
      <p className="text-xs text-muted">
        {words.startAtLoginHint}
      </p>
      <label className={`flex items-center gap-2 pl-5 font-medium ${attention.startAtLogin === true ? "" : "opacity-50"}`}>
        <input
          type="checkbox"
          data-testid="start-minimized"
          checked={attention.startMinimized !== false}
          disabled={attention.startAtLogin !== true}
          onChange={(e) =>
            void save(
              { startMinimized: e.target.checked },
              e.target.checked
                ? "ARIA will start minimized in the system tray on sign-in."
                : "ARIA will open its main window on sign-in.",
            )
          }
        />
        Start minimized in the system tray on sign-in
      </label>
      <p className="pl-5 text-xs text-muted">
        {words.startHiddenHint} <kbd className="font-mono">Ctrl+Alt+Space</kbd>.
      </p>
      <label className="flex items-center gap-2 pt-1 font-medium">
        <input
          type="checkbox"
          data-testid="quick-prompt-hotkey"
          checked={attention.quickPromptHotkey !== false}
          onChange={(e) =>
            void save(
              { quickPromptHotkey: e.target.checked },
              e.target.checked
                ? "Global Ctrl+Alt+Space quick prompt hotkey is on."
                : "Global Ctrl+Alt+Space hotkey is off (Ctrl+Space still works inside the ARIA window).",
            )
          }
        />
        Global quick prompt bar hotkey (<kbd className="rounded border border-line px-1 py-px font-mono text-xs">Ctrl+Alt+Space</kbd>)
      </label>
      <p className="text-xs text-muted">
        Opens the Spotlight-style quick prompt bar from anywhere without conflicting with editor completion like {words.completionOf} (<kbd className="font-mono">Ctrl+Space</kbd> still works while ARIA is focused).
      </p>
      <OnThisDesktop save={save} />
    </SettingsSection>
  );
}

/** What a Linux desktop may not have, and what ARIA does then. Nothing on Windows. */
function OnThisDesktop({ save }: { save: (patch: { closeWithoutTray: "keep" | "quit" | null }, done: string) => Promise<void> }) {
  const pc = useAria((s) => s.pc);
  const closing = useAria((s) => s.attention.closeWithoutTray) ?? "ask";
  if (pc?.platform !== "linux") return null;
  return (
    <div className="space-y-2 pt-1 text-xs text-muted">
      {pc.quickPromptCommand && (
        <div data-testid="quick-prompt-command">
          {pc.hotkey === false ? "This desktop doesn't let ARIA have that hotkey. " : "Some desktops don't let a program have a hotkey. "}
          In your desktop's own keyboard settings you can give any keys to this command:
          <code className="mt-1 block select-all break-all rounded border border-line bg-canvas px-2 py-1 font-mono text-fg">{pc.quickPromptCommand}</code>
        </div>
      )}
      <label className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-fg">When I close the window and there's no tray</span>
        <select
          data-testid="close-without-tray"
          value={closing}
          onChange={(e) => {
            const next = e.target.value as "ask" | "keep" | "quit";
            void save(
              { closeWithoutTray: next === "ask" ? null : next },
              next === "keep" ? "ARIA keeps running. Start it again to get the window back." : next === "quit" ? "Closing the window quits ARIA." : "ARIA asks you.",
            );
          }}
          className="rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
        >
          <option value="ask">Ask me</option>
          <option value="keep">Keep ARIA running</option>
          <option value="quit">Quit ARIA</option>
        </select>
      </label>
      <p data-testid="tray-here">
        {pc.tray === false
          ? "This desktop shows no tray icons now. While ARIA keeps running, starting it again brings the window back."
          : "This desktop has a tray: closing the window leaves ARIA there."}
      </p>
      {pc.idle === false && (
        <p data-testid="idle-unknown">This desktop doesn't tell ARIA how long you've been idle. ARIA takes you as there while its window is in front and the screen isn't locked.</p>
      )}
    </div>
  );
}

const KEYS_NOW: Record<KeyStoreState["state"], string> = {
  asking: "ARIA is asking your keyring for its key.",
  keyring: "Your keys and tokens are encrypted, and your desktop's keyring keeps the key.",
  locked: "Your keyring is locked: ARIA can't reach its keys yet. Answer your desktop's question for the password, and ARIA goes on by itself.",
  refused: "Your keyring stayed locked, so ARIA can't reach its keys. The rest works.",
  none: "This desktop has no keyring, so ARIA keeps no keys or tokens, and other devices can't use it either.",
  file: "Your keys and tokens are encrypted, and the key is in a file that only you can read.",
};

/** Where ARIA keeps your keys and tokens, on Linux: the desktop's keyring, or a file of its own when you say so. */
function KeysSection() {
  const keys = useAria((s) => s.pc?.keys);
  const setKeyStore = useAria((s) => s.setKeyStore);
  const platform = useAria((s) => s.pc?.platform);
  if (platform !== "linux" || !keys) return null;
  return <Keys keys={keys} change={setKeyStore} remote={isRemote()} />;
}

/** Also in the app's own settings, when no ARIA runs here (shell/AppSettings.tsx). */
export function Keys({ keys, change, remote }: { keys: KeyStoreState; change: (to: "unlock" | "file" | "keyring") => Promise<string | null>; remote: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (to: "unlock" | "file" | "keyring") => {
    setBusy(true);
    setError(await change(to));
    setBusy(false);
  };
  const button = "rounded border border-line px-2.5 py-1 text-xs text-fg hover:border-accent disabled:opacity-40";
  return (
    <SettingsSection id="keys" testId="keys-section" className="space-y-2">
      <div className="font-medium">Your keys</div>
      <p className={`text-xs ${keys.state === "locked" || keys.state === "refused" || keys.state === "none" ? "text-warn" : "text-muted"}`} data-testid="keys-state" data-state={keys.state}>
        {KEYS_NOW[keys.state]}
      </p>
      {remote ? (
        <p className="text-xs text-muted">You can change this on the PC itself.</p>
      ) : (
        <>
          {keys.state === "refused" && (
            <button type="button" data-testid="keys-unlock" className={button} disabled={busy} onClick={() => void go("unlock")}>
              Ask for the keyring again
            </button>
          )}
          {keys.state === "none" && (
            <div className="space-y-2 text-xs text-muted">
              <p>
                Best is a keyring: install <code className="font-mono">gnome-keyring</code> or KeePassXC, or turn on KDE's wallet, and start ARIA again. Or ARIA keeps its key in a file:
              </p>
              <p>
                That's weaker. The file is in your home folder (<code className="break-all font-mono">{keys.file}</code>). Other users of this PC can't read it, but every program you start can, and a
                backup of your home folder has both your keys and the file that opens them.
              </p>
              <div className="flex gap-2">
                <button type="button" data-testid="keys-use-file" className={button} disabled={busy} onClick={() => void go("file")}>
                  Use a key file
                </button>
                <button type="button" data-testid="keys-look-again" className={button} disabled={busy} onClick={() => void go("unlock")}>
                  Look for a keyring again
                </button>
              </div>
            </div>
          )}
          {keys.state === "file" && (
            <div className="space-y-2 text-xs text-muted">
              <p>
                <code className="break-all font-mono">{keys.file}</code>. A backup of your home folder has both your keys and this file.
              </p>
              {keys.keyringFound && (
                <button type="button" data-testid="keys-use-keyring" className={button} disabled={busy} onClick={() => void go("keyring")}>
                  Move the key to your keyring
                </button>
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p className="text-xs text-bad" role="alert" data-testid="keys-error">
          {error}
        </p>
      )}
    </SettingsSection>
  );
}

/**
 * Voice section in Customize › General (D81) (Phase 6D, PLAN.md §4.7, §5.5, §10 Phase 6D):
 * Spoken announcements (`speechSynthesis` or cloud TTS) and Push-to-talk transcription (`whisper.cpp` or cloud STT).
 */
function VoiceSection({ onSaved }: { onSaved: (msg: string) => void }) {
  const words = useWords();
  const attention = useAria((s) => s.attention);
  const setAttention = useAria((s) => s.setAttention);
  const setVoiceCloudApiKey = useAria((s) => s.setVoiceCloudApiKey);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => listSystemVoices());
  const [ttsVoice, setTtsVoice] = useState(attention.ttsVoice ?? "");
  const [ttsRate, setTtsRate] = useState(String(attention.ttsRate ?? 1));
  const [whisperBin, setWhisperBin] = useState(attention.whisperExecutablePath ?? "");
  const [whisperModel, setWhisperModel] = useState(attention.whisperModelPath ?? "");
  const [cloudEndpoint, setCloudEndpoint] = useState(attention.voiceCloudEndpoint ?? "");
  const [sttModel, setSttModel] = useState(attention.sttCloudModel ?? "");
  const [ttsModel, setTtsModel] = useState(attention.ttsCloudModel ?? "");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTtsVoice(attention.ttsVoice ?? "");
    setTtsRate(String(attention.ttsRate ?? 1));
    setWhisperBin(attention.whisperExecutablePath ?? "");
    setWhisperModel(attention.whisperModelPath ?? "");
    setCloudEndpoint(attention.voiceCloudEndpoint ?? "");
    setSttModel(attention.sttCloudModel ?? "");
    setTtsModel(attention.ttsCloudModel ?? "");
  }, [
    attention.ttsVoice,
    attention.ttsRate,
    attention.whisperExecutablePath,
    attention.whisperModelPath,
    attention.voiceCloudEndpoint,
    attention.sttCloudModel,
    attention.ttsCloudModel,
  ]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const refresh = () => setVoices(listSystemVoices());
    window.speechSynthesis.addEventListener?.("voiceschanged", refresh);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", refresh);
  }, []);

  const spoken = attention.spokenAnnouncements ?? "off";
  const ttsProvider = attention.ttsProvider ?? "system";
  const sttProvider = attention.sttProvider ?? "whisper.cpp";
  const rateNum = Number(ttsRate);
  const rateValid = Number.isFinite(rateNum) && rateNum >= 0.5 && rateNum <= 2.0;

  return (
    <SettingsSection id="voice" testId="voice-section">
      <div className="font-medium">Voice & push-to-talk</div>
      {isServer() ? (
        <p className="text-xs text-muted">Each of your devices speaks for itself, while ARIA is on its screen. You choose there what it says: under Devices above, or in More › This device on a phone.</p>
      ) : (
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-fg">
          Spoken announcements
          <select
            data-testid="voice-spoken"
            value={spoken}
            onChange={(e) => {
              const next = e.target.value as SpokenAnnouncementsScope;
              void setAttention({ spokenAnnouncements: next }).then((ok) => {
                if (ok) {
                  onSaved(
                    next === "off"
                      ? "Spoken announcements are off."
                      : next === "blocking"
                        ? "ARIA will speak when something needs you."
                        : "ARIA will speak milestones and blocking items.",
                  );
                }
              });
            }}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-accent"
          >
            <option value="off">Off</option>
            <option value="blocking">Only when something needs me (questions, approvals, failures, reminders)</option>
            <option value="all">Milestones and blocking items (task done, CI/PR updates, and items needing me)</option>
          </select>
        </label>
        <p className="text-xs text-muted">
          Short spoken announcements ("Dark mode is done, 2 files changed"). Respects Focus mode for milestones and stays quiet while the PC is locked.
        </p>
      </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-fg">
          Speech output (TTS)
          <select
            data-testid="voice-tts-provider"
            value={ttsProvider}
            onChange={(e) => {
              const next = e.target.value as TtsProvider;
              void setAttention({ ttsProvider: next }).then((ok) => {
                if (ok) onSaved(next === "system" ? words.usingSystemVoice : "Using cloud TTS.");
              });
            }}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-accent"
          >
            <option value="system">{words.systemVoice}</option>
            <option value="cloud">Cloud TTS (OpenAI-compatible)</option>
          </select>
        </label>

        <label className="block text-xs font-medium text-fg">
          Push-to-talk transcription (STT)
          <select
            data-testid="voice-stt-provider"
            value={sttProvider}
            onChange={(e) => {
              const next = e.target.value as SttProvider;
              void setAttention({ sttProvider: next }).then((ok) => {
                if (ok) onSaved(next === "whisper.cpp" ? "Using local whisper.cpp for push-to-talk." : "Using cloud speech-to-text for push-to-talk.");
              });
            }}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-accent"
          >
            <option value="whisper.cpp">Local whisper.cpp</option>
            <option value="cloud">Cloud speech-to-text (OpenAI-compatible)</option>
          </select>
        </label>
      </div>

      {words.noSystemVoice && ttsProvider === "system" && voices.length === 0 && !isRemote() && (
        <p className="text-xs text-warn" data-testid="voice-none">
          {words.noSystemVoice}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2 text-xs">
        {/* The devices of a server each have voices of their own, so one name wouldn't fit them. */}
        <label className={`min-w-[180px] flex-1 font-medium text-fg ${isServer() && ttsProvider === "system" ? "hidden" : ""}`}>
          Voice name {ttsProvider === "system" && voices.length > 0 ? `(e.g. ${(chooseVoice(voices, undefined) ?? voices[0]!).name})` : "(optional)"}
          <input
            type="text"
            data-testid="voice-tts-voice"
            value={ttsVoice}
            placeholder={ttsProvider === "cloud" ? "alloy" : "Default system voice"}
            onChange={(e) => setTtsVoice(e.target.value)}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
          />
        </label>
        <label className="w-24 font-medium text-fg">
          Speed (0.5–2)
          <input
            type="number"
            step="0.1"
            min="0.5"
            max="2.0"
            data-testid="voice-tts-rate"
            value={ttsRate}
            onChange={(e) => setTtsRate(e.target.value)}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
          />
        </label>
        <button
          type="button"
          data-testid="voice-tts-save"
          disabled={!rateValid}
          onClick={() => {
            void setAttention({ ttsVoice: ttsVoice.trim(), ttsRate: rateNum }).then((ok) => {
              if (ok) onSaved("Saved voice output preferences.");
            });
          }}
          className="rounded border border-line px-2.5 py-1 text-fg hover:border-accent disabled:opacity-40"
        >
          Save voice
        </button>
        <button
          type="button"
          data-testid="voice-test-tts"
          onClick={() => {
            void speakAnnouncement(
              { id: `test-${Date.now()}`, text: "ARIA voice check: Dark mode toggle is done, tests pass.", priority: "test" },
              { ...attention, ttsVoice: ttsVoice.trim(), ttsRate: rateValid ? rateNum : 1 },
            );
          }}
          className="rounded border border-line px-2.5 py-1 text-muted hover:border-accent hover:text-fg"
        >
          Test voice
        </button>
      </div>

      {sttProvider === "whisper.cpp" && (
        <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-3 text-xs" data-testid="voice-whisper-config">
          <div className="font-medium text-fg">Local whisper.cpp paths</div>
          <label className="block text-muted">
            Executable path (
            {words.whisperPrograms.map((program, i) => (
              <span key={program}>
                {i > 0 && " or "}
                <code className="font-mono">{program}</code>
              </span>
            ))}
            )
            <input
              type="text"
              data-testid="voice-whisper-bin"
              value={whisperBin}
              placeholder={words.whisperExample}
              onChange={(e) => setWhisperBin(e.target.value)}
              className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
            />
          </label>
          <label className="block text-muted">
            GGML model path (<code className="font-mono">ggml-base.en.bin</code>)
            <input
              type="text"
              data-testid="voice-whisper-model"
              value={whisperModel}
              placeholder={words.whisperModelExample}
              onChange={(e) => setWhisperModel(e.target.value)}
              className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
            />
          </label>
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-muted">
              Hold or click the mic button in the chat or quick prompt bar (or press <kbd className="font-mono">Ctrl+Shift+Space</kbd>) to dictate.
            </span>
            <button
              type="button"
              data-testid="voice-whisper-save"
              onClick={() => {
                void setAttention({
                  whisperExecutablePath: whisperBin.trim(),
                  whisperModelPath: whisperModel.trim(),
                }).then((ok) => {
                  if (ok) onSaved("Saved whisper.cpp paths.");
                });
              }}
              className="rounded bg-accent px-2.5 py-1 text-white hover:bg-accent/90"
            >
              Save paths
            </button>
          </div>
        </div>
      )}

      {(sttProvider === "cloud" || ttsProvider === "cloud") && (
        <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-3 text-xs" data-testid="voice-cloud-config">
          <div className="font-medium text-fg">Cloud voice endpoint & credentials</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="block text-muted sm:col-span-1">
              Endpoint base URL
              <input
                type="text"
                data-testid="voice-cloud-endpoint"
                value={cloudEndpoint}
                placeholder="https://api.openai.com/v1"
                onChange={(e) => setCloudEndpoint(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
            <label className="block text-muted">
              STT model
              <input
                type="text"
                data-testid="voice-stt-model"
                value={sttModel}
                placeholder="whisper-1"
                onChange={(e) => setSttModel(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
            <label className="block text-muted">
              TTS model
              <input
                type="text"
                data-testid="voice-tts-model"
                value={ttsModel}
                placeholder="tts-1"
                onChange={(e) => setTtsModel(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="voice-cloud-save"
              onClick={() => {
                void setAttention({
                  voiceCloudEndpoint: cloudEndpoint.trim(),
                  sttCloudModel: sttModel.trim(),
                  ttsCloudModel: ttsModel.trim(),
                }).then((ok) => {
                  if (ok) onSaved("Saved cloud voice endpoint settings.");
                });
              }}
              className="rounded border border-line px-2.5 py-1 text-fg hover:border-accent"
            >
              Save endpoint
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <label className="min-w-[200px] flex-1 text-muted">
              API key ({attention.hasVoiceCloudApiKey ? `saved in ${words.keychain}` : "not set"})
              <input
                type="password"
                data-testid="voice-cloud-key"
                value={apiKeyInput}
                placeholder={attention.hasVoiceCloudApiKey ? "••••••••••••••••" : "Enter API key…"}
                onChange={(e) => setApiKeyInput(e.target.value)}
                className="mt-1 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent"
              />
            </label>
            <button
              type="button"
              data-testid="voice-cloud-key-save"
              disabled={busy || !apiKeyInput.trim()}
              onClick={async () => {
                setBusy(true);
                const ok = await setVoiceCloudApiKey(apiKeyInput.trim());
                setBusy(false);
                if (ok) {
                  setApiKeyInput("");
                  onSaved(`Saved cloud voice API key in ${words.keychain}.`);
                }
              }}
              className="rounded bg-accent px-2.5 py-1 text-white disabled:opacity-40"
            >
              Save key
            </button>
            {attention.hasVoiceCloudApiKey && (
              <button
                type="button"
                data-testid="voice-cloud-key-clear"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const ok = await setVoiceCloudApiKey(null);
                  setBusy(false);
                  if (ok) onSaved("Cleared cloud voice API key.");
                }}
                className="rounded border border-line px-2.5 py-1 text-muted hover:border-bad hover:text-bad disabled:opacity-40"
              >
                Clear key
              </button>
            )}
          </div>
        </div>
      )}
    </SettingsSection>
  );
}

/** What Check now found, in a line. */
function checkResultText(result: UpdateCheckResult, edition: AppEdition): string {
  if (result.status === "available") return `${PRODUCT_NAMES[edition]} v${result.update.version} is available: the bar at the top of the ${isServer() ? "page" : "window"} has it.`;
  if (result.status === "latest") return edition === "preview" ? "You have the latest preview." : "You have the latest version.";
  return `Couldn't check. ${result.reason}`;
}

/** The way in to an ARIA on another computer (docs/linux-plan.md, Phase I). The app's own window does it, so on another device it only says so. */
function ElsewhereSection() {
  const app = typeof window === "undefined" ? undefined : window.ariaApp;
  return (
    <SettingsSection id="elsewhere" testId="elsewhere-section" className="space-y-2">
      <div className="font-medium">ARIA on other computers</div>
      <p className="text-xs text-muted">ARIA&apos;s app can also open an ARIA that runs on your server or on another PC, next to this one or in its place.{!app && isRemote() && " That's set up in the app itself."}</p>
      {app && (
        <div className="flex flex-wrap gap-2">
          <Button testId="elsewhere-add" onClick={() => void app.do({ do: "panel", panel: { show: "add" } })}>
            Add an ARIA…
          </Button>
          <Button testId="elsewhere-app-settings" onClick={() => void app.do({ do: "panel", panel: { show: "app" } })}>
            The app&apos;s settings
          </Button>
        </div>
      )}
    </SettingsSection>
  );
}

/**
 * Updates (D80): whether the app checks for a newer version by itself, and Check now. Which versions it offers follows
 * from which app it is (D94): ARIA offers releases, ARIA Preview newer pre-releases. ARIA points at ARIA Preview, a
 * separate app to try new features in, and ARIA Preview says ARIA is there to fall back to.
 */
function UpdatesSection({ onSaved }: { onSaved: (msg: string) => void }) {
  const auto = useAria((s) => s.attention.autoUpdateCheck !== false);
  const edition = useAria((s) => s.appEdition);
  const name = PRODUCT_NAMES[edition];
  const appVersion = useAria((s) => s.appVersion);
  const canInstall = useAria((s) => s.canInstallUpdates);
  const setAttention = useAria((s) => s.setAttention);
  const checkForUpdates = useAria((s) => s.checkForUpdates);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const toggle = async (on: boolean) => {
    if (await setAttention({ autoUpdateCheck: on })) {
      onSaved(on ? `${name} checks for updates by itself.` : `${name} checks for updates only when you press Check now.`);
    }
  };
  const check = async () => {
    setChecking(true);
    setResult(null);
    try {
      setResult(await checkForUpdates());
    } finally {
      setChecking(false);
    }
  };
  return (
    <SettingsSection id="updates" testId="updates-section" className="space-y-1.5">
      <div className="font-medium">Updates</div>
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" data-testid="update-auto-check" checked={auto} onChange={(e) => void toggle(e.target.checked)} />
        Check for {name} updates automatically
      </label>
      <p className="text-xs text-muted">
        {edition === "preview"
          ? "ARIA Preview reads ARIA's pre-releases on GitHub, without signing in,"
          : "ARIA reads its latest release on GitHub, without signing in,"}{" "}
        {isServer()
          ? "when it starts and every 6 hours. A newer one shows in a bar at the top of the page. Off: only when you press Check now."
          : "when it starts, every 6 hours and after the PC wakes. A newer one shows in a bar at the top of the window and in the tray menu. Off: only when you press Check now."}
      </p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          data-testid="update-check-now"
          disabled={checking}
          onClick={() => void check()}
          className="rounded border border-line px-2 py-1 text-fg hover:border-accent disabled:opacity-40"
        >
          {checking ? "Checking…" : "Check now"}
        </button>
        <span className="text-muted">
          {isServer() ? "The server has" : "You have"} {name} v{appVersion}.
        </span>
        {result && (
          <span data-testid="update-check-result" data-status={result.status} className={result.status === "failed" ? "text-bad" : result.status === "available" ? "text-warn" : "text-ok"}>
            {checkResultText(result, edition)}
          </span>
        )}
      </div>
      {isServer() ? (
        <p className="pt-1 text-xs text-muted" data-testid="update-server">
          {canInstall
            ? `Update now has the server install it, after it has checked with GitHub what that version has to look like. When it doesn't keep running, the server goes back to the one before, with your data as it was. At the terminal: ${onServer("update")}`
            : "This ARIA can't install one itself: run the installer of the newer one on the server. It keeps everything."}
        </p>
      ) : edition === "preview" ? (
        <p className="pt-1 text-xs text-muted" data-testid="update-edition-preview">
          This is ARIA Preview: pre-releases, with new features to try before they're in a release and the bugs that may come with them. It updates only to newer previews, and keeps its own settings, tasks and worktrees. ARIA, if you have it installed, is a separate app that stays as it is: open it to fall back.
        </p>
      ) : (
        <div className="space-y-1 pt-1 text-xs" data-testid="update-edition-stable">
          <div className="font-medium text-fg">ARIA Preview</div>
          <p className="text-muted">
            To try new features before they're in a release, install ARIA Preview from a pre-release on GitHub. It's a separate app next to this one, with its own settings, tasks and worktrees, and it updates only to newer previews. This ARIA stays as it is, so you can always fall back to it.
          </p>
          <button
            type="button"
            data-testid="update-get-preview"
            onClick={() => openPage(ARIA_RELEASES_PAGE)}
            className="rounded border border-line px-2 py-1 text-fg hover:border-accent"
            title={ARIA_RELEASES_PAGE}
          >
            Get ARIA Preview
          </button>
        </div>
      )}
    </SettingsSection>
  );
}

export function CustomizeGeneral() {
  const actionError = useAria((s) => s.actionError);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl space-y-5 p-6 phone:p-3 text-sm">
        <SettingsStatus saved={saved} error={actionError} savedTestId="general-saved">
          {!isServer() && <DesktopSection onSaved={setSaved} />}
          <KeysSection />
          <DevicesSection onSaved={setSaved} />
          {!isServer() && <ElsewhereSection />}
          <VoiceSection onSaved={setSaved} />
          <UpdatesSection onSaved={setSaved} />
        </SettingsStatus>
      </div>
    </div>
  );
}
