# 12. Phone, tablet and other computers

ARIA can be used from more places than the computer it runs on. This chapter covers three ways to reach it:

1. **From a phone, a tablet or another PC** in your own home or office network, through its web browser. It arrived in ARIA
   0.6.0, and it is off until you turn it on.
2. **From the ARIA app on another computer**, which can open an ARIA that runs on a server or on another PC, next to your own.
3. **From a Linux server**, where ARIA runs without a screen. This is covered in [chapter 13](13-linux-server.md).

Nothing in this chapter goes over the internet by default. Access from outside your network needs a VPN, explained at the end.

## Use ARIA from a phone or another PC

### Step 1: turn it on, on the ARIA computer

1. Open **Customize › General › Devices**.
2. Turn on **Use ARIA from other devices on this network**. It is off until you do.
3. The page shows the computer's **address**. If it says there is a problem, read the message. It often says that Windows' firewall is
   in the way. Click **Check** to test the network, and **Allow through firewall** if the page offers it.
4. Set a **PIN** (6 to 12 digits) with **Set a PIN**. The PIN protects sensitive changes made from a device, such as rules, the
   sandbox, keys, plugins, and exporting or importing your settings. Without a PIN, a device cannot make those changes at all.
5. Optional: tick **Keep this PC awake while this is on**. The screen can still turn off, and closing a laptop's lid still makes it sleep.

ARIA's access is limited to your network. Nothing goes over the internet, and the computer has to be awake for the device to reach it.

### Step 2: add the device

1. On the ARIA computer, click **Add a device…**. A dialog shows a **QR code** and a short code. The code works **once**, for five minutes.
2. On the phone or the other PC, scan the QR code with the camera. Without a camera, open the address shown under the code, and type the code.
3. The browser warns about ARIA's certificate the first time. This is expected: ARIA's own certificate is not known to the browser yet.
   Choose **Advanced**, then go on to the page.
4. The dialog on the ARIA computer now shows a question: **Let <device> use ARIA?**, with four digits. Check that the phone shows
   the same four digits, and then click **Allow**.

Choose the level of access in that dialog:

- **Allow** gives **Full control**: the device can do nearly everything you can do at this computer, and sensitive changes ask for the PIN.
- **Allow, look only** gives **Look only**: the device can read everything and change nothing.
- **Don't allow** refuses the request.

If nothing arrives on the ARIA computer after a while, the dialog says what may be in the way. The most common causes: the phone is
on a guest Wi-Fi, on mobile data, or on a VPN, instead of the same network as the computer. Put it on the same network, and try again.
If the code has run out, click **Make a new code**.

### Step 3: the certificate on the phone

To end the browser warning for good, the phone installs ARIA's certificate once. The phone's own screens guide you. On an Android
phone, install the certificate from the phone's **Settings**, as the page there shows. Do not open the file directly. On an iPhone,
follow the steps on the page.

If your phone cannot download the certificate, click **Save the certificate…** on the ARIA computer, and send the file to the phone
by cable, by Quick Share or by mail. The file holds nothing secret.

You can also do this later. In ARIA on the phone, open **More › This device**, which has the certificate and puts ARIA on the home
screen.

### Step 4: use it

Open ARIA in the phone's browser, or from its home screen icon. You get the same chat, cards and sessions as on the computer, in a
layout made for the phone. In **More › This device**, you choose:

- **Add to Home screen** or **Install app**, to have ARIA as an icon on the home screen.
- **Say announcements aloud on this device**, with **When something needs me**, and **Also when a task is done**. These are spoken by
  the phone, and they are separate from the computer's own settings.

On a phone, the back arrow on the screen, or the phone's back gesture, goes back one screen.

## Managing your devices

In **Customize › General › Devices**, each device is listed with its name, when it was last seen (**open now**, or
**seen 5 minutes ago**), and whether its certificate is installed.

- **The access menu** on each device switches it between **Full control** and **Look only**.
- **Remove** takes a device off the list, and it can no longer use ARIA. Click **Remove it** to confirm, or **Keep**.
- **Lost address.** If the computer got a new address from your router, the device's row says so and offers **Add again…**.
  To avoid this, reserve the computer's address in your router.
- **Five wrong PINs** lock a device out of sensitive changes. The row offers **Let it try again**.

A **Look only** device is a good choice for a tablet you want to use to watch tasks. A **Full control** device is as powerful as
your computer, so treat it the same way: remove it when you lose it.

