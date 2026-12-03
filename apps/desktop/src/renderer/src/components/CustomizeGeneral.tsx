/**
 * Customize › General (D81): how ARIA starts with Windows, its global shortcut, voice, and updates. These were under
 * Notifications, where nobody looked for them.
 */
import {
  isPrereleaseVersion,
  type SpokenAnnouncementsScope,
  type SttProvider,
  type TtsProvider,
  type UpdateChannel,
  type UpdateCheckResult,
} from "@aria/protocol";
import { useEffect, useState } from "react";
import { useAria } from "../store";
import { listSystemVoices, speakAnnouncement } from "../voice";
import { SettingsSection, SettingsStatus } from "./Settings";

/** Start at login, start minimized, and the quick prompt's global hotkey (Phase 6C, PLAN.md §4.1, §5.5). */
function DesktopSection({ onSaved }: { onSaved: (msg: string | null) => void }) {
  const attention = useAria((s) => s.attention);
  const setAttention = useAria((s) => s.setAttention);
  const save = async (patch: Parameters<typeof setAttention>[0], done: string) => {
    onSaved(null);
    if (await setAttention(patch)) onSaved(done);
  };
  return (
    <SettingsSection id="desktop" testId="desktop-section" className="space-y-2">
      <div className="font-medium">Desktop & shortcuts</div>
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          data-testid="start-at-login"
          checked={attention.startAtLogin === true}
          onChange={(e) =>
            void save(
              { startAtLogin: e.target.checked },
              e.target.checked ? "ARIA will start when you sign in to Windows." : "Start at login is off.",
            )
          }
        />
        Start ARIA when I sign in to Windows
      </label>
      <p className="text-xs text-muted">
        Launches ARIA automatically on Windows sign-in. Also available in the system tray menu.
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
        Starts quietly in the tray when Windows boots without popping up the main window until you open it or press <kbd className="font-mono">Ctrl+Alt+Space</kbd>.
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
        Opens the Spotlight-style quick prompt bar from anywhere without conflicting with editor completion like Visual Studio IntelliSense (<kbd className="font-mono">Ctrl+Space</kbd> still works while ARIA is focused).
      </p>
    </SettingsSection>
  );
}

/**
 * Voice section in Customize › General (D81) (Phase 6D, PLAN.md §4.7, §5.5, §10 Phase 6D):
 * Spoken announcements (`speechSynthesis` or cloud TTS) and Push-to-talk transcription (`whisper.cpp` or cloud STT).
 */
