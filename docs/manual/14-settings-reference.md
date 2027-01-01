# 14. Settings reference

This chapter lists every setting ARIA has, page by page, in the order of **Customize** (the menu on the left of the Customize
page). For each setting you find what it does, its default, and where to change it. Use it as a lookup: the chapter for each topic
explains the setting in more depth.

Some settings appear only on some systems or in some apps. These are marked:

- **Linux** only on Linux desktops.
- **Desktop** only when ARIA runs on a desktop, not on a server.
- **Preview only** only in ARIA Preview.

You can search for any setting: press **Ctrl+F** while **Customize** is open, and type a word from its name.

## General

**Customize › General**. How ARIA starts, its shortcuts, your devices, voice and updates.

### Desktop & shortcuts (Desktop)

| Setting | What it does | Default |
| --- | --- | --- |
| Start ARIA when I sign in | Starts ARIA when you sign in to your computer. (On Linux: "Start ARIA when I sign in".) | Off |
| Start it without its window then | When it starts at sign-in, ARIA goes into the tray without showing its window. | On |
| Ctrl+Alt+Space opens the quick prompt from any program | A shortcut that opens the quick prompt bar from any program. | On |
| When I close the window and there's no tray (Linux) | What happens when the window closes on a desktop without a tray: **Ask me**, **Keep ARIA running**, or **Quit ARIA**. | Ask me |

### Your keys (Linux)

