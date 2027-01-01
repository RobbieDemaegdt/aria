# 13. ARIA on a Linux server

ARIA can run on a Linux server that has no screen, all day, so that tasks keep going when your laptop is closed. You then use it
from your laptop, your phone or the ARIA app, which opens the server's ARIA next to your own. This is new in the current
preview, and this chapter takes you from the first download to daily use.

> **Preview.** The server service comes with the 0.7 preview releases. From a pre-release, the service is called **ARIA Preview**,
> with the command `aria-preview` instead of `aria`. Where this chapter says `aria`, use `aria-preview` in that case.

## What you need

- A Linux server with **systemd**, such as Ubuntu 22.04 or newer, Debian 12 or Fedora, on x64 or arm64.
- A user with `sudo` rights on that server. Most of the commands below need `sudo`.
- Git, the GitHub CLI (`gh`), and a few system packages, which the first command installs.
- A GitHub Copilot subscription, for the same reasons as on a desktop.

## Install

1. Download the file `ARIA-Server-<version>-linux-x64.tar.gz` (or `-arm64` for an ARM machine), and `SHA256SUMS` next to it, from the
   Releases page of the project. Then check the download:

   ```bash
   sha256sum --check --ignore-missing SHA256SUMS
   ```

   Each file must say `OK`.
2. Unpack it, and install the packages ARIA needs:

   ```bash
   tar -xzf ARIA-Server-<version>-linux-x64.tar.gz
   sudo apt install git gh bubblewrap slirp4netns iptables curl libnss-resolve
   ```

   On Fedora, install the same tools with `dnf`.
3. Run the installer:

   ```bash
   sudo "$PWD/ARIA-Server-<version>-linux-x64/install.sh"
   ```

   The installer creates a system user called `aria`, whose files nobody else can read, and a service called `aria` that starts
   with the machine. Your data lives under `/var/lib/aria`, and the settings are in `/etc/aria/aria.env`.

## The first start: three commands

These three steps connect the server to your GitHub and Copilot accounts, and to your devices. Run them on the server, in order.

1. **Sign in to GitHub and Copilot:**

   ```bash
   sudo aria sign-in
   ```

   The command shows a code. Open the address it gives in any browser, on any computer, and enter the code.

2. **Allow your devices to reach ARIA:**

   ```bash
   sudo aria devices on
   ```

   ARIA asks on which of the server's networks it may answer, and asks you to choose a **PIN** for sensitive changes from a device.
   If you use a VPN of your own, such as WireGuard, choose its network first. ARIA never answers on a public address. If a firewall
   is in the way, the command says the line that opens it.

3. **Add a device:**

   ```bash
   sudo aria devices add
   ```

   The command shows a code to scan with a phone, an address to open in a browser, and a link for ARIA's app. On both sides, the same four
   digits appear. Say yes on the server side, once you have checked them. [Chapter 12](12-phone-and-other-computers.md) explains the
   rest, including the certificate on the phone.

Then check that everything is in order:

```bash
sudo aria status
sudo aria doctor
```

`status` says whether ARIA runs, what its tasks are doing, and where your devices can reach it. `doctor` lists what is missing and how
to fix it, with a mark for each line, as on the desktop.

## Projects on the server

ARIA works on your repositories on the server. Have ARIA clone them, or copy them into `/var/lib/aria/projects`. The projects are
then found the same way as on a desktop.

Programs your projects need, such as a particular version of Node or .NET, must be on the `PATH` of the service. Add them to the
`PATH` line in `/etc/aria/aria.env`, then restart ARIA with `sudo aria restart`.

Tasks on a server run **only in the sandbox**. If the sandbox does not work on your server, no task starts, and `sudo aria doctor`
says why. The sandbox is explained in [chapter 11](11-safety-and-permissions.md).

## Signing in to an MCP server

Some integrations, such as Work IQ, need you to sign in. On a server, the sign-in ends on a page your browser cannot open, because that
page is on the server. Copy the address of that page from your browser, and paste it into ARIA, which asks for it. In ARIA's app you
do not have to do this, because the app does it for you.

## Everyday commands

Run these with `sudo` when the command needs it. The table lists them all.

| Command | What it does |
| --- | --- |
| `aria status` | Whether ARIA runs, its tasks, its update, its sandbox, and where your devices reach it |
| `aria doctor` | What is missing or wrong, and how to put it right |
| `aria sign-in` | Signs in to GitHub and Copilot, with a code you enter in any browser |
| `aria devices` | Lists your devices |
| `aria devices on` / `aria devices off` | Lets devices reach ARIA, or stops it |
| `aria devices add` | Adds a device: a code to scan, and four digits to compare |
| `aria devices remove <device>` | Removes a device |
| `aria devices access <device> full` or `look` | Gives a device full control, or look-only access |
| `aria devices pin` | Sets the PIN for sensitive changes from a device, asking you to type it twice. `aria devices pin --remove` removes it. |
| `aria devices unlock <device>` | Lets a device try again, after five wrong PINs |
| `aria listen [network…]` | Chooses the networks on which ARIA answers |
| `aria certificate [file]` | Shows ARIA's certificate, or writes it to a file for a device that cannot download it |
| `aria timezone [zone]` | Shows or sets the time zone of your routines and timesheet, such as `Europe/Brussels`. `aria timezone server` uses the server's own. |
| `aria logs` | Shows what the service said. `aria logs -f` follows it as it happens. |
| `aria restart` | Restarts ARIA. It asks first if tasks are running. |
| `aria update` | Installs a newer version. It goes back to the previous one if the new one does not run. |
| `aria uninstall` | Removes ARIA. Your data and projects stay, unless you add `--data`. |
| `aria version` | The version of ARIA |

Use `aria help` for the same list on the server.

## Updates

On a server, ARIA's updates work like the desktop's. When a newer version is available, a bar at the top of your devices' pages says
so, with **Update now**. Clicking it asks for your PIN, and the server installs the update. At the terminal, `sudo aria update` does the same.

ARIA asks only for a version. A small program checks the new version against GitHub's own checksum before it installs anything.
**If the new version does not start, or does not stay running, the server goes back to the previous one by itself**, with your data as
it was, and tells you why.

Tasks that are running stop during an update, and they can be resumed afterwards.

## Time zone

Routines and the timesheet use the server's time zone unless you set one. A routine that should run at 09:00 for you needs your time zone:

```bash
sudo aria timezone Europe/Brussels
```

Check the result with `aria timezone` on its own.

## Logs and troubleshooting

- **`sudo aria logs`** shows the latest messages of the service. Use `sudo aria logs -f` to follow them while you try something.
- **"ARIA isn't running."** Start it with `sudo systemctl start aria`, then look at the logs.
- **"That needs sudo."** Run the command with `sudo` in front.
- **"It's still starting."** Give it a minute after a restart, and try `aria status` again.
- **A device cannot reach ARIA.** Run `sudo aria status` to see the addresses. Check that the device is on the same network, or on your VPN, and
  that `aria devices` shows the device. Read the lines of `sudo aria doctor` for the firewall.
- **Tasks do not start.** Run `sudo aria doctor`. The sandbox and the Copilot sign-in are the two usual causes.

## Uninstalling

```bash
sudo aria uninstall
```

This removes ARIA from the server and keeps your data and projects. To remove them too, use `sudo aria uninstall --data`. Only do that
when you are sure, because the projects in `/var/lib/aria/projects` go with it.

## The app's view of the server

On the desktop, an ARIA on a server appears in the strip on the left, with its own chat, sessions and settings. The settings on its
**Devices** page are decided on the server. Chapter 12 explains the app side, and how to open a task's folder in VS Code over SSH.
