# Plan: a phone that always finds the PC

> Status: proposed · 2026-12-28. Nothing built yet. Follows [ARIA from any device on your network](lan-access-plan.md) (D109).

**In short:** ARIA's QR code points at the PC's *name* (`https://my-pc.local:47801`). On the first real phone that name didn't resolve:
`DNS_PROBE_FINISHED_NXDOMAIN`, scanned and typed. The code should point at the PC's *IP address*, with the name as the option. For that to
be dependable, ARIA also has to pick the right address when the PC has several, and say so when the address changes.

## What to do today, in v0.6.0-beta.11

1. Customize › General › Devices › **Add a device…**
2. Tick **The phone can't find the PC: use its address instead of its name.** The QR code and the address under it change to
   `https://192.168.x.x:47801`.
3. Scan the new code. The browser warns about the certificate: Advanced, then go on.

What the phone's browser says next tells what's wrong:

| The phone says | What it means | What to do |
|---|---|---|
| A certificate warning (`ERR_CERT_AUTHORITY_INVALID`) | It works | Advanced, then go on to the page |
| `DNS_PROBE_FINISHED_NXDOMAIN` | It still uses the name | Tick the box, scan again |
| `ERR_CONNECTION_TIMED_OUT`, `ERR_ADDRESS_UNREACHABLE` | The address is right but blocked, or it's the wrong address or network | **Check** on the Devices page, then *Allow in Windows Firewall*. Phone on the same Wi-Fi: not the guest one, no mobile data, no VPN. Compare the address with `ipconfig` |
| `ERR_CONNECTION_REFUSED` | The PC answers, ARIA doesn't | Is ARIA Preview running, with the switch on? The port is 47801 for Preview, 47800 for ARIA |

## Why it fails

`links()` in [lan.ts](../packages/core/src/lan/lan.ts) makes the QR code from the first of `names()`, and that's always `<pc-name>.local`.
No DNS server knows such a name. The phone has to ask the whole network for it (multicast DNS), and Windows has to answer. The error says
that the phone got no answer. It never reached the PC, so the firewall rule for ARIA, the certificate and the port had no part in it yet.

Any of these is enough to break it, and ARIA controls none of them:

- **The phone:** Android resolves `.local` only since a resolver update of November 2021, and not over a VPN or mobile data.
- **The network:** routers, mesh systems and guest Wi-Fi often don't pass multicast between devices.
- **The PC:** multicast DNS can be turned off by a company's policy, or blocked for the kind of network Windows thinks it's on.

Which one it is here can't be told from the error. It doesn't matter for the fix: an IP address needs none of them.

## What was checked

On the code of v0.6.0-beta.11, on Linux:

- **The address already works.** The server listens on it, accepts it as `Host`, and the certificate is valid for it (Node checked it
  against ARIA's authority). Chromium opened a page at the address, past the warning. The 42 tests in `lan.test.ts` pass. `ui-lan` adds its
  phone by address too, but wasn't run for this.
- **ARIA can pick the wrong address.** `privateAddresses()` knows virtual adapters only by their name, and Windows calls many of them
  `Ethernet 2`. Between equals, the first one listed wins. With the other adapter listed first:

  | The PC's adapters | First now | Should be |
  |---|---|---|
  | Wi-Fi `192.168.1.20`, WSL | `192.168.1.20` | the same |
  | Cable `192.168.1.20`, a VPN called `Ethernet 2` | `10.8.0.6` | `192.168.1.20` |
  | Cable `192.168.1.20`, VirtualBox called `Ethernet 3` | `192.168.56.1` | `192.168.1.20` |
  | Cable `192.168.1.20`, Windows' mobile hotspot | `192.168.137.1` | `192.168.1.20` |

  The dialog shows only that first one, so there's no way to choose another. Once the address is the default, this matters for everyone.

Not checked: a real phone, a real Wi-Fi and Windows. What's said above about Android comes from excerpts of Google's documentation.

## The fix

### 1. The address first (S)

- `links()` gives the address as `link`, and the name as an optional `nameLink` (now it's `link` and `addressLink`).
- `urls()` puts the addresses before the name, so the Devices page, **Check** and `/doctor` show what works.
- The checkbox in Add a device turns around: *Use the PC's name instead. It stays the same when the address changes, but many phones can't
  find it.*
- Devices that were added by name keep working: the server goes on answering to both.

### 2. The right address (S)

- Order them by what Windows itself uses to reach the internet. A UDP socket that's connected to an outside address, without sending
  anything, says which of the PC's addresses that is.
- Put last: adapters that can't have neighbours (netmask `255.255.255.255`, as many VPNs have), and those with the hardware address of
  VirtualBox, VMware, Hyper-V or a TAP adapter. The names stay as a hint.
- With more than one address, Add a device lists them with their adapter (*Wi-Fi · 192.168.1.20*) and changes the code when you pick another.
  A VPN that takes all traffic can still fool the order, so the choice is needed.
- `fit()` restarts the server when the list changes. It should compare the addresses without their order, or a VPN that connects would cut
  every device off.

### 3. When the address changes (S)

This is the price of using the address. A phone's browser keeps its token for one address, so after a change it has to be added again. Most
routers give a PC the same address for a long time, but not forever.

- ARIA already keeps the address each device came in by. When the PC no longer has it, the device's row says so: *Added at 192.168.1.20,
  but this PC is now at 192.168.1.34.*
- **Add again** on that row opens the dialog. After Allow, the device replaces its old entry and keeps its level.
- The dialog and the README mention the lasting cure: reserve the PC's address in the router.

### 4. A dialog that says what's wrong (S)

Today it waits for five minutes, whatever goes wrong on the phone.

- Opening it runs **Check**, and shows a problem (firewall, public network) above the code, with its button.
- When a device connects, it says *A device reached this PC. Go on past the browser's warning.* So a certificate warning looks like progress.
- After 20 seconds without one, it shows the table from the top of this page, in short.

### Tests

| What | How |
|---|---|
| The code has the address, `nameLink` the name | `lan.test.ts`, `devices.test.tsx` |
| The order, for each row of the adapter table, plus a `/32` VPN and a VPN with all traffic | `lan.test.ts`, with the outside address given by the test: tests never reach the network |
| A new order doesn't restart the server, a new address does | `lan.test.ts` |
| Another address: the row says so, Add again replaces the entry and keeps its level | `lan.test.ts`, `devices.test.tsx` |
| The whole way without touching the checkbox, and the dialog's messages | `ui-lan` |
| By hand | Your phone: scan the code, on Wi-Fi with the PC on Wi-Fi and on a cable, with a VPN on the PC on and off |

## Order

Parts 1 and 2 together are the fix, and go to ARIA Preview first: part 1 alone would send some PCs' phones to a VPN's address. Parts 3 and 4
can follow in the next preview. The change belongs on the branch of RobbieDemaegdt/aria#50, before that goes to `main`, and then in `preview`.
It takes D112 in [the decisions log](../PLAN.md#03-decisions-log).

## Not chosen

- **Only the address, no name.** The name is better where it works, since it survives a change of address.
- **ARIA answering for the name itself.** Windows already does. The phone or the network would still be in the way.
- **A public name that points to a private address** (such as sslip.io). It needs the internet and tells an outside service the PC's address,
  some routers block such answers, and ARIA's certificate is limited to the PC's name on purpose.
- **Plain HTTP.** It has nothing to do with this error, and the token would be readable on the Wi-Fi.