function VoiceSection({ onSaved }: { onSaved: (msg: string) => void }) {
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

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-fg">
          Speech output (TTS)
          <select
            data-testid="voice-tts-provider"
            value={ttsProvider}
            onChange={(e) => {
              const next = e.target.value as TtsProvider;
              void setAttention({ ttsProvider: next }).then((ok) => {
                if (ok) onSaved(next === "system" ? "Using Windows system voice." : "Using cloud TTS.");
              });
            }}
            className="mt-1 block w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-accent"
          >
            <option value="system">System voice (Windows speechSynthesis · free)</option>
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

      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="min-w-[180px] flex-1 font-medium text-fg">
          Voice name {ttsProvider === "system" && voices.length > 0 ? `(e.g. ${voices[0]!.name})` : "(optional)"}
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
            Executable path (<code className="font-mono">whisper-cli.exe</code> or <code className="font-mono">main.exe</code>)
            <input
              type="text"
              data-testid="voice-whisper-bin"
              value={whisperBin}
              placeholder="C:\tools\whisper\whisper-cli.exe"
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
              placeholder="C:\tools\whisper\models\ggml-base.en.bin"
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
              API key ({attention.hasVoiceCloudApiKey ? "saved in OS keychain" : "not set"})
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
                  onSaved("Saved cloud voice API key in OS keychain.");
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
function checkResultText(result: UpdateCheckResult, channel: UpdateChannel): string {
  if (result.status === "available") {
    const preview = result.update.prerelease ? " (preview)" : "";
    return `ARIA v${result.update.version}${preview} is available: the bar at the top of the window has it.`;
  }
  if (result.status === "latest") return channel === "preview" ? "You have the latest version, previews included." : "You have the latest version.";
  return `Couldn't check. ${result.reason}`;
}

/** The update channels (D93), as the Updates section offers them. */
const CHANNELS: ReadonlyArray<{ value: UpdateChannel; label: string; hint: string }> = [
  { value: "stable", label: "Stable", hint: "Releases only. The default." },
  {
    value: "preview",
    label: "Preview (beta)",
    hint: "Pre-releases too: new features to try before they're in a release, with the bugs that may come with them. ARIA offers whichever is newest.",
  },
];

/**
 * Updates (D80): whether ARIA checks for a newer release by itself, and Check now. The update channel (D93): Stable,
 * or Preview for pre-releases too.
 */
function UpdatesSection({ onSaved }: { onSaved: (msg: string) => void }) {
  const auto = useAria((s) => s.attention.autoUpdateCheck !== false);
  const channel: UpdateChannel = useAria((s) => (s.attention.updateChannel === "preview" ? "preview" : "stable"));
  const appVersion = useAria((s) => s.appVersion);
  const setAttention = useAria((s) => s.setAttention);
  const checkForUpdates = useAria((s) => s.checkForUpdates);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const toggle = async (on: boolean) => {
    if (await setAttention({ autoUpdateCheck: on })) {
      onSaved(on ? "ARIA checks for updates by itself." : "ARIA checks for updates only when you press Check now.");
    }
  };
  const pick = async (next: UpdateChannel) => {
    if (next === channel) return;
    if (!(await setAttention({ updateChannel: next }))) return;
    // What Check now found was for the other channel.
    setResult(null);
    if (next === "stable") onSaved("ARIA offers releases only.");
    else onSaved(auto ? "ARIA offers preview releases too, and is checking for one." : "ARIA offers preview releases too. Press Check now to look for one.");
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
        Check for ARIA updates automatically
      </label>
      <p className="text-xs text-muted">
        ARIA reads its latest release on GitHub, without signing in, when it starts, every 6 hours and after the PC wakes. A newer one shows in a bar at the top of the window and in the tray menu. Off: only when you press Check now.
      </p>
      <fieldset className="space-y-1.5 pt-1" data-testid="update-channel">
        <legend className="mb-1 text-xs text-muted">Update channel</legend>
        {CHANNELS.map((c) => (
          <label key={c.value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="update-channel"
              data-testid={`update-channel-${c.value}`}
              className="mt-1"
              checked={channel === c.value}
              onChange={() => void pick(c.value)}
            />
            <span>
              {c.label}
              <span className="block text-xs text-muted">{c.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {channel === "stable" && isPrereleaseVersion(appVersion) && (
        <p className="text-xs text-warn" data-testid="update-channel-on-preview">
          You run a preview, v{appVersion}. On Stable, ARIA keeps it until a newer release is out: it never installs an older version.
        </p>
      )}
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
        <span className="text-muted">You have ARIA v{appVersion}.</span>
        {result && (
          <span data-testid="update-check-result" data-status={result.status} className={result.status === "failed" ? "text-bad" : result.status === "available" ? "text-warn" : "text-ok"}>
            {checkResultText(result, channel)}
          </span>
        )}
      </div>
    </SettingsSection>
  );
}

export function CustomizeGeneral() {
  const actionError = useAria((s) => s.actionError);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl space-y-5 p-6 text-sm">
        <SettingsStatus saved={saved} error={actionError} savedTestId="general-saved">
          <DesktopSection onSaved={setSaved} />
          <VoiceSection onSaved={setSaved} />
          <UpdatesSection onSaved={setSaved} />
        </SettingsStatus>
      </div>
    </div>
  );
}
