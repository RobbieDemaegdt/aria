# Plan: open an email in the Outlook on your PC

> Status: proposed · 2026-12-31. Nothing is built. You use the **new Outlook**, so [its check](#the-new-outlook) comes first: it decides what
> gets built for you. The rest of this plan is about classic Outlook.

**In short:** *Open in Outlook* always opens the browser, because ARIA hands Microsoft's web link to Windows. On a PC with **classic
Outlook**, ARIA can have Outlook itself show that email. When that can't be done, the browser opens as it does today. For the **new
Outlook** I found no documented way to open one given email from another program. Two leads are left to try.

## The new Outlook

What a search found (Microsoft's own pages can't be reached from here):

- Microsoft's answers in its forum say links to one email open in the browser, and that the new Outlook doesn't take the links Office apps do.
- Its program, `olk.exe`, has a few switches (`--profile`, `--safe`, `--reset`, `--force-update`). None opens an email.
- It can't be automated the way classic Outlook can, as far as I know, so the way in this plan doesn't work for it.

The two leads:

| | Lead | If it works |
| --- | --- | --- |
| **1** | `ms-outlook://emails/message/open?restID=<id>`. Microsoft's To Do app opens an email in Outlook on an iPhone this way, says [one blog](https://heusser.pro/p/ios-deep-link-to-open-specific-email-in-outlook-app-firi7irtgqzn/). Nobody says it works on Windows. | The email opens in the app you use. It's undocumented, so an Outlook update can break it, and Windows doesn't tell ARIA whether the email was found. So it would be a choice you make in the setting, not the default. |
| **2** | Edge with `--app=<link>`: the web page of the email in a window of its own, without tabs or an address bar. | Not your installed Outlook, but it looks and feels close to it, and rests on nothing hidden. It needs Edge to be signed in to your account. |

### The check

Click *Open in Outlook* on an email in ARIA, so it's open in the browser. Then paste this in Windows PowerShell. It asks you to copy the
email's address, prints three lines and tries both leads. It changes nothing.

```powershell
& {
  [void](Read-Host "Copy the email's address from the browser, then press Enter")
  $link = (Get-Clipboard -Raw).Trim()
  if ($link -notmatch '^https://outlook\.\S*(?:ItemID=|/id/)([^&?/#\s]+)') { throw 'Copy the address of an opened email first.' }
  $id = [uri]::EscapeDataString([uri]::UnescapeDataString($Matches[1]).Replace('/', '-').Replace('+', '_'))
  $app = Get-AppxPackage Microsoft.OutlookForWindows
  "New Outlook: $($app.Version)"
  "Opens links that start with: $(($app | Get-AppxPackageManifest).SelectNodes("//*[local-name()='Protocol']").Name -join ', ')"
  "Classic Outlook is installed too: $(Test-Path 'Registry::HKEY_CLASSES_ROOT\Outlook.Application\CurVer')"
  [void](Read-Host 'Enter for try 1, the new Outlook')
  try { Start-Process "ms-outlook://emails/message/open?restID=$id" } catch { "Try 1: $($_.Exception.Message)" }
  [void](Read-Host 'Enter for try 2, a window of its own')
  Start-Process msedge "--app=$link"
}
```

| Try 1 shows | Then |
| --- | --- |
| The email, in Outlook | Build lead 1, with lead 2 as another choice |
| Outlook, but not the email | Lead 1 is out: build lead 2, or leave it at the browser |
| An error, or Windows asks for an app | The same |

Whichever it is, it goes in the same place in the code as the rest of this plan (`openExternal`), and *Open emails in* gets it as a choice.

## What you'd get

| Where you click | What opens |
| --- | --- |
| Windows, classic Outlook | The email, in a window of Outlook's own |
| Windows, classic Outlook, but it can't find the email (moved, deleted, another account) | The browser, as now |
| Windows, only the new Outlook, or switched over to it | What [its check](#the-new-outlook) makes possible; else the browser, as now |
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

## Step 0: the check for classic Outlook

This one needs a PC with classic Outlook in use.

I could check the decoding here, against a sample ID and a stand-in for Outlook. Whether Outlook accepts the result, only such a PC can say.

1. In ARIA, click *Open in Outlook* on an email, so it's open in the browser.
2. Paste this in Windows PowerShell. It asks you to copy the email's address:

```powershell
& {
  [void](Read-Host "Copy the email's address from the browser, then press Enter")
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
}
```

| What you see | What it means |
| --- | --- |
| `Opened`, and the email is there | The plan works as written. Note whether it came to the front, and which of `/+` and `+/` it names. |
| `New Outlook switched on: True` | That PC uses the new Outlook: [its check](#the-new-outlook) is the one to run. |
| `Not with …` twice | Outlook doesn't know the ID. The next thing to try is looking the email up by its internet message ID, which means asking Work IQ for one more field. |
| An error at `New-Object` | Classic Outlook isn't installed, or a policy blocks it. In the second case, try `/select`. |
| No email ID in the copied link | The browser rewrote the address. Copy the link right after the click, or take one that has `ItemID=` in it. |

Try it with Outlook closed as well, to see how long a cold start takes: the 15 seconds above are a guess. And see whether Outlook asks for
permission: it does for some automation, and shouldn't for showing an email.

## Steps

| Step | What | Size |
| --- | --- | --- |
| **0** | The check for the Outlook it's built for | S, yours |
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
2. **Classic Outlook:** you don't use it, so build that part for others, or leave it out? I'd leave it out until someone asks: you can't try it
   on your own PC, and it's the larger part of the work.
