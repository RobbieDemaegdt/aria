# Plan: ARIA from outside your home

> Status: decided · 2026-12-28. **WireGuard, which runs at home already, and nothing built into ARIA for it.** [How to use it](#with-wireguard-at-home),
> not tried yet. Tailscale and the reverse proxy below aren't built; they stay here as the ideas they were. Follows
> [ARIA from any device on your network](lan-access-plan.md) (D109), which leaves this out.

**In short:** yes, it's possible, and without putting ARIA on the internet. With a VPN into your home network the phone reaches the PC as if it
were at home, and ARIA goes on answering private addresses only. WireGuard does that with ARIA as it is.

## With WireGuard at home

Away from home, switch WireGuard on and open ARIA at the **same address as at home** (`https://192.168.1.20:47801`, with your PC's address). The
phone is known at that address already and its certificate covers it, so there's nothing to add or install again.

1. **On the phone**, *Allowed IPs* of the WireGuard connection has to have your home network in it, such as `192.168.1.0/24`, or everything
   (`0.0.0.0/0`).
2. **On the PC**, turn on **Keep this PC awake**. A PC that sleeps doesn't answer.
3. **Try it on mobile data**, with Wi-Fi off.

**When it takes too long and nothing comes**, it's most likely Windows' firewall. *Allow in Windows Firewall* lets in your home network only.
What the PC sees depends on where WireGuard runs:

| WireGuard gives the phone | The PC sees | Windows' firewall |
|---|---|---|
| An address in the home network, or it translates to its own (NAT) | A device at home | Lets it in |
| An address of its own network, such as `10.8.0.2`, and passes it on | That address. ARIA answers it, as it's private | ARIA's rule keeps it out |

For the second, one rule more, in PowerShell as administrator, with WireGuard's own network in place of `10.8.0.0/24`:

```powershell
New-NetFirewallRule -DisplayName "ARIA over WireGuard" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 47801 -RemoteAddress 10.8.0.0/24 -Profile Private
```

Port 47801 is ARIA Preview's; ARIA itself has 47800.

**Somewhere else's Wi-Fi with the same addresses as yours** (often `192.168.1.x` or `192.168.0.x`) can be in the way, since the phone then looks for
your PC there. Use mobile data, or let everything go through WireGuard.

**When WireGuard runs on this PC itself**, use the PC's WireGuard address: **Add a device…**, and choose it under *The code leads to*. The phone has
to be added once more for that address. Windows may see that network as public; the rule above then needs `-Profile Any`.

**If the extra rule turns out to be needed**, ARIA could make it itself: a small change to *Allow in Windows Firewall*. Not planned until then.

The rest of this page is what was compared before that.

## The ideas

| | What you do | ARIA today | Who could get at it |
|---|---|---|---|
| **A. Tailscale** | Install it on the PC and the phone, sign in on both | Doesn't answer it: [what it would take](#not-built-tailscale-in-aria) | Only devices signed in to your Tailscale account |
| **B. WireGuard at home** (chosen), in the router or on a machine of its own | It runs already | Works, maybe with [a firewall rule](#with-wireguard-at-home) | Only devices you added in the router |
| **C. ZeroTier, or WireGuard on the PC** | Install it on both, make a network | Works, with a setting in Windows | Only devices you let into that network |
| **D. Telegram** | Set it up in Customize › Notifications | Works: messages, questions and answers, without the screens | Your own Telegram chat |
| **E. A tunnel** (Cloudflare, ngrok) | Run its program on the PC | Refused: it comes from the PC itself | Anyone who finds the address reaches the sign-in page, and the service can read along |
| **F. A reverse proxy of your own** | A domain, and a proxy (Caddy, nginx) at home or on a rented server | Works from another machine at home, not from the PC itself: [more below](#not-built-a-reverse-proxy) | Everyone on the internet reaches the proxy, and ARIA's page behind it |
| **G. A forwarded port in the router** | – | Refused: ARIA answers no public address | Everyone on the internet knocks. **Don't** |

## Other ways without a new version

Not tried with real devices. ARIA's part was checked with its own code: it offers such an address, answers devices from it, and its certificate
covers it, so a phone that has the certificate doesn't need another one.

**With ZeroTier (C).** Install it on the PC and the phone, join both to one network and allow both there. Then:

1. Windows sees that network as *public* and keeps devices out. Make it private: in PowerShell as administrator,
   `Get-NetConnectionProfile | Where-Object InterfaceAlias -like "Zero*" | Set-NetConnectionProfile -NetworkCategory Private`.
2. In ARIA: Customize › General › Devices › **Check**, then **Add a device…**, and under *The code leads to* choose ZeroTier's address.
3. Add the phone again with that code. A browser keeps its access per address. This address works at home too, so you can use only this one.

Turn on **Keep this PC awake** here too. A PC that sleeps can't be woken from outside. An Android phone has one VPN at a time, so this
one and one from your work take turns.

## Not built: Tailscale in ARIA

### Why it doesn't work today

Tailscale gives each device an address from `100.64.0.0/10`. ARIA doesn't count that as private, and rightly so: internet providers use the
same range for their customers. So it doesn't listen there, answers nobody from there, and its certificate can't cover it. Allowing the range
in that certificate would make every phone install a new one. Tailscale has something better: a name (`my-pc.tail1234.ts.net`) with a
certificate of Let's Encrypt.

### Phase 1: One address, at home and away (M)

- **A switch** under Devices, off by default: **Also from outside, with Tailscale**. It's there when Tailscale runs on the PC. Else it says what
  Tailscale is and where to get it.
- **ARIA asks Tailscale**, with its own command line program: this PC's name and address there, and the certificate for that name. It asks for a
  new one in time and keeps the key in the keychain.
- **One server, two certificates**: the public one for Tailscale's name, ARIA's own for the home network. Tried with Node: each browser gets
  the right one, and the phones you have notice nothing.
- **Only through Tailscale.** ARIA listens on Tailscale's own address and answers `100.64.0.0/10` only there, so never a provider's network. The
  firewall gets a rule of its own for that, next to the one for the home network.
- **The code leads to** gets *Anywhere, with Tailscale*, and that comes first once the switch is on. The phone is added once more, at that
  address, and then uses it everywhere. At home the traffic normally stays at home.
- **Without the certificate it stays off.** HTTPS has to be switched on once in Tailscale's settings; ARIA says where. It doesn't fall back to a
  warning.

### Phase 2: More careful from outside (S)

- **Only you.** Tailscale knows whose device asks. ARIA lets in only devices of the same Tailscale user as the PC, before it looks at the token.
  A device that someone shared with you, or a colleague in the same Tailscale network, doesn't even get the page.
- **Per device**: *also from outside*, or only at home. A lost phone is removed in ARIA, in Tailscale, or in both.
- **The PIN** for a sensitive change counts for one change from outside, instead of ten minutes.
- The list of devices says when one is outside, and ARIA's log says it with each change.

### Phase 3: Say what's wrong (S)

- *Reconnecting to your PC…* on the phone adds: *Away from home? Switch on Tailscale.*
- **Check** and `/doctor` know: Tailscale isn't running, signed out, without HTTPS, blocked by the firewall, or the PC may go to sleep.
- A tap on a notification opens its card from outside too, since its link then has the name that works everywhere.

### Phase 4: Try it, and look for a way in (S)

- With a phone on mobile data: adding it, a long task, a lost connection, the PC restarted, the certificate renewed.
- `/security-review` of the change, and a try from a second Tailscale user: nothing may answer.
- [SECURITY.md](../SECURITY.md) then says what this opens.

### Tests

| What | How |
|---|---|
| What Tailscale says, and everything that can be missing in it | A scripted `tailscale` program: running, signed out, without HTTPS, gone |
| Which certificate goes to whom, and a new one without a restart | `lan.test.ts`, with two authorities, as tried above |
| `100.64.0.0/10` answered on Tailscale's address only, and only the same user | `lan.test.ts` |
| From adding a phone to a change with the PIN, by the other name | `ui-lan` |
| By hand | Phase 4's list |

## Not built: a reverse proxy

A reverse proxy stands on the internet with a name and a real certificate, and passes what comes in on to ARIA. It can be done, and ARIA could
help with it. It's for when an app on the phone isn't possible, or when you want ARIA in any browser.

**What ARIA does with one today** (tried with a small proxy in front of ARIA's real server):

| | |
|---|---|
| The proxy runs on the PC itself | Refused, like everything from the PC |
| It runs on another machine at home and keeps the public name | Refused: ARIA answers only to its own names |
| The same, and it puts the PC's address in the `Host` header | Works: the page, adding a device, actions and the live stream |
| A stranger sends 31 wrong tokens through it | **Your own phone is locked out for a minute** too: ARIA sees one address for everybody |

So someone with a home server could do it now, but shouldn't: ARIA was made for a network where strangers don't knock.

**What would have to be built** to make it safe (L, against M for Tailscale):

1. **A gate before ARIA's page.** Without it, everyone who finds the name reaches a program that can run commands on your PC, and a single
   mistake in ARIA is enough. A certificate per device, or a sign-in with a second factor, that the proxy checks first.
2. **ARIA knows the proxy**: its address and the public name, set at the PC. Then it counts wrong tries per visitor, and says who comes from
   outside.
3. **No adding of devices from outside**, and the PIN for each sensitive change.
4. **A way in without opening the router**: the PC connects to the rented server, and that passes the traffic on without being able to read it.
   The certificate and its key stay on the PC.
5. **Someone who looks after it**: the server's updates, the domain, and an ARIA that's updated the same day when a hole is found.

| | Tailscale | A reverse proxy |
|---|---|---|
| On the phone | An app, and it takes the place of another VPN | Nothing, any browser |
| Who can knock | Your own devices | The whole internet |
| Costs | Free for personal use | A domain, and a server unless you have one at home |
| To look after | An account | A server, a domain, updates |
| To build | M | L, and a security review from outside |

## What to know first

- **More depends on the phone.** From outside, an unlocked phone with full control is control of the PC, wherever it is. *Look only* stays the
  safe choice for a device you may lose.
- **Tailscale is a company between your devices.** It doesn't see what goes through, but it decides which devices belong to your network. So its
  account needs a second factor. Its free plan is for personal, non-commercial use.
- **The PC's name becomes public**: certificates are listed in a public log, with the name (`my-pc.tail1234.ts.net`) and nothing else. Give the PC
  a name in Tailscale that says nothing before you switch this on.
- **A work PC or a company network**: a VPN of your own may be against its rules. Ask first.
- **The PC has to be on**, awake and signed in, with ARIA running.

## Decided

- **WireGuard, and no VPN built into ARIA** (2026-12-28): it runs at home already, so there's nothing to add but a firewall rule at most.
- From outside, a device may do what it may at home. *Look only* is there for one you may lose.

## Not chosen

- **Forwarding a port.** It puts a program that can run commands on your PC in front of the whole internet. ARIA refuses it, and should go on
  doing so.
- **A tunnel to a public address.** The page to sign in is then for everyone, and the service in between can read everything. ARIA also refuses
  what comes from the PC itself, so that a task can't use it.
- **A service of ARIA's in between.** It needs a server that's always there, has to be paid for, and would be worth attacking.
- **Remote desktop.** It works today with any such program, for the whole PC, but ARIA's window isn't made for a phone's screen.