[`SECURITY.md`](../../SECURITY.md) explains what this protects, and what it does not. [`docs/lan-access-plan.md`](../lan-access-plan.md)
describes how it works.

## ARIA on other computers, from the app

ARIA's app can open an ARIA that runs somewhere else, such as a server or another PC. Each one appears as a button in the **strip**
on the left of the window, with its initials. The number on the button is how many things there need you. Press **Ctrl+Tab** to go
to the next one.

### Add one

You need a link, or an address and a short code. Both come from the other ARIA:

- On a Linux server, run `sudo aria devices add` in a terminal. The command shows the link and the short code.
- On another PC that runs ARIA, open **Customize › General › Devices**, and click **Add a device…**.

Then, in the app, click **Add an ARIA…** (the + in the strip, or under **Customize › General › ARIA on other computers**). Paste the
link. Or type the address and the short code.

1. If you typed the address, the app shows a fingerprint. Compare it with the one shown on the other ARIA. If they match, click
   **It's the same**. If they differ, someone may be in between, so click **Stop**.
2. The other ARIA shows four digits. Check that the app shows the same digits, and say yes there.

Once added, the ARIA appears in the strip. A question from it shows as a toast with its name in front. The tray menu counts what
needs you in every ARIA you use. The quick prompt goes to the ARIA you are in, and says which that is.

### When an ARIA does not answer

The button of an ARIA that is not reachable shows what is wrong, and the window says it in plain words:

| The window says | What it means | What to do |
| --- | --- | --- |
| **Opening…** | The app is connecting. | Wait a moment. |
| **It doesn't answer at <address>** | The other ARIA is off, or this computer is not on its network or VPN. The app keeps trying. | Check the other computer. Click **Try again now**. |
| **Something else answers at <address>** | The address is answered by a different computer, or the other ARIA's certificate has changed. | Do not continue. Ask the owner of that ARIA, and add it again with a new link. |
| **It doesn't know this app anymore** | The device was removed there, or unused for 90 days. | Add it again. It keeps its name. |
| **Your keyring is locked** | The app cannot reach its key. | Unlock the keyring, then click **Try again**. |

### Run ARIA here, or not

The first checkbox in the app's settings is **Run ARIA on this computer**. When it is off, this computer runs no tasks and watches
nothing for you. It then needs neither Git nor Copilot. Turning it off asks you first: **Turn off when they're done** (if tasks are
running), **Turn off now**, or **Leave it on**. What ARIA already has here stays, for when you turn it on again.

### The app's own settings

The gear at the bottom of the strip opens the app's settings: whether ARIA runs here, the list of ARIAs elsewhere (each one has
**Name**, **Address**, **What SSH calls it on this computer**, a microphone switch, and **Remove…**), and the app's own options
(**Desktop & shortcuts**, the keyring, and **Updates**). The settings in **Customize** belong to the ARIA that you are in.

## VS Code over SSH, for a task on a server

When a task runs on a server, its folder is on that server. Click **Open in VS Code** on the task's session, and VS Code on your
laptop opens the folder over SSH. The first time, the app asks what SSH calls the server on your laptop, such as `aria@my-server`.
You say once, and it is remembered.

For this to work:

1. Your laptop needs the Visual Studio Code extension **Remote - SSH**.
2. Your server administrator must let your user sign in as the ARIA user. Only the user that ARIA runs as can read the task's folder, so
   the sign-in must be as that user. The README in the project explains the steps, and they need your administrator's approval.
3. Your SSH key must be in the list of keys the server accepts for that user.

If your ARIA was installed for your own user name (not for the separate `aria` user), you need none of this: sign in as yourself.

## Reaching ARIA from outside your network

Phone access works on your own network only, by design. To reach your home ARIA from a café or from work, use a VPN of your own, such
as **WireGuard**. The VPN puts your phone on your home network, and then everything above works as if you were at home. The
[remote access plan](../remote-access-plan.md#with-wireguard-at-home) describes a home setup step by step. ARIA never answers on a
public address, and it does not ask your router to open a port.

## Good habits

- **Use Look only** for any device you do not need to change things with.
- **Remove a device** you no longer use, or have lost.
- **Reserve the computer's address** in your router, so the link stays valid.
- **Keep the PIN** somewhere safe, and change it if someone saw it.
