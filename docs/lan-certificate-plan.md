# Plan: a phone that trusts the PC

> Status: proposed · 2026-12-28. Nothing built yet. Follows [ARIA from any device on your network](lan-access-plan.md) (D109) and
> [a phone that always finds the PC](lan-address-plan.md) (D112).

**In short:** the phone connects now, but its browser says the connection isn't secure. It's encrypted; what's missing is proof that the
other side is your PC. ARIA makes its own certificate for that, and the phone has to be told once to trust it. That already works, but the
steps are hidden, nothing says whether they worked, and there's no way to check that it's the right certificate. This plan fixes those.

## What to do today, in v0.6.0-beta.12

On an Android phone, on your home Wi-Fi:

1. In ARIA on the phone: **More › This device › Download the certificate**. The file is `aria-ca.crt`.
2. In the phone's **Settings**, search for **CA certificate**. If the search finds nothing:
   - Pixel: Security & privacy › More security settings › Encryption & credentials › Install a certificate › CA certificate.
   - Samsung: Security and privacy › More security settings › Install from device storage › CA certificate.
3. Choose **Install anyway**, confirm with your PIN, and pick `aria-ca.crt` from Downloads. It has to be *CA certificate*: the choices for
   VPN, apps and Wi-Fi do nothing for the browser.
4. Close the browser completely (swipe it away from the recent apps) and open ARIA's address again. The warning is gone.

You do this once per phone. Android then says that your network may be monitored. It says that about every certificate you add yourself.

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

- **A page can tell whether it's trusted.** Its service worker is refused with a `SecurityError` before the certificate is installed, and
  registers after. So ARIA can say whether it worked, without asking you.
- **After a rename, a phone that was set up isn't told.** The browser shows its saved copy of ARIA, which can't connect and says that the PC
  may be asleep.
- **The fingerprint is shown nowhere.** ARIA works it out for the PC's window and the phone to be compared, but no screen has it.

Not checked: Android itself. People report that Chrome and Edge there accept a certificate that's installed this way, and the menu names
above come from Google's and a Samsung guide's descriptions. They differ per phone and version.

## The fix

### 1. A step right after adding a phone (S)

- After Allow, the phone shows one page before the chat: *One more step: let this phone recognize your PC*. It has the four steps above, with
  the download as a button, and **Later**.
- Later is always possible, and it isn't asked again. More then has a line *Your browser doesn't recognize this PC yet*, until it does.
- The PC's dialog says the same after Allow, in place of today's sentence.

### 2. ARIA says whether it worked (S)

- The page tries its service worker at the start, as it does now, and keeps the answer: trusted, or not yet.
- This device shows *This browser recognizes your PC* with a check mark, or the steps. The step from part 1 goes by itself once it worked.
- The phone tells the PC, so its row on the Devices page says *certificate installed* or *not yet*. It's only a hint: no permission
  depends on it.

### 3. The right steps for the phone in your hand (S)

- Pixel and other Androids, Samsung, iPhone, and Windows each get their own steps, by what the browser says it is. Every version names the
  exact choice (*CA certificate*) and closing the browser at the end.
- Firefox on Android has a store of its own and may go on warning. It gets a line that says so and suggests Chrome.

### 4. The fingerprint, to be sure it's yours (S)

- The Devices page on the PC and This device on the phone show the certificate's name and SHA-256 fingerprint. Android shows it too, under
  Trusted credentials › User.
- What counts is comparing Android's with the PC's: the page on the phone came over the connection that isn't proven yet. So the text asks
  for that, as an extra for a network you don't trust fully.

### 5. A renamed PC says so (S)

- When ARIA makes a new authority while there are devices, the Devices page says: *This PC has a new name, so its certificate is new too.
  Install it again on your devices.* The line goes per device once part 2 hears from it.
- The saved copy of ARIA on a phone adds the certificate to what may be wrong after 20 seconds, next to the link that shows what the browser
  says.

### Tests

| What | How |
|---|---|
| Trusted or not, as the page sees it | A browser with and without the authority installed, as in the check above, in a new `ui-certificate` spec (Linux: `certutil`; skipped where it's missing) |
| The step after Allow, Later, and that it goes by itself | `ui-lan` (not trusted), `ui-home-screen` (trusted) |
| The steps per device, and the fingerprint on both sides | `devices.test.tsx` |
| What a device says about itself changes no permission, and only its own row | `lan.test.ts` |
| A rename with and without devices | `lan.test.ts` |
| The phone checks on the new page | `ui-phone-screens` |
| By hand | Your phone: today's steps first, then the new ones |

## Order

Try today's steps on your phone first: that settles the one thing that can't be checked here. If they work, parts 1 to 3 are what makes them
easy, and go in the next preview together. Parts 4 and 5 can follow. It takes D113 in [the decisions log](../PLAN.md#03-decisions-log).

If the phone doesn't let you install a certificate (a company may forbid it on a work phone), ARIA goes on working behind the warning. The
way out is then Tailscale, below.

## Not chosen

| Instead | Why not |
|---|---|
| A certificate from a public authority for the address | None gives one for a private address |
| Your own domain, with a certificate from Let's Encrypt | No step on the phone, but you need a domain, a key to its DNS on the PC and a renewal every few weeks, and the name goes in a public log. Some routers block a public name that leads to a private address |
| A service of ARIA's that hands out names and certificates | It needs a server that's always there, for an app that works without one |
| Tailscale | A good follow-up, not a replacement: its own names have real certificates, and it also works away from home. It needs its app and an account on both sides, and ARIA doesn't answer its addresses yet |
| Plain HTTP | No warning page, but anyone on the Wi-Fi can read along, and browsers refuse the microphone |
