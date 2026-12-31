# 6. Proactive: sorting, planning and drafting

ARIA can do some work on its own, so that the important things reach you first. It can sort your GitHub notifications and your
Outlook email, write a plan for a task in your tracker, and draft a reply to an email. This is called **proactive** work, and
its settings are in **Customize › Proactive**.

ARIA follows one strict rule here: it **reads, sorts and drafts**. It never sends an email, changes a tracker task, marks a
notification as read without a rule that says so, or changes code without your click. The page says so at the top, in these
words: "Sending, changing a task or changing code always waits for your click."

## The overview: a master switch and limits

The first section of **Customize › Proactive** has three controls:

- **Let ARIA prepare things by itself.** On by default. Turn it off, and ARIA prepares nothing by itself. Your own buttons still work.
- **Credits a day, at most.** The most AI credits proactive work may spend in one day. The default is 10. The section shows
  what ARIA did today: plans, drafts, notifications marked as read, and the credits used.
- **Only between** (with **from** and **to** times, and **on workdays only**). ARIA works only in these hours. The default is
  07:00 to 19:00 on workdays. Untick **Only between** to let it work at any time.

Rules that cost nothing, such as the hard rules below, still run at any time. The limits apply to the work that uses a model.

## Task plans

A **plan** is a short written document that says how a tracker task will be done: which code changes, and in what order. A
plan does not change anything. You start from it, when you want.

- **Plan by itself**: choose **Never: only when I press Plan** (the default), or **Tasks new to me, and ones with a new comment**.
  In the second case ARIA plans a task when you first see it, or when someone adds a comment, up to the daily limit.
- **Plans a day, by itself**: how many plans ARIA may write each day by itself. The default is 5.
- **Planned with the model of**: which worker profile writes the plan (see [chapter 10](10-models-and-budget.md)). The default is
  the default profile.
- **Only with these statuses** and **Only of these types**: comma-separated lists. If you fill them in, ARIA plans only tasks with
  one of these statuses, or of one of these types. Leave them empty to allow any.
- **Which of your projects a project in the tracker is about.** The tracker has its own project names. This list connects each
  one to a repository of yours, so the plan starts in the right code. Choose **no code** for a tracker project that has no
  repository. Click the cross next to an entry to forget it, so ARIA asks again.

To plan a task by hand, find it among your tracker tasks in **My work**, and press **Plan** on it.

Task plans need a task tracker. See [chapter 5](05-tracker-and-time.md).

## Outlook email

ARIA can watch your unread Outlook email, and tell you which messages are for you. It reads your mail through the **Work IQ**
server for Microsoft 365, or through the `workiq` server (see [chapter 7](07-integrations.md)). The watch is on by default.

- **Watch my unread Outlook emails and tell me which are for me.** Turn it off to stop reading mail.
- **Who decides.** **Hard rules first, then the AI** (the default) applies your rules first, and asks the AI only for what they
  do not decide. **Hard rules only (no AI credits)** uses your rules and nothing else.
- **Check every (minutes).** How often ARIA looks at your mail. The default is 5 minutes. You can choose 1 to 60.
- **Open emails in** (Windows only). Where **Open in Outlook** opens an email: **The browser** (the default), or **A window of
  its own (Microsoft Edge)**, without tabs or an address bar. Edge has to be signed in to your Microsoft 365 account. If ARIA
  cannot start Edge, the browser opens. The new Outlook app cannot open one email for another program, so ARIA cannot use it.

ARIA never marks an email as read, never moves it and never deletes it. It shows its decisions on cards in the chat, and you
keep the final word.

### My addresses

ARIA needs to know which email addresses are yours. Otherwise it cannot tell an email sent to you from one sent to a mailing
list you belong to. It finds the addresses of your Microsoft 365 account by itself and lists them as **found**.

- Add your other addresses and your aliases in the box **Add an address of yours**. Remove one with its cross.
- If none is known yet, ARIA suggests one with **Is it <address>?**. Click it to confirm.

## Email rules: hard rules first

Hard rules decide what happens to an email. They cost nothing, and they run in the order you see them: **from top to bottom,
the first rule that matches wins**. Use the arrows to move a rule up or down.

Each rule has one or more **conditions**, which all have to match. You can choose from these:

| Condition | Matches when |
| --- | --- |
| **From contains** | The sender's address or name contains your text. |
| **I'm in** | You are in the **To** line, in **CC**, or neither (the email went to a list). |
| **To or CC contains** | A recipient contains your text. |
| **More recipients than** | The email has more recipients than the number you give. |
| **Subject contains** | The subject contains your text. |
| **Subject or preview contains** | The subject or the start of the message contains your text. |
| **From or subject contains** | The sender or the subject contains your text. |
| **Importance is** | The email is marked high, normal or low. |
| **Flagged by me** | Yes or no: you flagged it. |
| **Mentions a tracker task** | Yes or no: it names a task of your tracker. |

