# Plan: a phone that trusts the PC

> Status: parts 1 to 4 built · 2026-12-28 (D113 in [the decisions log](../PLAN.md#03-decisions-log)), not tried yet on a real phone. Parts 5
> and 6 aren't built. Follows [ARIA from any device on your network](lan-access-plan.md) (D109) and
> [a phone that always finds the PC](lan-address-plan.md) (D112).

**In short:** the phone connects now, but its browser says the connection isn't secure. It's encrypted; what's missing is proof that the
other side is your PC. ARIA makes its own certificate for that, and the phone has to be told once to trust it. On the first real phone that
stopped at the first step: the certificate's download stays *paused*. The steps are also hidden, nothing says whether they worked, and
there's no way to check that it's the right certificate. This plan fixes those, the download first.

## What to do in v0.6.0-beta.12, without this

On an Android phone, on your home Wi-Fi:

1. In ARIA on the phone: **More › This device › Download the certificate**. The file is `aria-ca.crt`. If the download stays paused, see
   [below](#when-the-download-stays-paused).
2. In the phone's **Settings**, search for **CA certificate**. If the search finds nothing:
   - Pixel: Security & privacy › More security settings › Encryption & credentials › Install a certificate › CA certificate.
   - Samsung: Security and privacy › More security settings › Install from device storage › CA certificate.
3. Choose **Install anyway**, confirm with your PIN, and pick `aria-ca.crt` from Downloads. It has to be *CA certificate*: the choices for
   VPN, apps and Wi-Fi do nothing for the browser.
4. Close the browser completely (swipe it away from the recent apps) and open ARIA's address again. The warning is gone.

You do this once per phone. Android then says that your network may be monitored. It says that about every certificate you add yourself.

### When the download stays paused

Cancel it first; it can't go on by itself. Then:

1. Type the certificate's address in the phone's browser: the PC's address as ARIA shows it, with `/aria-ca.crt` behind it, such as
   `https://192.168.1.20:47801/aria-ca.crt`. The browser then opens it as a page, which your *go on* counts for. This may pause too.
2. Or open that address on **another computer** on the same network, go on past the warning, and send the file to the phone: by cable, Quick
   Share or mail. That computer doesn't have to be added to ARIA, and there's nothing secret in the file. The PC that ARIA runs on can't do
   this: ARIA doesn't answer it.

Then go on with step 2 above.

## Why the browser warns

A browser trusts a certificate when an authority it knows has signed it. No public authority signs one for an address like `192.168.1.20`:
every home has the same ones, so nobody can prove that it's theirs. So ARIA has an authority of its own, on your PC, and the phone doesn't
know it until you install it.

Until then you click past the warning, and the phone can't tell your PC from another machine on the network that poses as it.

## What was checked

With the server of v0.6.0-beta.12 and Chromium on Linux:

| | The browser says |
|---|---|
| Certificate not installed, by address | `ERR_CERT_AUTHORITY_INVALID`. Past the warning ARIA opens, and the certificate can be downloaded |
| Installed, by address or by name | Secure, no warning |
| Installed, and the PC got another address | Secure: ARIA makes a new server certificate, signed by the same authority |
| A year later | ARIA renews the server certificate, with the same authority. That one lasts ten years |
| Installed, and **the PC was renamed** | `ERR_CERT_AUTHORITY_INVALID` again: ARIA makes a new authority, since the old one is limited to the old name |

- **A paused download can't go on.** *Go on anyway* counts for the page you're on. When a download is interrupted, the browser's download
  manager connects again by itself, checks the certificate again, and refuses it: the server saw `certificate unknown`. So it needs
  the certificate that it's downloading, and can't finish. What interrupts it on the phone in the first place isn't known. Phones hand downloads to the
  background more than a PC does.
- **The page can save the file without the download manager's help.** It gets the certificate over its own connection, which works, and hands
  the browser a finished file. With the server gone at the moment of saving, today's link failed and this one completed, with the right
  content. ARIA's content security policy allows it.
- **A page can tell whether it's trusted.** Its service worker is refused with a `SecurityError` before the certificate is installed, and
  registers after. So ARIA can say whether it worked, without asking you.
- **After a rename, a phone that was set up isn't told.** The browser shows its saved copy of ARIA, which can't connect and says that the PC
  may be asleep.
- **The fingerprint is shown nowhere.** ARIA works it out for the PC's window and the phone to be compared, but no screen has it.

Not checked: Android itself, for the download too. The phone's *paused* fits what's above, and in the test a download that was cut off
couldn't go on either, but nothing here has seen that phone's log. People report that Chrome and Edge there accept a certificate that's
installed this way, and the menu names above come from Google's and a Samsung guide's descriptions. They differ per phone and version.

## The fix

### 1. A download that can't pause (S)

- **Download the certificate** gets the file with the page's own connection as soon as the steps are open, and saves it from the page (a
  `blob:` link). Nothing has to connect when you tap it. When getting it fails, the button says so and tries again.
- An iPhone keeps the plain link: Safari offers to install a certificate only when it opens one from a server.
- The server also says how large the file is, which it doesn't today.
- **On the PC**, Customize › General › Devices gets **Save the certificate…**. It puts `aria-ca.crt` in the PC's Downloads folder and shows it
  there, to send to a phone by cable, Quick Share or mail. That works for any phone, whatever its browser does, and it comes from the PC
  itself, so there's no unproven connection in between. Only at the PC, like the rest of that page.
- The steps on the phone name this way too: *Doesn't it download? Save it on the PC and send it here.*

### 2. A step right after adding a phone (S)

- After Allow, the phone shows one page before the chat: *One more step: let this phone recognize your PC*. It has the four steps above, with
  part 1's download as a button, and **Later**.
- Later is always possible, and it isn't asked again. More then has a line *Your browser doesn't recognize this PC yet*, until it does.
- The PC's dialog says the same after Allow, in place of today's sentence.

### 3. ARIA says whether it worked (S)

- The page tries its service worker at the start, when you come back to it and when the PC answers again, until it's trusted. So installing the
  certificate while ARIA is open can be enough, on a browser that notices.
- Trusted is only what the browser confirmed just now. A service worker that's kept from before says nothing when the PC is gone or has
  another certificate: then it isn't known, and the steps stay.
- This device shows *This browser recognizes your PC* with a check mark, or the steps. The step from part 2 goes by itself once it worked.
- The phone tells the PC, so its row on the Devices page says *certificate installed* or *no certificate yet*. It's only a hint: no
  permission depends on it, and it's cleared when ARIA makes a new authority.

### 4. The right steps for the phone in your hand (S)

- Pixel and other Androids, Samsung, iPhone, Windows and Mac each get their own steps, by what the browser says it is. Chrome names every
  phone alike in its user agent, so it's asked for the model. Every version names the
  exact choice (*CA certificate*) and closing the browser at the end.
- Firefox on Android has a store of its own and may go on warning. It gets a line that says so and suggests Chrome.

### 5. The fingerprint, to be sure it's yours (S)

- The Devices page on the PC and This device on the phone show the certificate's name and SHA-256 fingerprint. Android shows it too, under
  Trusted credentials › User.
- What counts is comparing Android's with the PC's: the page on the phone came over the connection that isn't proven yet. So the text asks
  for that, as an extra for a network you don't trust fully.

### 6. A renamed PC says so (S)

- When ARIA makes a new authority while there are devices, the Devices page says: *This PC has a new name, so its certificate is new too.
  Install it again on your devices.* The line goes per device once part 3 hears from it.
- The saved copy of ARIA on a phone adds the certificate to what may be wrong after 20 seconds, next to the link that shows what the browser
  says.

### Tests

| What | How |
|---|---|
| The certificate is saved from the page, also when the PC is gone at the tap, and past a warning instead of with it switched off | The new `ui-certificate` spec, as in the check above |
| Save the certificate on the PC: only the certificate, never a key, and refused from a device | `lan.test.ts`, `api-actions.test.ts`, `ui-lan` |
| Trusted or not, as the page sees it | A browser with and without the authority installed, as in the check above, in `ui-certificate` (Linux: `certutil`; skipped where it's missing); every answer a browser can give in `certificate.test.tsx` |
| The step after Allow, and Later | `ui-certificate`, `ui-lan` (not trusted), `ui-home-screen` (trusted) |
| The steps per device | `certificate.test.tsx` |
| What a device says about itself changes no permission, and only its own row; a new authority clears it | `lan.test.ts` |
| The phone checks on the new page | `ui-certificate`, `ui-lan` |
| By hand | Your phone: does the file arrive, does Chrome take it, and does ARIA say so? With parts 5 and 6: the fingerprint on both sides, and a rename |

## Order

Parts 1 to 4 go in the next preview together. Parts 5 and 6 can follow. Whether the phone then saves the file and Chrome takes the certificate
can't be checked here: that needs your phone.

If the phone doesn't let you install a certificate (a company may forbid it on a work phone), ARIA goes on working behind the warning. The
way out is then Tailscale, below.

## Not chosen

| Instead | Why not |
|---|---|
| A certificate from a public authority for the address | None gives one for a private address |
| Your own domain, with a certificate from Let's Encrypt | No step on the phone, but you need a domain, a key to its DNS on the PC and a renewal every few weeks, and the name goes in a public log. Some routers block a public name that leads to a private address |
| A service of ARIA's that hands out names and certificates | It needs a server that's always there, for an app that works without one |
| Tailscale | A good follow-up, not a replacement: its own names have real certificates, and it also works away from home. It needs its app and an account on both sides, and ARIA doesn't answer its addresses yet |
| The certificate over plain HTTP, on a port of its own | It's how some other tools do it, and no warning is in the way. But it's another open port with a firewall rule of its own, and Chrome warns about such downloads too. Part 1 needs neither. It's the next thing to try if part 1 doesn't work on a real phone |
| Plain HTTP for all of ARIA | No warning page, but anyone on the Wi-Fi can read along, and browsers refuse the microphone |
