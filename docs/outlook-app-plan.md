# Plan: open an email in the Outlook on your PC

> Status: proposed · 2026-12-31. Nothing is built. [The check on your PC](#step-0-the-check-on-your-pc) comes first: it decides whether the rest works.

**In short:** *Open in Outlook* always opens the browser, because ARIA hands Microsoft's web link to Windows. On a PC with **classic
Outlook**, ARIA can have Outlook itself show that email. When that can't be done, the browser opens as it does today. For the **new
Outlook** I found no documented way to open one given email from another program, so there it stays the browser.

## What you'd get

| Where you click | What opens |
| --- | --- |
| Windows, classic Outlook | The email, in a window of Outlook's own |
| Windows, classic Outlook, but it can't find the email (moved, deleted, another account) | The browser, as now |
| Windows, only the new Outlook, or switched over to it | The browser, as now |
| Linux | The browser, as now |
| Your phone or another browser | A page on that device, as now. It never opens something on the PC. |
| The app on Windows, showing an ARIA on another computer or a server | Outlook on the PC you're sitting at |

The buttons and their text stay the same, on the email's card, in My work and in Prepared for you. A link to an email in the chat follows too.

One new setting, in Customize › Proactive › Outlook: **Open emails in**

- **Outlook on this PC, when it can** (the default)
- **The browser, always**

## How it works

Microsoft's web link already contains the email's ID, and that ID contains the one classic Outlook uses. So ARIA needs no new
permission, no extra call to Microsoft 365 and nothing new in its database. Emails and cards from before the update work as well.

1. Every link the app opens goes through `openExternal` in [index.ts](../apps/desktop/src/main/index.ts), those of an ARIA elsewhere too. It
   gets one extra question: is this an Outlook web link, on Windows, with the setting on?
2. If so, ARIA takes the ID out of the link: `?ItemID=…` or `/id/…`. Inside is Outlook's own 70-byte ID. A link with another kind of ID
   goes to the browser.
3. A short PowerShell script checks that classic Outlook is installed and that you haven't switched to the new one. It then asks Outlook for
   the email with that ID (`GetItemFromID`), in each of its accounts, and shows it (`Display`).
4. The script answers *opened* or *not*. On *not*, an error, or no answer in 15 seconds, the browser opens.

### What this rests on

- **Tried here:** the ID in a sample link decodes to exactly the 70 bytes Microsoft describes for classic Outlook, with nothing left over.
- **From search excerpts, since Microsoft's own pages can't be reached from here:** `GetItemFromID` finds an email by that ID, `/select` opens one,
  and `UseNewOutlook` in the registry says you switched over.
- **Not confirmed anywhere:** that Outlook accepts an ID taken from a web link. That's what step 0 is for.

### Why this way

| Way | Verdict |
| --- | --- |
| **Ask Outlook through its automation interface (COM)** | **Chosen.** It says whether it worked, so ARIA can fall back to the browser. |
| `outlook.exe /select outlook:<id>` | Simpler, and the second choice if a company's policy blocks the first. It doesn't tell ARIA when the email isn't found: you'd get Outlook's error and no browser. |
| An `outlook:` link | Windows doesn't know such links until something registers them. ARIA shouldn't change that for the whole PC. |
| Download the email and open the file | Would probably work in the new Outlook too, but it's a copy: not the email in your mailbox, and a file with company mail on disk. |

### Safety

- Only a link that passes `validateOutlookWebLink` ([outlook.ts](../packages/core/src/watchers/outlook.ts)) gets this far. Everything else goes
  where it goes now.
- From the link, only a checked hexadecimal ID reaches the script, so an email can't put a command in it.
- The script only shows an email. It never sends, changes or deletes one, and reads nothing back.
- A page of an ARIA elsewhere can cause no more than it can now: one of your own emails opens instead of a browser tab.

## Step 0: the check on your PC

I could check the decoding here, against a sample ID and a stand-in for Outlook. Whether your Outlook accepts the result, only your PC can say.

1. In ARIA, click *Open in Outlook* on an email and copy the address from the browser.
2. Run this in Windows PowerShell:

```powershell
$link = Get-Clipboard -Raw
if ($link -notmatch '(?:ItemID=|/id/)([^&?/#\s]+)') { throw 'No email ID in the copied link.' }
$id = [uri]::UnescapeDataString($Matches[1])
$new = (Get-ItemProperty 'HKCU:\Software\Microsoft\Office\16.0\Outlook\Preferences' -ErrorAction SilentlyContinue).UseNewOutlook
"New Outlook switched on: $($new -eq 1)"
$ns = (New-Object -ComObject Outlook.Application).GetNamespace('MAPI')
foreach ($map in '/+', '+/') {
  $b = [Convert]::FromBase64String($id.Replace('-', $map.Substring(0, 1)).Replace('_', $map.Substring(1, 1)))
  $at = 4 + [BitConverter]::ToUInt16($b, 2) + 3
  $entry = [BitConverter]::ToString($b, $at, [BitConverter]::ToUInt16($b, $at - 2)).Replace('-', '')
  try { $ns.GetItemFromID($entry).Display(); "Opened, with - and _ read as $map"; break }
  catch { "Not with $map : $($_.Exception.Message)" }
}
```

| What you see | What it means |
| --- | --- |
| `Opened`, and the email is there | The plan works as written. Note whether it came to the front, and which of `/+` and `+/` it names. |
| `New Outlook switched on: True` | You use the new Outlook, so this feature would change nothing for you. Worth deciding on before building. |
| `Not with …` twice | Outlook doesn't know the ID. The next thing to try is looking the email up by its internet message ID, which means asking Work IQ for one more field. |
| An error at `New-Object` | Classic Outlook isn't installed, or a policy blocks it. In the second case, try `/select`. |
| No email ID in the copied link | The browser rewrote the address. Copy the link right after the click, or take one that has `ItemID=` in it. |

Try it with Outlook closed as well, to see how long a cold start takes: the 15 seconds above are a guess. And see whether Outlook asks for
permission: it does for some automation, and shouldn't for showing an email.

## Steps

| Step | What | Size |
| --- | --- | --- |
| **0** | The check above | S, yours |
| **1. Open it** | The ID from the link, the script, the fallback, the question in `openExternal` | M |
| **2. The setting** | *Open emails in*, for ARIA on this PC and for an app that only shows ARIAs elsewhere | S |
| **3. Words** | The manual, the release note, a row in the decisions log | S |

Steps 1 to 3 fit in one pull request.

### Where it goes

| Part | Change |
| --- | --- |
| `outlook-app.ts` (new), next to [powershell.ts](../apps/desktop/src/main/powershell.ts) | The ID from a link and the script's text, as pure functions, and `openInOutlook(link)`. It uses `runPowerShell`, which already passes a script safely. |
| [index.ts](../apps/desktop/src/main/index.ts) | `openExternal` tries Outlook first. A second click on the same email while the first is underway does nothing. |
| [protocol/index.ts](../packages/protocol/src/index.ts) | `outlookOpenIn?: "app" \| "browser"` in the attention settings, next to the other Outlook ones. |
| [app-shell.ts](../packages/protocol/src/app-shell.ts), [app-file.ts](../apps/desktop/src/main/elsewhere/app-file.ts) | The same for an app without an ARIA of its own, as *start at login* has it. |
| [CustomizeProactive.tsx](../apps/desktop/src/renderer/src/components/CustomizeProactive.tsx), [AppSettings.tsx](../apps/desktop/src/renderer/src/shell/AppSettings.tsx) | The choice, shown on Windows only. |
| [The manual](manual/06-proactive.md), [its settings list](manual/14-settings-reference.md) | One paragraph and one row. |

### Tests

- **The ID:** both link forms, an ID with `-` and `_`, a cut-off or changed one, one of another kind, and a link to another site. Each gives the right ID or none.
- **The script:** contains nothing from the link except hexadecimal digits.
- **The fallback:** *not found*, an error and no answer each open the browser once. The browser setting and Linux never start PowerShell.
- **In the app:** under the test hooks nothing starts. What would have opened is recorded, as pages are now.
- **By hand, on Windows:** Outlook open, Outlook closed, a moved email, the new Outlook switched on.

## Done means

- With classic Outlook, one click shows the right email in Outlook, in front of ARIA.
- No click ends in nothing: Outlook or the browser opens, and never both unless Outlook answers after the 15 seconds.
- On Linux, on a phone and with the browser setting, everything is as it was.

## Risks

| Risk | What limits it |
| --- | --- |
| Outlook doesn't accept the ID | Step 0 finds out before anything is built. |
| `-` and `_` stand for the opposite characters of what's usual | I believe Microsoft swaps them here, but couldn't confirm it. The check tries both and says which. |
| Outlook starts slowly, and the click seems to do nothing | The 15 seconds, set by what step 0 measures. |
| The email opens behind ARIA's window | Step 0 shows it. The script can bring that window forward (`Activate`). |
| Microsoft moves everyone to the new Outlook | The browser remains. If the new Outlook gets a way to open one email, it goes in the same place. |

## To decide

1. **The default.** I'd make it Outlook on this PC: you asked for it, and the browser is there when it can't. It does change what the button
   does after an update, so the release note says so.
2. **If you use the new Outlook:** build this for others who have the classic one, or wait?
