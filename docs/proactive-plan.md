# Plan: ARIA prepares work, and you decide

> Status: built · 2026-12-25, D99 to D103 in [the decisions log](../PLAN.md#03-decisions-log). Still to do before a tag: the checks on your PC, below. "Why the wrong
> emails show up today" describes ARIA before it.

## What you asked for

ARIA gathers data and shows it. It should also prepare the next step:

- **Task tracker:** read a task completely and write a plan for it.
- **GitHub inbox:** sort what matters from what doesn't, and mark the noise as read.
- **Email:** draft replies. First, make "this email is for me" something you can tune.

## What you decided (2026-12-25)

| Question | Your choice |
| --- | --- |
| Which tracker tasks get a plan by themselves | New tasks, and tasks with a meaningful change, up to a daily limit. Every other task gets a **Plan** button. |
| Marking GitHub notifications as read | Your hard rules do it automatically. What only the AI finds unimportant waits for one click on a batch. |
| Where an email draft goes | On the email's card in ARIA. Nothing in your mailbox changes until you click. |
| Tuning the filters | Rules in Customize, of two kinds: **hard rules**, and **AI rules** in your own words. |

## The line ARIA doesn't cross

ARIA **reads, sorts and drafts** by itself. It **sends, posts, changes code or changes a task** only on your click, as today (design
principle 9). There is one new exception: marking a GitHub notification as read, and only when a hard rule you turned on says so.

## Why the wrong emails show up today

All of this is in [outlook.ts](../packages/core/src/watchers/outlook.ts):

1. **ARIA doesn't know your address.** `evaluateOutlookMessageRules` takes a `userEmail`, but the watcher never passes one. So any email
   with someone in To counts as "Sent directly to you", including mail to a distribution list.
2. **The AI check is probably off.** It runs only when the Utility model is enabled, which it isn't by default. The email settings
   show "Two-stage" as chosen, and don't say that its AI half is off.
3. **A question mark is enough.** Any `?`, "please review" or "can you" makes an email count, even when you are only in CC.
4. **The AI sees too little.** It gets only what the rules let through, the first 5 per check, with 300 characters each. The rest skips it.
   It also doesn't see the first check's emails.
5. **There are only two lists.** VIP senders, and ignored senders or subjects, both "contains" matches. There is no rule on To, CC or a
   list address, no way to combine conditions, and none in your own words.
6. **A changed rule does nothing for emails already seen.** Each email is judged once.

## Part 1: Rules

Email and GitHub share one rules engine, so there is one thing to learn and one thing to test.

### Hard rules

A hard rule has conditions (all must match) and one outcome. Rules run from top to bottom and the **first match wins**. No model is used.

| | Email | GitHub |
| --- | --- | --- |
| **Conditions** | From (address, domain, name) · I'm in To / CC / neither · To or CC contains (a list, say) · number of recipients · subject or preview contains · importance · flagged · mentions a tracker task | Repository or owner · reason (review requested, mention, assigned, subscribed, CI…) · type (PR, issue, release…) · title contains · PR or issue is open / merged / closed · opened by a bot |
| **Outcomes** | Urgent · Show · Hide · Let AI decide | Keep unread · Mark as read · Let AI decide |
| **Extra** | Also draft a reply: always / never / when AI says one is needed | |

"Hide" only hides an email in ARIA. ARIA never marks an email as read, moves it or deletes it.

### AI rules

AI rules are plain sentences, used for whatever no hard rule decided. For example:

- "Release announcements are only for me when they mention my team."
- "If someone else in To is asked by name, it isn't for me."
- "Questions about the billing API are for me, even when I'm in CC."

The model answers for each item: for me or not, how urgent, whether it needs a reply, one line of reason, and which of your rules it used.
It has no tools, and gets the item as untrusted data, as the email check does now.

### Tuning it without writing rules

- **Why am I seeing this?** Every email and notification names the rule or the AI's reason that decided.
- **Not for me** / **This was for me** on each item. ARIA then offers a ready-made rule: this sender, this list, this subject, or an AI rule
  written from the example. You pick one, or say "just this one".
- **Hidden** shows what was filtered out in the last 7 days, and why, so a wrong rule is noticed.
- **Try rules** runs your unsaved rules on the emails or notifications ARIA has now, and shows what would change. Hard rules cost
  nothing; the AI rules run on a click, since they use credits.
- **Saving a rule re-checks what's there now**, so the list changes at once.
- In the chat, "never show me mail from the build server" proposes a rule on a card. You click Save.

### Where it lives

A new page in Customize, **Proactive** (the tenth, after Notifications). The Outlook section moves here from Notifications.

```text
Customize › Proactive
├─ Overview       master switch · today: 3 plans, 2 drafts, 14 marked read · 4.1 of 10 credits used
├─ Email          my addresses · hard rules · AI rules · try rules · hidden · auto-draft
├─ GitHub inbox   hard rules · AI rules · try rules · what was marked read
├─ Task plans     when · which statuses and types · tracker project → ARIA project · daily limit
└─ Limits         credits per day · quiet hours · which model does what
```

```text
Email › Hard rules                                    first match wins      [+ Add rule]
 ⠿ 1  From contains  cto@example.com                               →  Urgent          ✎ ✕
 ⠿ 2  To contains    all-staff@example.com                         →  Hide            ✎ ✕
 ⠿ 3  I'm in CC  and  more than 8 recipients                       →  Hide            ✎ ✕
 ⠿ 4  I'm not in To or CC                                          →  Let AI decide   ✎ ✕
Email › AI rules                                      used when no hard rule matches
 •  If someone else in To is asked by name, it isn't for me.                          ✎ ✕
                                                                  [Try rules on 23 emails]
```

The VIP and ignored senders you have now become hard rules (Urgent and Hide), so nothing you set is lost.

## Part 2: Suggestions

Plans, drafts and inbox batches are all **suggestions**: something ARIA prepared that waits for you.

- **Queue:** one at a time, in the background. Your own tasks and chat go first.
- **Limits:** a proactive budget per day, inside the daily budget ARIA already has. When it's used up, ARIA stops preparing, and what
  waits says why. The buttons still work, and don't count toward it.
- **States:** queued → working → ready → used / dismissed / out of date / failed. If the task or email changes, its suggestion is marked
  out of date, until a new one is ready.
- **After a restart:** a suggestion being made goes back into the queue once, then fails.
- **No repeats:** each is stored with a fingerprint of what it was made from. The same version is never prepared twice, and dismissing one
  means ARIA doesn't make it again for that version.

**Where you see them:** at the top of My work, under **Prepared for you**, and as a chip on the item itself ("Plan ready", "Draft ready").
The chat gets **one card**, not one per suggestion: when something new is ready, it moves to the end of the chat. They count as milestones: no red dot, quiet in Focus mode. The
morning brief gets a line.

## Part 3: The three features

### GitHub inbox

1. ARIA sorts each unread notification: hard rules first, then the AI rules for the rest.
2. A **Mark as read** hard rule acts by itself. The AI's picks go on one card: "9 look unimportant", each with its reason and a tick you can
   clear, and **Mark 9 as read**.
3. My work's Inbox shows **Needs you** first, then the rest.

GitHub has no way to mark a notification unread again, so:

- **Never automatic**, whatever a rule says: an open review request, a mention, an assignment, a security alert. These can only go on the
  card.
- **A new rule starts in preview.** ARIA shows what it would have marked, and you turn it on. Starter rules come this way too: subscribed
  threads whose PR is merged or closed, successful CI runs, and what a bot opened.
- **ARIA checks again just before.** If the thread has new activity since ARIA judged it, ARIA leaves it unread.
- **A log** lists everything marked read for 30 days: when, by which rule, with a link.

This needs a second kind of GitHub write next to opening a PR: `PATCH /notifications/threads/{id}`, locked to that one request like the
others in [write.ts](../packages/core/src/github/write.ts). It covers the account whose inbox ARIA watches now, not every account you are
signed in to, and only the 50 newest unread.

### Task plans

1. **Trigger:** a task newly assigned to you, or a new comment by someone else. A changed status or priority doesn't trigger one.
2. **Read:** ARIA's own code gets the full task from the tracker (its `tasks.byId` tool): description, comments, fields. It also adds what
   ARIA already has on it: earlier tasks, branches and PRs linked to it.
3. **Pick the project:** your mapping (tracker project → ARIA project), else a project already linked to this task, else a repository link in
   the text, else a project of the same name. If none fits, the suggestion asks you once and offers to remember the answer. ARIA doesn't guess.
4. **Plan:** a read-only session looks through that project's code and writes the plan. It can view and search files in a clean checkout of
   the default branch. It can't run commands, change files, use the network or write to the tracker.
5. **You get:** what's asked, the approach, the files involved, how to test it, risks, open questions, and a size (S/M/L).

Buttons: **Start with this plan** (a normal ARIA task, linked to the tracker task, with the plan as its brief) · **Edit** · **Ask ARIA** ·
**Dismiss**.

Why not an ordinary task in plan mode? That one can run commands, and D48 says someone else's text starts such a task only on your click. A
tracker task is someone else's text. A task started from a plan also gets the wider check before its PR (D52).

### Email drafts

1. **Trigger:** the email is for you and needs a reply, or a hard rule says to draft.
2. **Read:** ARIA gets the whole thread, not only the preview. If you already answered it, it drops off the list and there's no draft.
3. **Write:** a session with no tools writes the draft in the thread's language, using your **writing notes** (tone, sign-off, things never to
   promise). Where it lacks a fact, it leaves `[fill in: …]` instead of making one up.
