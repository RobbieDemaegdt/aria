# 9. Notifications, focus and voice

ARIA tells you what needs you, and it tries not to interrupt you for anything else. This chapter explains how it decides when
to interrupt you, how it reaches you when you are away from your desk, and how to talk to it and let it talk back.

## What counts as "needs you"

Some things always need your attention. Others can wait. ARIA sorts them like this:

| Needs you now | Can wait |
| --- | --- |
| A question from a task | A task that made progress |
| An approval a task is waiting for | A check that passed |
| A plan to approve | A new comment on a pull request |
| A paused budget | A finished task that you will review later |
| A failure | A notification that can be sorted by a rule |
| A reminder that is due | |

The sidebar's red counter and the tray's number show the first column. The second column appears in the chat, quietly, and in
**My work**.

## Focus mode

**Focus mode** means "only what blocks me". While it is on, ARIA holds back the progress news and the milestones, and lets only
the things that need you interrupt you.

- Turn it on or off in **Customize › Notifications**, in the **Focus mode** switch, or with `/focus on` and `/focus off` in the chat.
- It is also a checkbox in the tray menu, for the ARIA on this computer.
- It is off by default.

While Focus mode is on, a milestone is held back and is not pushed to your phone or spoken. Finished tasks wait for the
**"While you were away"** card, which shows when you come back, however long you were gone.

## The "while you were away" summary

When you have been away from ARIA for a while, a single card waits for you when you come back. It sums up what finished, what
failed, and what needs you, instead of many small pop-ups while you were gone.

- It is on by default. The default is **15 minutes**. You can change it to any number of minutes from 1 to 1440.
- Untick the switch to turn it off. Focus mode still holds back what it holds.

## Toasts: small pop-ups on Windows and Linux

A **toast** is a small message that appears at the corner of your screen. ARIA shows toasts only while you are away from it:

- the ARIA window is not in front,
- or the screen is locked,
- or the computer went to sleep,
- or there has been no input from you for **5 minutes**.

While ARIA is in front of you, the cards in the chat and the "needs you" counter show everything, and no toast appears.

## Phone notifications

ARIA can send a short notification to your phone when something needs you and you are away. It uses a free or paid push
service. You choose one in **Customize › Notifications › Phone push notifications**.

| Setting | What to choose |
| --- | --- |
| **Provider** | **Off** (the default), **ntfy**, or **Pushover** |
| **What to push while away** | **Only when something needs me (blocking)** (the default), or **Milestones and blocking items (respects Focus mode)** |

### With ntfy

ntfy is a simple service that sends notifications to the ntfy app on your phone. You can use the public server at `https://ntfy.sh`,
or your own.

1. Install the **ntfy** app on your phone, and subscribe to a **topic**. A topic is a name that acts as a channel. Choose a long,
   hard-to-guess name, such as `aria-` followed by random letters. Anyone who knows the name can read the notifications.
2. In ARIA, choose **ntfy**. Enter the **Server URL** (`https://ntfy.sh` by default) and the same **Topic name**. Click **Save ntfy
   settings**.
3. If your ntfy server needs a password, enter an **Access token** and click **Save token**. The token is stored in your keychain.
4. Click **Test phone notification**. Your phone should show a message within a few seconds.

### With Pushover

Pushover is a separate app for iPhone and Android, with its own account.

1. In Pushover, create an application to get an **Application API token**, and note your **User key**.
2. In ARIA, choose **Pushover**. Enter the application API token and the user key, and click **Save Pushover settings**. The two
   secrets are stored in your keychain.
3. Optional: enter a **Device name** to send only to one of your phone's devices. Leave it empty for all devices.
4. Click **Test phone notification**.

Notifications from ARIA reach your phone with a short plain text. Milestones are grouped for about 30 seconds, so a burst of
progress news arrives as one message.

### Open ARIA from a notification

Turn on **A tap on a notification opens its card in ARIA** to make a tap take you straight to the card. This needs a phone that
you added to ARIA, under **Customize › General › Devices** (see [chapter 12](12-phone-and-other-computers.md)). Your computer's
address then goes through the push service. Only a device you added can open it, and only on the same network as your computer.

## Telegram: a two-way chat

The **Telegram two-way relay** lets you talk to ARIA from a Telegram chat on your phone. You can answer a task's question, approve
a permission, or message a task. Only messages from your own Telegram account are accepted.

### Set it up

1. In Telegram, create a bot with **BotFather**, which gives you a **bot token**. Keep the token secret.
2. Find your numeric **Telegram user ID**. You can use a bot that shows it to you.
3. In ARIA, open **Customize › Notifications › Telegram two-way relay**. Turn on **Enable two-way Telegram relay**.
4. Enter your numeric ID in **Authorized numeric Chat / User ID**, and click **Save Telegram settings**.
5. Enter the bot token in **Bot token**, and click **Save token**. It is stored in your keychain.
6. Click **Test Telegram relay**. The status should change to **Polling**, with your bot's name.

### Use it

Send messages to your bot in a private chat:

- Chat with ARIA, as you would in the chat window.
- Answer a question by writing `Q-1` followed by your answer (the number is on the question card).
- Approve a permission by writing `approve P-1`.
- Send a message to a task with `@` and its short name.

The **Outbound notifications scope** decides what the bot sends you: **Milestones and blocking items** (the default), or
**Only blocking items (questions, approvals, failures)**.

## Voice

Voice works in two directions: ARIA can **speak** its announcements, and you can **dictate** to it. Both are optional and off
by default.

### Spoken announcements

In **Customize › General › Voice & push-to-talk**, choose **Spoken announcements**:

- **Off** (the default).
- **Only when something needs me**: questions, approvals, failures and reminders are spoken.
- **Milestones and blocking items**: also task completions, pull request and check updates. Milestones respect Focus mode.

Announcements are short, such as "Dark mode is done, 2 files changed". They stay quiet while the computer is locked.

Choose how they are spoken with **Speech output (TTS)**: **System voice** (the default, your computer's own voice) or **Cloud TTS
(OpenAI-compatible)**. For the system voice you can pick a voice in **Voice name**, and set the **Speed** from 0.5 to 2. Click
**Test voice** to hear it.

### Dictation (push-to-talk)

To speak a message instead of typing, hold the microphone button in the chat or the quick prompt bar, or hold **Ctrl+Shift+Space**
while you speak. Your words appear in the box when you finish. Check them, then send.

**Push-to-talk transcription (STT)** chooses who turns your voice into text:

- **Local whisper.cpp** (the default). It runs on your computer, and nothing is sent anywhere. Install whisper.cpp, then enter the
  **Executable path** of its program (`whisper-cli` or `main`) and the **GGML model path** of a model file, such as
  `ggml-base.en.bin`. Click **Save paths**.
- **Cloud speech-to-text (OpenAI-compatible)**. Your voice is sent to the service you name. Enter the **Endpoint base URL** (for
  OpenAI, `https://api.openai.com/v1`), the **STT model** (`whisper-1` by default), and your **API key**, which is stored in your
  keychain. Click **Save endpoint** and **Save key**.

Cloud TTS uses the same endpoint and key. Its voice model is `tts-1` by default.

Important: with a cloud service, what you say (or what ARIA says) leaves your computer. Use the local options for anything you
must keep private.

## Good habits

- **Turn on Focus mode when you need to concentrate**, and turn it off when you want the day's news.
- **Pick one way to reach your phone.** Phone push and Telegram both work, but you do not need both.
- **Test each channel once.** The test buttons show a problem before you need the channel.
- **Keep secrets in the keychain.** ARIA stores tokens and keys there, so they are not in a plain text file.
