# Plan: a phone that always finds the PC

> Status: all four parts built · 2026-12-28 (D112 in [the decisions log](../PLAN.md#03-decisions-log)). The phone that failed connects with
> v0.6.0-beta.12. [The rest of the list](#to-try-by-hand) isn't tried yet. Follows
> [ARIA from any device on your network](lan-access-plan.md) (D109).

**In short:** ARIA's QR code points at the PC's *name* (`https://my-pc.local:47801`). On the first real phone that name didn't resolve:
`DNS_PROBE_FINISHED_NXDOMAIN`, scanned and typed. Now the code points at the PC's *IP address*, with the name as an option. To make that
dependable, ARIA also picks the right address when the PC has several, and says so when the address changes.

## What to do in v0.6.0-beta.11, without this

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

## Why it failed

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

## What changed

### 1. The address first

- The pairing has `links`, one per way to reach the PC: its addresses with the name of their adapter, then its name. The QR code is the
  first, and a choice below it (*The code leads to*) has the others.
- The Devices page, **Check** and `/doctor` show the address first too.
- Devices that were added by name keep working: the server goes on answering to both.

### 2. The right address

`privateAddresses()` in [network.ts](../packages/core/src/lan/network.ts) orders them:

1. What isn't virtual, before what is. That goes by the adapter's name as before, and now also by the hardware address: VirtualBox, VMware,
   Hyper-V, OpenVPN, Cisco, Palo Alto, and tunnels, which have none.
2. Then the one Windows reaches the internet by. A UDP socket that's connected to an outside address says which that is, and sends nothing.
3. Then Wi-Fi. An adapter that's alone in its network (netmask `255.255.255.255`, as many VPNs have) comes last.

A VPN that takes all traffic and shows none of these signs still comes first. That's what the choice in the dialog is for. Another order
doesn't restart the server, so a VPN whose address was already there can't cut a device off by becoming the way out.

### 3. When the address changes

This is the price of using the address: a phone's browser keeps its token for one address, so after a change it has to be added again. Most
routers give a PC the same address for a long time, but not forever.

- The device's row says that the PC isn't at the address it knows. That's also so while a laptop is on another network, and it says that.
- **Add again** opens the dialog for that device. After Allow, the new one takes its place and keeps its access: a Look only device can't
  come back with full control. Refused, the old one stays.
- The dialog and the README mention the lasting cure: reserve the PC's address in the router.

### 4. A dialog that says what's wrong

- It runs **Check** when it opens, and shows a problem (firewall, public network) above the code, with its button.
- *A device reached this PC* appears as soon as one connects, so a certificate warning on the phone looks like progress. Devices that have
  ARIA open don't count. One that was added before and comes back at that moment does; the message then is wrong, and harmless.
- After 20 seconds without one, it says what the phone's error means.

### Tests

| What | Where |
|---|---|
| The order, for each row of the table above, VPNs with all traffic, a tunnel, and Hyper-V's own switch | `lan.test.ts` |
| Every way to reach the PC with the same code; another order cuts nobody off, another address does | `lan.test.ts` |
| A lost address, Add again (allowed, refused, with the access it had), the old token's end | `lan.test.ts`, `devices.test.tsx` |
| A device that connects and says nothing is noticed; one that has ARIA open isn't | `lan.test.ts` |
| Adding a phone without choosing anything, the name's hint, and the dialog's messages | `ui-lan` |

`no-network.ts` now lets tests use all of 127.x.x.x, so one can give the PC several addresses.

### To try by hand

1. Scan the code with the phone that failed. Nothing to tick. **Works** (2026-12-28, v0.6.0-beta.12).
2. The same with the PC on Wi-Fi, on a cable, and with a VPN on. Does *The code leads to* start with the right one?
3. Block ARIA in Windows' firewall. Does the dialog say so, and does its button fix it?
4. Give the PC another address (in the router, or by another network). Does the row say so, and does **Add again** work?

## Not chosen

- **Only the address, no name.** The name is better where it works, since it survives a change of address.
- **ARIA answering for the name itself.** Windows already does. The phone or the network would still be in the way.
- **A public name that points to a private address** (such as sslip.io). It needs the internet and tells an outside service the PC's address,
  some routers block such answers, and ARIA's certificate is limited to the PC's name on purpose.
- **Plain HTTP.** It has nothing to do with this error, and the token would be readable on the Wi-Fi.