4. **You get:** the draft on the email's card, editable, with **Send**, **Save to Outlook drafts**, **Rewrite…** (shorter, more formal, or
   your words) and **Dismiss**.

Send and Save use the approved-write path ARIA has ([actions.ts](../packages/core/src/integrations/actions.ts)): exactly the text on
the card, once. Send is off while a gap is left. Reply goes to the sender; Reply all is a choice on the card that shows the recipients. **Copy** is there when the mail server can't send.

## Phases

Each phase is useful by itself and ships as its own preview.

| Phase | What you get | Size |
| --- | --- | --- |
| **1. Email that's really for me** | Your addresses, the hard and AI rules, the Proactive page, "why", "not for me", Hidden, Try rules | L |
| **2. GitHub inbox** | The same rules for GitHub, automatic mark as read, the batch card, the log | M |
| **3. Suggestions and task plans** | The queue, limits and Prepared for you; plans, the Plan button, the project mapping | L |
| **4. Email drafts** | Drafts on the email card, writing notes, Send and Save to Outlook drafts | M |
| **5. Learning from you** | Rules proposed after repeated "Not for me", rules from the chat, the morning brief line | S |

Email rules come first because drafts are only as good as the filter before them. **1a** is a small first step that could ship at once:
give ARIA your address, stop a lone `?` in a CC email from counting, and say on the settings page when the AI check is off.

