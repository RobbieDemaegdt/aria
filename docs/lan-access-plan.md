# Plan: ARIA from any device on your network

> Status: Phases A to E built · 2026-12-27 (D107 to D111 in [the decisions log](../PLAN.md#03-decisions-log)). Off by default.
> Not tried yet on a real phone, a real Wi-Fi or Windows: [the list](#to-try-on-the-pc-and-the-phone).

**In short:** ARIA on the PC gets a small web server, off by default. Your phone, tablet or laptop opens the same ARIA in its browser
after you pair it once with a QR code. It shows the same chat, cards, sessions and settings, live, and what you click there counts as your
click. Engine and screens are the same code as on the PC: the web client only takes the place of the Electron preload. **The phone comes
first**: it's the device this is for, so its layout is built before the server opens to the network. The rest of the work is making it
safe, and making the PC-only actions work from elsewhere.

## What you get

1. In **Customize › General › Devices** you turn on **Use ARIA from other devices on this network**. The page shows the address, such as
   `https://192.168.1.20:47800`, and **Add a device**.
2. **Add a device** shows a QR code. You scan it with the phone, both screens show the same 4 digits, and you click **Allow** on the PC.
3. The phone shows ARIA in a [layout made for it](#on-a-phone): one screen at a time, with the navigation under your thumb. You chat, start
   tasks, answer questions, approve or reject, read transcripts and diffs, submit the timesheet and change settings. The PC's window
   follows along, and the other way round.
4. A message or approval made elsewhere says so (*from my phone*, the name you gave it), as a Telegram message does today.
5. The Devices page lists every device with when it was last seen. **Remove** ends its access at once.

"Fully" means every action of the window works from another device or has an equivalent there, except the few listed under
[Only at the PC](#who-may-do-what).

## Where ARIA stands

Most of what this needs is there already:

- **The engine doesn't know about the window.** Principle 6 in [PLAN.md](../PLAN.md#design-principles) asked for this, so that "a phone
  or web client can be added later".
- **The window has one door.** Everything it does goes through `window.aria`, the typed `AriaApi` in
  [protocol](../packages/protocol/src/index.ts). It gets one snapshot (`getState`) and then `EngineEvent`s. All of it is plain JSON.
- **Inputs are checked with zod** in the main process, so a second caller gets the same checks.
- **Of the 171 IPC handlers, 160 call only the engine.** The other 11 open a dialog, the clipboard, a folder, a terminal or a browser on the
  PC ([pc-shell.ts](../apps/desktop/src/main/pc-shell.ts)).

**Tried on 2026-12-26:** a throwaway host, with Electron stubbed out, served the built window to a browser, with every call and event over
HTTP, on the scripted runtime. The window, the preload and the engine ran unchanged: tasks started, and their cards arrived live. It ran
on one machine, with an emulated phone, and without any of the security below. So the approach works; the network, real phones and
certificates are for the spike.

What's in the way:

| Assumption today | Why it breaks | Fix |
|---|---|---|
| The only caller is ARIA's own window (`event.sender` is checked) | Anyone on the network could call | [Pairing and tokens](#security) |
| A task can't reach ARIA | The default Workspace sandbox leaves the LAN and loopback open (`unfilteredNetwork` in [sandbox.ts](../packages/core/src/policy/sandbox.ts)), so **ARIA's own tasks can reach this server** | Every call needs a paired device's token, and pairing needs a click on the PC |
| Replies and events arrive in order, exactly once | Two network connections have no common order, and a phone loses them all the time | [Sequence numbers and call ids](#the-connection) |
| One saved UI state (`ui`: view, sidebar, Customize page) | The phone would change what the PC opens with | The web client keeps its own |
| One open inspector ([inspector.ts](../packages/core/src/conductor/inspector.ts)) | Closing it on the phone stopped it on the PC | It counts who has it open |
| You're "there" when the PC's window has the focus (D25) | Your phone gets pushes for a card you're looking at | A device that shows ARIA counts too |
| At least 760 px wide; panes of at least 380 px | On a phone the navigation can't be reached | [A layout for phones](#on-a-phone) |

## Design

```
 PC                                                                Phone, tablet, laptop
┌──────────────────────────────────────────────────┐              ┌──────────────────────┐
│ window ─ IPC ─┐                                  │              │ the same React app   │
│               ▼                                  │   HTTPS, LAN │                      │
│      handler table ◄── access check ◄── server   │◄── calls ────│ window.aria =        │
│               │                                  │              │ web client           │
│               ▼                                  │              │                      │
│           AriaEngine ── events ──► device streams│─── events ──►│                      │
└──────────────────────────────────────────────────┘              └──────────────────────┘
```

### One handler table

Built in Phase A: [actions.ts](../packages/core/src/api/actions.ts) has every action with its input's schema, what it does and its access
level. IPC reads it, and the LAN server will too, so an action can't exist in one and be forgotten in the other. The table's type asks for
every action, a level, and an answer that fits `AriaApi`: a new action without them doesn't compile. The mapping from `AriaApi`'s arguments
to one input object is in [client.ts](../packages/protocol/src/client.ts), for the preload and the web client alike.

### The connection

Node's own `https` module, in `packages/core/src/lan/`. It has no Electron import, so it's unit-tested like the rest of core.

| Request | What it does |
|---|---|
| `GET /…` | The built web client, and `/aria-ca.crt`. No data, no sign-in needed |
| `POST /api/pair`, `/api/claim` | Adds a device, and gives it its token after your Allow. Answers only while Add a device is open on the PC |
| `POST /api/call/<action>` | One `AriaApi` action. A photo or a file goes in as a pasted one does, up to 25 MB |
| `GET /api/events` | The event stream (one JSON object per line, read with `fetch`) |
| `POST /api/pin`, `/api/presence` | The PIN; whether ARIA is on the device's screen now |

A stream plus plain requests needs no new dependency, and reconnecting is simple. WebSocket would need a library and gives nothing extra
here. Three rules make it as dependable as IPC:

- **Order.** Each event has a number, and each answer carries the number of the last event before it. The client holds an answer until its
  events are in. The store relies on this order today.
- **Missed events.** The server keeps the most recent events. A device that was away briefly gets what it missed; after longer it loads
  everything again, open transcripts included. A device that reads too slowly is cut off and does the same, so it can't fill the PC's
  memory.
- **Exactly once.** Each call has an id, and the server remembers recent answers per device. When a phone loses the answer to *Start task*
  and asks again, it gets the first answer and not a second task.

A device gets transcript events only for tasks it opened, and streamed text is grouped into a few updates per second.

### Security

Someone who can use ARIA can run commands on the PC. So this is the main part of the work.

**Who gets in**

- **Off by default.** Turned off, nothing listens.
- **Pairing takes both devices.** The QR code holds a random single-use code, valid for 5 minutes and only while the dialog is open. You
  then click **Allow** on the PC, next to the same 4 digits the phone shows. Without a camera, you type the address and a short code. Five
  wrong tries close the dialog.
- **Each device has its own random token.** ARIA stores only its hash, so its database gives no access. A token ends when you remove the
  device or after 90 days without use.
- **The token isn't a cookie.** A browser sends a host's cookies to every port of it. If you opened a task's dev server on
  `my-pc.local:3000` on your phone, that server could get ARIA's cookie. Browser storage belongs to one address *and* port, and a
  token sent in a header also rules out forged requests from other websites.

**What the network sees**

- **HTTPS only.** Over plain HTTP, anyone on the Wi-Fi could read the token. Browsers also refuse the microphone and app features there.
- **ARIA makes its own certificate authority**, one per PC. Its key is encrypted with `safeStorage`, and it's restricted to this PC's
  name and private addresses, so it can't be used to imitate a website. You can install it on a device, which removes the browser's
  warning.
- **Private addresses only.** The server listens only on private addresses, answers only private ones, and checks the `Host` header (against
  DNS rebinding). It doesn't answer the PC itself, so a task that runs there can't even knock. The firewall rule covers networks Windows calls *Private*, so not a café's Wi-Fi.
- **The page is locked down** with the window's content security policy, sent as a header, and can't be put in a frame.

**What stays as it is.** The permission engine, the fixed refusals, the prompt-injection guards and the exact-payload check don't know or
care which device you use. Secrets still never leave the main process: a device sees *saved*, as the window does.

**What this doesn't solve**

- Until the certificate is installed, someone actively intercepting your network could step in while you click through the browser's
  warning. Installing it first, at home, avoids that. The dialog says so.
- An unlocked phone that is paired can use ARIA. The PIN below limits what it can change, but it's no wall: with **Full control** you can
  start any task and approve any command that asks, and a command can do almost anything on the PC. **Look only** is the wall.
- A program that already runs as you on the PC, including a task with the sandbox off, isn't stopped by this
  ([SECURITY.md](../SECURITY.md) leaves that out of scope too).

### Who may do what

| Level | Actions | From a device |
|---|---|---|
| Look | State, transcripts, diffs, search, My work | Yes |
| Act | Chat, tasks, answers, approvals, action cards, pull requests, timesheet, reminders, routines, everyday settings, and what ARIA [prepares by itself](proactive-plan.md): its rules, its plans and its reply drafts | Yes, with **Full control** |
| Sensitive | What loosens safety or adds code: rules and *Always allow*, the sandbox, MCP servers, plugins, trackers, prompts, API keys and tokens, the app ARIA signs in as, which engine it runs on, program paths, updating ARIA | Yes, with **Full control** and your **PIN** (then 10 minutes without asking) |
| Only at the PC | Turning this on, adding a device, changing a device's level or the PIN | No |

A device is **Full control** (the default) or **Look only**, for a wall tablet. You set the PIN on the PC when you turn this on. Five wrong
tries lock sensitive changes on that device until you unlock them at the PC. Removing a device works from any Full control device with the
PIN, for when the lost phone isn't the one in your hand.

`setAttention` mixes levels: Focus mode is everyday, the path of `whisper.cpp` is a program ARIA runs. So its level goes by field.

This changes one thing from D74. Telegram can't confirm important writes, because a chat message isn't a click on a card. A paired device
shows the real card with its exact content, so its click counts. Telegram stays as it is.

### The 11 actions that use the PC's screen

| Action | On another device |
|---|---|
| Open a link | Opens on the device |
| Attach files | The device's own picker (camera and photos too), sent to the PC as a pasted file; or a path on the PC, as now |
| Paste files from the clipboard | The browser's own paste |
| Add a project folder, add a project root | A small folder list of the PC, from your project roots and home folder. It leaves out what `reachesSecrets` protects |
| Import a tracker config | The device's file picker; the text goes to the same check |
| Sign in to an MCP server | The page opens on the PC, where the sign-in has to end. The device says "Finish signing in on the PC". The spike checks if the device can do it |
| Open in VS Code, open the logs or trackers folder | Opens on the PC, and the button says so |
| Open a terminal to sign in to Copilot or GitHub CLI | Off, with the reason: it needs the PC's keyboard |

### On a phone

**What the window did at 360 × 740 before Phase B** (measured in the try-out above, with touch):

| What | Measured |
|---|---|
| Navigation | The sidebar gets **0 px, and its button does nothing**: no New session, My work, Time or Customize |
| Open a session | Chat and session get 179 px each, side by side. Neither can be read |
| Message box | With its keyboard hints, 261 of 740 px, before the phone's keyboard opens |
| Buttons | Nearly all are smaller than 44 px, a comfortable size for a finger. *Approve once* and *Approve for this task* sit close together |
| Text fields | All smaller than 16 px, too small to read comfortably while typing (an iPhone also zooms in at every tap) |
| Hover | Some buttons only appear under a mouse, and explanations in tooltips can't be reached |
| Time, Automations, Customize | They open, but squeezed: seven day columns of 43 px, text in columns of 90 px, a three-row menu above every settings page |

**The layout.** One screen at a time, instead of panes:

```
┌──────────────────────────┐   ┌──────────────────────────┐   ┌──────────────────────────┐
│ ARIA     3 need you  ... │   │ < Dark mode    Needs you │   │ < Permission         P-1 │
├──────────────────────────┤   ├──────────────────────────┤   ├──────────────────────────┤
│                          │   │ Transcript Diff Details  │   │ Pad the version numbers  │
│                          │   ├──────────────────────────┤   │                          │
│   the chat and           │   │                          │   │ npm install left-pad     │
│   its cards              │   │   the session            │   │ (the full command)       │
│                          │   │                          │   │                          │
│                          │   │                          │   ├──────────────────────────┤
├──────────────────────────┤   │                          │   │ [     Approve once     ] │
│ + Message ARIA  mic send │   │                          │   │ [  Approve for task    ] │
├──────────────────────────┤   ├──────────────────────────┤   │                          │
│ Chat Tasks Work Time ... │   │ + Ask for more      send │   │ [       Reject         ] │
└──────────────────────────┘   └──────────────────────────┘   └──────────────────────────┘
 Chat, with the bar             A session, over the chat       An approval, in full
```

- **When.** Under 700 px wide, and for a phone on its side. ARIA's own window can't be made that narrow (its minimum is 760 px), so the
  desktop doesn't change, unless you zoom a small window in far enough.
- **One app, not two.** The screens use the same components and store as the window. Only the frame around them differs, so a new card or
  setting works on the phone too.

| Screen | On a phone |
|---|---|
| **Navigation** | A bar at the bottom: **Chat**, **Tasks**, **Work**, **Time** and **More** (Automations, Customize, Search, Inspect). A red count on Chat says how many things need you. The bar hides while you type |
| **Chat** | The whole width. *Needs you* in the header jumps to the next one. Focus mode and the model's status move into ⋯ |
| **Message box** | One line that grows as you type, up to a third of the screen. No keyboard hints. Enter starts a new line; the button sends. ＋ offers the camera, photos and files. A draft survives a lost connection or a closed tab |
| **Cards** | Titles over up to three lines. The buttons that decide take the whole width, below each other. A long command or a list of arguments opens as its own screen, with the buttons that decide at its end |
| **Tasks** | What the sidebar shows: what needs you first, then projects with their sessions. **＋ New** starts a session, in a full-screen form |
| **Session** | A full screen with Transcript, Diff and Details. Model, agent, branch and credits move to Details, which leaves the top for the transcript. It scrolls to the newest step |
| **Diff** | One file at a time from a list, one column, long lines wrapped, with Previous and Next |
| **My work** | One list with filters on top. A row opens on GitHub in the phone's browser |
| **Time** | One day at a time, with a week strip to pick it. An entry opens as a form. Submit stays in reach at the bottom |
| **Automations, Search** | One column, with text above its buttons |
| **Customize** | A list of pages; a page opens on its own with a way back. The search stays on top. What only makes sense on the PC, such as the hotkey, says so |
| **Dialogs** | Full-screen, with a way back |

**Made for touch:**

- Every button has a touch area of at least 44 × 44 px and at least 8 px from its neighbour. Reject is set
  apart from the approve buttons.
- Text fields are at least 16 px, with the right keyboard (numbers for a PIN, dates for a day).
- Nothing depends on hover: those buttons are always there, or in a ⋯ menu that also replaces the right-click menus. Tooltips that explain
  something become visible text or an ⓘ.
- The phone's **back** gesture closes what's on top: a full-screen form, a session, then back to the chat. It never leaves ARIA by accident.
- The message box stays above the keyboard, and the notch and the home bar are left free.
- Holding the microphone button to talk works with touch, and so does tapping it once to start and once to stop.

**Made for a phone's connection:**

- **Quick to open.** The app is about 540 KB to download, compressed, and then kept on the phone. The colouring for a programming language
  loads when it's first shown. The chat starts with the latest 50 items and loads older ones as you scroll, instead of up to 1,000 at
  once.
- **Honest about being offline.** Phones cut connections as soon as the screen locks. On return, ARIA catches up on its own. Until then the
  last state stays readable, a bar says *Reconnecting…*, and approvals and other buttons are off, since a card may have changed
  meanwhile. A chat message you sent waits, and goes out once.

## Phases

Each phase ends with something that works, and goes to ARIA Preview first. Sizes are on the scale of [the roadmap](../PLAN.md#10-roadmap).
The phone layout comes before the server on purpose: it depends only on the width, so it can be built and tested without one, and the first
time you open ARIA on your phone it fits.

### Phase 0: Spike (S)

Done as part of Phase C instead: that was built to work with either answer (name or address, certificate installed or clicked through), so
one try of the real thing settles what's left. Answered so far, on Linux:

- **Certificates.** ARIA makes them itself, with Node's own keys and signatures and about a hundred lines for the format: no library.
  OpenSSL's strict check and Chromium accept them once the authority is installed, by name and by address. Both refuse a certificate for
  `google.com` or a public address signed with the same authority. After a click through the warning everything works, the stream, uploads
  and the microphone included, but not service workers: Phase E's app needs the certificate.
- **Packaging.** The server reads the web client from the app's own files.

#### To try on the PC and the phone

From source, start it with `npm run start`: `npm run dev` doesn't build the page for other devices.

1. Does the phone find the PC by its name (`<pc-name>.local`), also with Private DNS on? If not, *use its address* in Add a device.
   **No**, on the first phone (2026-12-28, v0.6.0-beta.11): `DNS_PROBE_FINISHED_NXDOMAIN`. Since then the code leads to the
   PC's address (D112, [its plan](lan-address-plan.md)). It works on the same phone.
2. Does Chrome on the phone take the certificate after installing it? [The plan to make that easy](lan-certificate-plan.md).
3. What happens when the screen locks for a minute, and for an hour? Does the message box stay above the keyboard, and does back close a
   session instead of leaving ARIA?
4. What does Windows ask when the server starts, and does **Check** say the right thing before and after **Allow in Windows Firewall**?
5. Does ARIA find its certificate and devices again after a restart?
6. Does **Add ARIA to the home screen** give an app without the browser's bars, or only a shortcut? Does it open while the PC sleeps?
7. Does a tap on an ntfy or Pushover notification open the card, in the app when it's installed?

### Phase A: One handler table (S)

Built · 2026-12-26:

- `registerIpc` reads [the table](#one-handler-table), and the PC's screen is behind a small `Shell` interface
  ([pc-shell.ts](../apps/desktop/src/main/pc-shell.ts)).
- The argument mapping is in `packages/protocol`.
- Every action has its level. Nothing changed for you: the window may still ask for all of them.
- [api-actions.test.ts](../packages/core/test/api-actions.test.ts) writes out which actions are sensitive, only read, or need the PC's
  screen, so a changed level shows up in review.

### Phase B: The phone layout, for everyday use (M)

Built · 2026-12-26, for what you do most from a phone:

- The frame ([Phone.tsx](../apps/desktop/src/renderer/src/components/Phone.tsx)): one screen at a time, the bar, More. The chat stays loaded
  under the other screens, so what you were writing is still there.
- [phone.ts](../apps/desktop/src/renderer/src/phone.ts): when the layout is on, and the back gesture. Each thing open on top of the chat has
  one entry in the browser's history, added when a tap opens it: Chrome skips entries that no tap led to.
- The touch rules are in [styles.css](../apps/desktop/src/renderer/src/styles.css), for every button and field at once, so the screens of
  Phase D have most of them already.
- The chat with its message box and every card, Tasks, New session ([its page](new-session-page-plan.md), with Start at the top and a new line on Enter), and a session with its transcript, diff and details.
- [phone-checks.ts](../apps/desktop/e2e/phone-checks.ts) measures a screen (see [Testing](#testing)), and
  [phone-cards.ts](../apps/desktop/e2e/phone-cards.ts) has every card at its busiest. Its type asks for each kind of card.

Checked with an emulated phone in ARIA's own window: the everyday flow with touches only, from starting a task to opening its pull request;
the phone checks on these screens and on every card, at three sizes. The window's own screens, at 1280 and 760 px, are pixel for pixel what
they were. Not checked yet: a real phone, its keyboard and its back gesture (Phase C), and Safari's engine, which needs the server too.

### Phase C: Server, pairing and devices (M)

Built · 2026-12-27:

- [packages/core/src/lan/](../packages/core/src/lan/): the certificates, adding a device, tokens and the PIN, the numbered events, the server,
  and [lan.ts](../packages/core/src/lan/lan.ts), which follows the switch and the PC's addresses.
- The devices are in ARIA's settings, not in a table of their own: there are only a few, and an older ARIA still opens the database.
- The web client ([web/](../apps/desktop/src/renderer/src/web/)): a second page of the same build. It sets `window.aria` and starts the same
  `App`, with a page to add the device, the *Reconnecting to your PC…* bar and the PIN question.
- Customize › General › **Devices**: the switch, the PIN, Add a device, the list with Full control or Look only, and Check.
- The PIN question is here already, not in Phase D: *Always allow* on a permission card needs it.
- Photos and files from the phone, drafts that survive a closed tab, the last 50 items of the chat at first on a phone.
- Each device has its own open screen, and ARIA on a phone's screen counts as you being there.
- A tap without a connection waits 8 seconds for it, then says that nothing happened. A chat message waits as long as it takes.

Checked: every action of the table against every kind of device, over real HTTPS; the connection with cuts, lost answers and a restart;
and the whole way with a second browser as the phone (`ui-lan`).

### Phase D: Everything else, from the phone (M)

Built · 2026-12-27:

- **Every other screen in the phone layout**: My work, Time, Automations, Search, the inspector, the setup guide, What's new and each page
  of Customize, which starts with a list of its pages. An entry in Time opens as a form, and Submit stays in reach. The phone checks now
  also look for text squeezed into a sliver or lying under a button, and for fields too narrow to read.
- **Tooltips**: on a phone, a tap on the text shows its explanation, and so does a tap on a button that's off
  ([TapTips.tsx](../apps/desktop/src/renderer/src/components/TapTips.tsx)).
- **In place of the PC's dialogs**: the PC's folders ([folders.ts](../packages/core/src/memory/folders.ts), from your home folder and project
  roots down, without the places that hold credentials), and a tracker config from the phone's files. What opens on the PC says so.
- **Who did what**: *from Pixel 9* on a message, *on Pixel 9* on a card you answered there, and a line per change in ARIA's log with the
  device and the action's name, never its content. Whoever answers second hears where it was answered.
- **The inspector** stays open until nobody has it open anymore.
- **Voice**: the phone's microphone with the PC's transcription. What a device says aloud is its own setting (More › This device).
- **Keep this PC awake while this is on**, off by default. It stops Windows from sleeping by itself, not from sleeping when a laptop's lid
  is closed.

Checked: every action of the table, asked from a second browser (`ui-lan`), and every screen at three sizes (`ui-phone-screens`).

Not done: messages to a task that you type in its session have no *from my phone*, only those in the chat. Signing in to an MCP server ends
on the PC, since its page has to come back to the PC's own address.

### Phase E: Like an app, and pushes that open the card (S)

Built · 2026-12-27:

- **On the home screen**, with ARIA's icon and no browser bars, once the browser trusts the certificate. More › This device has a button
  for it where Chrome offers that, and says where the menu is otherwise. To make the app, Chrome sends its name, its icon and the PC's
  address to Google; This device says so.
- **It opens without the PC.** A service worker ([sw.js](../apps/desktop/src/renderer/public/sw.js)) keeps the page and its files, so ARIA
  opens and says that it's reconnecting. It keeps nothing that ARIA knows. The PC's own page always goes first, so an update is there at
  the next start. After 20 seconds without an answer, a link shows what the browser itself says about the connection, for when the
  certificate or the address changed.
- **ntfy and Pushover messages open the card**: a switch in Customize › Notifications, off by default, because the PC's address on your
  network then goes through that service. The link goes to the address the phone was added with, since its browser keeps the token for
  that one only. It lets nobody in: it holds the card's id and no code.

An iPhone would have to pair its home screen app separately from Safari. There's no web push of ARIA's own: it always goes through
Google's or Apple's servers, and ntfy, Pushover and Telegram already cover it.

Checked (`ui-home-screen`): Chromium finds nothing in the way of installing it; it opens with the PC silent and with the PC gone, and goes
on when it's back; and a real push, sent while you're away, opens its question.

### Phase F: Review and release (S)

- `/security-review` of the whole change: done · 2026-12-27, by reading the code. One vulnerability and three weaker points, all fixed:
  - A **Look only** device could name a file on another PC for a preview. ARIA looked at it before it checked whether it may, and looking is
    enough for Windows to sign in there as you. A path from a device is now judged by its name first.
  - A device could make a project or a project root of a folder with your credentials or ARIA's own data in it, the home folder included,
    or name such a folder for a task to read. ARIA refuses that now, for a task you start in the window too, and shows no file from one.
  - `/tracker <id>` in the chat needs the PIN from a device, as the button does.
  - So does a change to a profile's instructions, as that prompt does.
- Left: a try at every line under [Security](#security) from a second PC.
- [SECURITY.md](../SECURITY.md) has the server in its scope and says what it doesn't protect, the README has a short section, and `/doctor`
  has a line that repeats what **Check** finds: done · 2026-12-27.
- Left: a preview release, used for a while on real devices, then a stable one. It stays off by default there.

## Testing

| What | How |
|---|---|
| Access | For **every** action in the table: no token, removed device, Look only, Full control without and with the PIN. The test reads the table, so a new action is covered by itself |
| Pairing | Expired, used twice, dialog closed, five wrong tries, no click on the PC |
| Requests | Wrong `Host`, public address, oversized body, broken JSON, unknown action, paths that leave the web client's folder |
| Connection | Lost in the middle of a call, missed events, too long away, a slow reader, an answer ahead of its events |
| The window's tests | The store's tests also run against the web client |
| **Phone checks** | On every screen and card, at 360 × 740, 390 × 844 and on its side: nothing past the edges, no sideways scrolling of the page, touch areas of at least 44 px that don't overlap, fields of at least 16 px, no text cut off at the side of a card, no button that needs hover. A new kind of card can't be left out: the fixtures don't compile without it |
| Phone flows | Phase B's flows with touch only, in Chromium with an Android phone's settings. WebKit runs them too, as a cheap check that an iPhone keeps working |
| The desktop | Its screenshots before and after the phone layout are the same |
| Whole app | New `ui-lan` specs: the scripted runtime, the real app and a second browser at phone and laptop size, on 127.0.0.1 |
| By hand | Your Android phone (Chrome and home screen), then a laptop, on Wi-Fi. An iPhone only if you get one: one-handed use, the keyboard, phone locked for an hour, PC asleep, router restarted |

These stay within the rule that tests never reach the network: loopback is allowed.

## Risks

- **Certificates are the least pleasant step.** Installing one on a phone takes several screens, and a managed work phone may not allow it.
  Without it ARIA works behind the browser's warning, probably without Add to Home Screen. The spike decides what the dialog promises.
- **Some networks keep devices apart**: guest Wi-Fi, company networks and some VPNs. Check says so, but ARIA can't change it.
- **On a company network, colleagues share it.** They can reach the pairing page, though nothing more. Company rules may forbid a server on a
  work PC at all.
- **A new way in** for every future action. The table's required access level and the test over the whole table guard that.
- **A second layout to keep working.** Sharing the components keeps it small, and the phone checks fail when a new screen or card doesn't
  fit.
- **An emulated phone isn't a phone.** Keyboards, battery saving and locked screens behave differently on real ones, so each phase from C on is
  also tried on yours.

## Not in this plan

- **From outside your home.** Don't forward the port on your router. A VPN such as Tailscale is the way, and would need its name and
  addresses added to the allowed ones: a small follow-up.
- **Several people.** Every device is you. ARIA has one user, one set of accounts and one budget.
- **ARIA without its window**, on a server. The pieces would help, but secrets and sign-ins rely on Electron and Windows.
- **An API for scripts** (Home Assistant, Stream Deck). The same calls could serve it later, with tokens limited to a few actions.

## Open decisions

None at the moment.

Decided on 2026-12-26:

- **The phone comes first.** The layout is Phase B, and a laptop or tablet uses the desktop's layout.
- **A device can do everything, with a PIN for sensitive changes.**
- **HTTPS with ARIA's own certificate.**
- **It's an Android phone.** Chrome on Android is what the spike and the checks by hand use. Nothing is built that only works there.

## Sizes

| Phase | Size | Usable result |
|---|---|---|
| 0. Spike | S | Answers |
| A. One handler table | S | None visible; safe to ship |
| B. The phone layout, for everyday use | M | None on the network yet; tested at phone size |
| C. Server, pairing and devices | M | **Your phone: chat, tasks, answers, approvals, diffs** |
| D. Everything else, from the phone | M | Full control from the phone, a tablet or a laptop |
| E. Like an app | S | An icon on the phone, pushes that open the card |
| F. Review and release | S | A stable release |