Shows where ARIA keeps its keys and tokens. You can ask for the keyring again, use a key file instead (a weaker choice), move a key
from a file into the keyring, or look for a keyring again. See [chapter 11](11-safety-and-permissions.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Where your keys are kept | The desktop keyring when one is available, otherwise a key file | Keyring, when present |

### Devices

See [chapter 12](12-phone-and-other-computers.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Use ARIA from other devices on this network | Lets phones and other PCs on your network use ARIA in their browser | Off |
| PIN for sensitive changes | A 6 to 12 digit PIN that devices must enter for rules, the sandbox, keys, servers and plugins | None |
| Keep this PC awake while this is on | Stops the computer from sleeping while devices can reach it. The screen can still turn off. | Off |
| Devices (the list) | Each device's access: **Full control** or **Look only** | Set when you add a device |

### ARIA on other computers (Desktop)

| Setting | What it does | Default |
| --- | --- | --- |
| Add an ARIA | Opens an ARIA that runs on a server or another PC, next to this one | None |
| Run ARIA on this computer | Turns ARIA's work on this computer on or off, in the app's settings | On |

See [chapter 12](12-phone-and-other-computers.md).

### Voice & push-to-talk

See [chapter 9](09-notifications-and-voice.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Spoken announcements | **Off**, **Only when something needs me**, or **Milestones and blocking items** | Off |
| Speech output (TTS) | **System voice** or **Cloud TTS (OpenAI-compatible)** | System voice |
| Voice name | The voice to use, for the system voice | The system's default |
| Speed (0.5–2) | How fast ARIA speaks | 1 |
| Push-to-talk transcription (STT) | **Local whisper.cpp** or **Cloud speech-to-text (OpenAI-compatible)** | Local whisper.cpp |
| Executable path and GGML model path | Where whisper.cpp and its model are on this computer | Empty |
| Endpoint base URL | The address of the cloud service for voice | `https://api.openai.com/v1` |
| STT model and TTS model | The model names used by the cloud service | `whisper-1` and `tts-1` |
| API key (voice) | The key of the cloud voice service, kept in the keychain | None |

### Updates

See [chapter 15](15-data-updates-and-troubleshooting.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Check for ARIA updates automatically | Looks for a newer version when ARIA starts, every 6 hours, and after the computer wakes | On |
| Check now | Looks for a newer version right away | - |
| Get ARIA Preview | Opens the pre-release page, to install the separate ARIA Preview app | - |

## Models & budget

**Customize › Models & budget**. Which AI models ARIA uses, and what they may spend. See [chapter 10](10-models-and-budget.md).

| Setting | What it does | Default |
| --- | --- | --- |
| ARIA (the chat): Model | The model that answers you in the chat | Chosen at first start |
| ARIA (the chat): Reasoning effort | How long the model thinks before it answers | Set by the model |
| Who picks the profile for a task ARIA starts? | **Me**, **ARIA, within my profiles**, or **Ask me** | Me |
| Fix it uses | The profile for new fixes of failing checks | The default profile |
| Profiles: Name, Use it for | How the profile is called and when to use it | Default, Quick, Deep, CI fix |
| Profiles: Model and Reasoning effort | The model and its effort for the profile's tasks | Set for each starter profile |
| Profiles: Mode | **Autopilot**, **Interactive** or **Plan first** | Autopilot |
| Profiles: Pause a task at (AI credits) | The budget at which a task pauses and asks you | A starting limit, which you can change or remove |
| Profiles: Default agent | An agent used by the profile's tasks | None |
| Profiles: Extra instructions for the worker | Text added to every task of the profile | None |
| Daily AI-credit budget | A daily cap for warnings. It does not pause tasks. | No daily limit |
| Warning threshold (%) | When ARIA warns that the daily budget is near | 80 |
| Timekeeper: Model and Reasoning effort | The model that prepares timesheets | Set by you |
| Expected hours / day | Your usual working day, from 1 to 24 hours | 8 |
| Rounding (minutes) | The step to which times are rounded: 1, 5, 10, 15 or 30 | 15 |
| Workday start and Workday end | Your usual working hours | 09:00 and 17:00 |
| Daily draft time | When the daily timesheet draft is prepared | 16:30 |
| Other commit authors that count as yours | Extra names or email addresses that are yours, one per line | Empty |
| Utility model | A small, cheap model for the morning brief's summary, the AI rules and the Outlook AI sorting | Off |
| ARIA's own runtime (preview) | Where each kind of work runs: GitHub Copilot or ARIA's own runtime. Keys for Anthropic and OpenAI, local models from Ollama, and the AI-credit rate | Copilot, no keys, Ollama off |

## Permissions

**Customize › Permissions**. Where ARIA looks for projects, and what tasks may do on their own. See [chapter 11](11-safety-and-permissions.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Project folders | The folders ARIA scans for repositories. The first one is the default target for new clones. | None |
| Run tasks in the sandbox | Runs background tasks in the sandbox, where this computer can | On |
| Hosts sandboxed tasks may reach | The internet addresses a sandboxed task may use, one per line | npm, Yarn and NuGet registries |
| Local folders or files sandboxed tasks may read | Extra folders or files a sandboxed task may read | None |
| Sandbox per project | For each project: **Default**, **Strict**, **Workspace** or **Off** | Default (follows the switch above) |
| Hosts and folders for one project's tasks | Extra hosts and folders that apply to one project only | None |
| Commands | The command rules, each with **Runs on its own**, **Asks you** or **Never** | The default rules, listed in chapter 11 |
| Rolling out: Start tasks that link code in their project | A newer behaviour: a task can start with the code of a link | On |
| Rolling out: Fetch branches and pull requests for tasks | A newer behaviour: a task can start from a branch or pull request not on this computer | On |
| Rolling out: Sandbox per project | The per-project sandbox levels | On |

## Notifications

**Customize › Notifications**. When ARIA interrupts you, and how it reaches you away from your desk.
See [chapter 9](09-notifications-and-voice.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Focus mode | Holds back progress news. Only questions, approvals, plans, budget pauses and failures interrupt you. | Off |
| "While you were away" summary | Shows one card after you have been away for a while | On |
| When I come back after (minutes) | How long you must be away for the summary, from 1 to 1440 minutes | 15 |
| Phone push provider | **Off**, **ntfy** or **Pushover** | Off |
| What to push while away | **Only when something needs me (blocking)**, or **Milestones and blocking items** | Only when something needs me |
| ntfy: Server URL, Topic name, Access token | The ntfy server and channel, and an optional password | `https://ntfy.sh`, no topic, no token |
| Pushover: Application API token, User key, Device name | The Pushover credentials. The device name is optional. | Not set, all devices |
| A tap on a notification opens its card in ARIA | Makes a tap open the card, on a phone you added | Off |
| Enable two-way Telegram relay | Lets you chat with ARIA, and answer it, from a Telegram bot | Off |
| Authorized numeric Chat / User ID | The only Telegram account whose messages ARIA accepts | Not set |
| Outbound notifications scope (Telegram) | **Milestones and blocking items**, or **Only blocking items** | Milestones and blocking items |
| Bot token (Telegram) | The token of your Telegram bot, kept in the keychain | Not set |
| Toasts | Pop-up messages, shown only while you are away. There is no switch. | Shown while away |

## Proactive

**Customize › Proactive**. What ARIA sorts, plans and drafts by itself. See [chapter 6](06-proactive.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Let ARIA prepare things by itself | The master switch for proactive work | On |
| Credits a day, at most | The most AI credits proactive work may spend in a day | 10 |
| Only between (from and to) | The hours in which ARIA works by itself | 07:00 to 19:00 |
| on workdays only | Whether proactive work stops at weekends | On |
| Plan by itself | **Never: only when I press Plan**, or **Tasks new to me, and ones with a new comment** | Never |
| Plans a day, by itself | How many plans ARIA may write each day | 5 |
| Planned with the model of | The profile that writes plans | The default profile |
| Only with these statuses / Only of these types | Filters for the tracker tasks that get a plan | Any |
| Which of your projects a tracker project is about | Connects a tracker project to one of your repositories, or to **no code** | None |
| Watch my unread Outlook emails | Reads your mail through Work IQ, to tell you which emails are for you | On |
| Who decides | **Hard rules first, then the AI**, or **Hard rules only (no AI credits)** | Hard rules first, then the AI |
| Check every (minutes) | How often ARIA reads your mail, from 1 to 60 minutes | 5 |
| Open emails in (Windows) | Where **Open in Outlook** opens an email: **The browser**, or **A window of its own (Microsoft Edge)** | The browser |
| My addresses | Your email addresses, so ARIA knows which mail is for you | Found from Microsoft 365 |
| Email: hard rules | Your rules for email, in order | None |
| Email: AI rules | Your rules for email, in your own words | None |
| Email: hidden (7 days) | A list of hidden emails, to check | - |
| Draft a reply by itself when an email needs one | Writes draft replies for the emails that need one. It never sends. | Off |
| How I write | Notes on your writing style, for the drafts | Empty |
| Sort my GitHub inbox | Puts the unimportant notifications on one card | On |
| Notification rules (GitHub) | Your rules for GitHub notifications, in order | Three example rules, in preview |
| Notification AI rules (GitHub) | Your rules for GitHub notifications, in your own words | None |
| GitHub: marked as read (30 days) | A list of what was marked as read, to check | - |

## Integrations

**Customize › Integrations**. GitHub, your task tracker, MCP servers and the tools they offer. See [chapters 4](04-github.md),
[5](05-tracker-and-time.md) and [7](07-integrations.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Watch my GitHub notifications | Reads your GitHub inbox, and shows review requests as cards | On, once GitHub is available |
| Task tracker | Which configuration and server give ARIA your tracker tasks | None |
| Keep in sync | Reads the MCP servers of the Copilot CLI again on start and on Refresh | Off |
| MCP servers: Test, Enable, Disable, Edit, Remove | Management of each server | Per server |
| Bearer token | A token a server needs, kept in the keychain | Not set |
| Environment variables, Other headers | Values a server needs, in its form. A name that says it is a key is kept encrypted. | None |
| ARIA's own sign-in | An app registration for a server, for advanced use | Not set |
| Tool rule, ARIA | How ARIA may use each tool in the chat: **Runs on its own**, **Ask (action card)** or **Never** | Read tools run on their own. Changes ask. |
| Tool rule, Tasks | How a background task may use each tool: **Runs on its own**, **Asks you**, **Asks you every time** or **Never** | GitHub's read tools run on their own. Others are Never. |

## Plugins & skills

**Customize › Plugins & skills**. See [chapter 7](07-integrations.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Plugin marketplaces | The catalogues you add, such as `microsoft/work-iq` | None |
| Installed agent plugins | The plugins you install. Each can be enabled, disabled, updated or uninstalled. | None |
| Local plugin directories | Folders of plugins on this computer | None |
| Installed agents, Additional agent directories | The agents available to tasks, and extra folders for them | Built in |
| Installed skills, Additional skill directories | The skills available to ARIA and tasks, and extra folders for them | Found automatically |

## Prompts

**Customize › Prompts**. The instructions ARIA follows. See [chapter 8](08-memory-automations-search-prompts.md).

| Setting | What it does | Default |
| --- | --- | --- |
| ARIA's instructions | The rules ARIA follows in the chat | ARIA's built-in text |
| Brief template | The first message of every task | The built-in text |
| Profile instructions | Extra instructions for one profile | Empty |
| Versions and restore | The history of each prompt, with a diff and a restore button | Every save is a version |

## Memory

**Customize › Memory**. Notes that go into task briefs and into ARIA's instructions. See [chapter 8](08-memory-automations-search-prompts.md).

| Setting | What it does | Default |
| --- | --- | --- |
| Notes | Facts that every task, or the tasks of one project, should know | None |
| For which tasks | **Every project**, or one project | Every project |

## Data

**Customize › Data**. Your settings to another computer, ARIA's database, and how long finished tasks keep everything they did. See
[chapter 15](15-data-updates-and-troubleshooting.md#moving-your-settings-to-another-computer).

| Setting | What it does | Default |
| --- | --- | --- |
| Export… | Saves your settings to a file. You choose which parts, and whether your keys go along, locked with a passphrase. | Everything but your keys |
| Import… | Reads such a file, and shows what it would change. Then **Add to them** or **Overwrite them**. | Add to them |
| Will you keep using the other ARIA too? | **Yes, both** leaves off here what would otherwise happen twice | Yes, both |
| Undo the last import | Puts back the settings from before the last import. Offered for 30 days. | Shown after an import |
| Database | Shows the size of ARIA's database, and when it gives back free space | Shown, not a setting |
| Clean up once a day | Removes the details of old finished tasks once a day | On |
| Keep everything for (days after a task finished) | How long a finished task keeps its whole transcript, from 1 to 3650 days | 30 days |
| Clean up now | Runs the clean-up at once | - |

## Other places with settings

Some settings are on the pages that use them, not under **Customize**:

| Where | Setting |
| --- | --- |
| **Time** view | Mapping rules, and the drafts of each day |
| **Automations** view | Routines (built-in and your own), reminders, and **Also run on first open of the day** for the morning brief |
| **New session** page | Project, base branch, where to run, profile, model, effort, mode, title, extra context |
| The tray menu | Quick prompt, Focus mode, Start at login, Quit |
| The app's own settings (the gear in the strip) | Run ARIA on this computer, ARIAs on other computers, and the app's desktop and update options |