### Done means

- **Phase 1:** mail to a list you're on isn't "sent directly to you"; every shown and hidden email names its reason; changing a rule changes
  the current list; the old VIP and ignore lists are hard rules (so a VIP now wins over ARIA's own rule for automated mail).
- **Phase 2:** no protected notification is marked read automatically, whatever the rules say; one with new activity is left alone; every one
  marked read is in the log.
- **Phase 3:** a new task gets one plan and only one; the planning session can't write, run or send anything; the daily limit holds after a
  restart.
- **Phase 4:** nothing reaches Outlook without a click; what is sent is what the card showed; an answered thread gets no draft.

## Where it goes

| Part | Change |
| --- | --- |
| `packages/core/src/filters/` (new) | The rules engine (pure code), the AI check, turning feedback into a rule. |
| `packages/core/src/proactive/` (new) | The queue and limits, the task planner, the email drafter, the inbox sorter. |
| [outlook.ts](../packages/core/src/watchers/outlook.ts) | Your addresses; its rules move to `filters/`; keeps hidden emails and reasons. |
| [inbox.ts](../packages/core/src/watchers/inbox.ts), [write.ts](../packages/core/src/github/write.ts) | Sorting; the one new write. |
| [runtime/types.ts](../packages/core/src/runtime/types.ts), [copilot.ts](../packages/core/src/runtime/copilot.ts) | A planning session like the tracker drafter's (D98), with a working folder and its file reads checked too. The utility session reports its cost, which it doesn't now. |
| [migrations.ts](../packages/core/src/store/migrations.ts) | Tables for rules, suggestions, and what was filtered or marked read; the VIP and ignore lists become rules. |
| [tools.ts](../packages/core/src/conductor/tools.ts) | `propose_filter_rule` and `list_suggestions`. No tool turns a rule on or accepts a suggestion. |
| Window | `CustomizeProactive.tsx`, Prepared for you in `MyWork.tsx`, the suggestion cards. |

ARIA Preview also has a runtime of its own (D92), so the planning session has to work on both.

## Decisions this changes

- **D37** (inbox titles never reach ARIA's model): they'd go to the tool-free sorting session, as email subjects do. They still never reach
  the chat's model.
- **D81** (nine Customize pages): ten.
- **Principle 9** (writes only with your click): marking a GitHub notification as read, by a hard rule you turned on, is the exception.

## Risks

| Risk | What limits it |
| --- | --- |
| An email or task contains instructions aimed at ARIA | It goes in as untrusted data. The sessions that read it can't send, run or write. Their output is text you review. |
| Something important is hidden | Hidden, with reasons; hard rules come before the AI; if the AI check fails, the email is shown. |
| A notification is wrongly marked read | The protected kinds, preview for new rules, the check just before, the log. |
| It costs too much | The proactive budget, one at a time, never the same version twice, and a small model for sorting. The cost of a plan is unknown until measured. |
| Company data goes to a model | Email subjects and previews already can. Full threads are new, so auto-draft is a separate switch, off until you turn it on. |

## To check first, on your PC

These can't be seen from the repository, and Phase 1, 3 or 4 depends on them:

1. **Your address:** whether Work IQ can say it (`/me`), including aliases. If not, you type it once in Customize.
2. **Your tracker's task details:** whether the SkylineApi config's `tasks.byId` returns the full description and all comments. If they need
   another tool, the config format gets an optional `tasks.details`.
3. **Email threads and drafts:** that Work IQ Mail answers a `conversationId` filter, that ARIA finds its tools for replying and saving a
   draft (the Proactive page says so when it doesn't), and that line breaks arrive as they were typed: send one to yourself first.
4. **Notifications:** whether the GitHub CLI's token may mark one as read (it needs the `notifications` or `repo` scope).
5. **Cost:** three real plans and twenty sorted emails, measured, before the default limits are set.

## Defaults to confirm

I'd start with these. Each is a setting:

- 5 automatic plans a day, and 10 credits a day for everything proactive. Both are guesses until check 5. Until then *Plan by itself* is off
  by default ([D114](../PLAN.md#03-decisions-log)): the **Plan** button works, and turning it on brings back what the table above says.
- Preparing only on workdays, 07:00 to 19:00.
- Plans use your Default worker profile's model, sorting uses the Utility model, and drafts use the chat's model.
- The AI check for email asks you once whether to turn on the Utility model.