Each rule then does one of these:

| Outcome | What it does |
| --- | --- |
| **Urgent** | Shows it in ARIA as urgent. |
| **Show** | Shows it in ARIA as one that needs an action from you, but not as urgent. |
| **Hide** | Hides it in ARIA. The email itself stays exactly as it was. |
| **Let AI decide** | Passes it to the AI rules below, and then to the AI's own judgement. |

For a rule that does not hide an email, you also choose whether a reply is drafted: **draft a reply when the AI says it needs
one** (the default), **always draft a reply**, or **never draft a reply**.

To add a rule, click **Add rule**. Choose the conditions, the outcome, and click **Done**. Use the switch to turn a rule on or off
without deleting it.

### Try rules before you save them

Changed rules are not used until you save them. Before that, click **Try on the emails here**. ARIA shows which emails would
change, and what would happen to each one, so you can catch a mistake before it hides mail you need. If some emails can only be
decided by the AI, ARIA says so, and **Ask the AI too (uses credits)** lets it decide those.

### Hidden emails

**Hidden in the last 7 days** lists the emails that rules hid, and why. If one of them was for you, click **This was for me**.
ARIA then offers a rule that would keep the next ones like it. You choose the offer, or **Just this one**.

## Email AI rules

Some decisions are easier to describe in words. In **Email: AI rules** you write sentences in your own language, one per line.
Examples:

- "If someone else in To is asked by name, it isn't for me."
- "Newsletters from the company's own HR team are for everyone."

The AI reads each email with these sentences and no other tools. It can only sort: it cannot read anything else, change
anything or send anything. AI rules spend AI credits. If the **Utility model** is off, ARIA says so, and the button **Turn on the
Utility model** turns it on. The utility model is explained in [chapter 10](10-models-and-budget.md).

## Draft replies

**Draft a reply by itself when an email needs one** is off by default. When you turn it on, ARIA writes a draft reply for emails that
the AI rules or one of your rules say need a reply. Then the whole email thread is read, not only its preview, and the draft waits
on the email's card. ARIA never sends it. Open the card, read the draft, edit it and send it yourself.

To make the drafts sound like you, write **How I write** in the box below the switch. For example: "Short and friendly. Sign
with my first name. Never promise a date." The next drafts follow it. A draft can also be asked for by hand with **Ask ARIA** on
an email's card.

## GitHub: the inbox

Your GitHub notifications come from the switch **Watch my GitHub notifications** in **Customize › Integrations** (see
[chapter 4](04-github.md)). The Proactive page decides what to do with them:

- **Sort my GitHub inbox** is on by default. ARIA gathers the notifications that look unimportant on one card in the chat, and
  you mark them as read with a single click (**Mark N as read**). GitHub cannot mark a notification as unread again, so the card
  says so.
- **Notification rules (GitHub)** work like the email rules, with conditions such as the repository, why you got the
  notification (you are subscribed, your review was requested, you were mentioned, a workflow finished), what it is about
  (a pull request, an issue, a workflow run, a release), its title, whether the pull request is merged, closed or open,
  and whether a bot opened it. The outcomes are **Mark as read**, **Keep unread**, and **Let AI decide**.
- **Notification AI rules (GitHub)** work like the email AI rules.

### Preview first, then turn it on

GitHub cannot undo a read mark. So a new rule that marks notifications as read starts in **preview**. In preview, ARIA only
shows what the rule would mark, on a card for your click. When you are sure, click **Turn on** on that rule, and ARIA then marks
what it matches by itself. If you change the rule later, it returns to preview until you turn it on again.

ARIA never marks as read, by a rule alone, an open review request, a mention, an assignment or a security alert. Those always wait
for your click.

ARIA starts with three example rules, in preview: notifications about pull requests that are merged or closed, notifications
about checks that succeeded, and notifications from bots. You can keep, change or delete them.

### Marked as read, and why

**GitHub: marked as read in the last 30 days** lists what was marked, when, and by which rule. If something important was marked,
click **This was important**. ARIA then offers a rule that keeps the next ones like it.

## Good habits

- **Start in preview.** Read what each new rule would do before you turn it on.
- **Keep the rules short.** One rule for one kind of email is easier to trust than one big rule.
- **Check the hidden list once a week.** It is the quickest way to find a rule that hides too much.
- **Set the credit limit deliberately.** Ten credits a day is enough for most people. The Models page explains what a credit is.
