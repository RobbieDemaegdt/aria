# 10. Models, profiles and budget

Everything ARIA does with a model costs **AI credits**. This chapter explains what a model is, how to choose one for the chat
and for your background tasks, how profiles work, and how to keep your spending under control.

All of these settings are in **Customize › Models & budget**.

## What a model is, and why it matters

A **model** is the AI that reads your words and writes the answer, or the code. Models differ in three ways:

- **Power.** A powerful model handles hard, long work well. A lightweight model is fast and cheap, and good for simple things.
- **Price.** Each model has a price, shown in words (**Low cost**, **Medium cost**, **High cost**, **Very high cost**) and in
  numbers: AI credits per million input tokens and per million output tokens. A token is a small piece of text, roughly
  three quarters of a word.
- **Reasoning effort.** Some models can think for longer before they answer. That is the **reasoning effort**: **None**, **Low**,
  **Medium**, **High** or **Extra high**. More effort gives better results on hard problems, and costs more. Only models
  that support it offer the choice.

The model list is grouped as **Lightweight**, **Versatile**, **Powerful** and **Other**. The models you can use depend on your
GitHub Copilot subscription. A model that is greyed out says **(not available)**.

## The chat: ARIA's own model

**ARIA (the chat)** is the model that understands you and answers in the chat. Heavy work happens in background tasks, so the
chat model can be fast and inexpensive.

1. Choose a **Model**.
2. Choose a **Reasoning effort**, if the model offers one.
3. Click **Save**. The change applies from your next message.

A good start is a fast model with low effort. Raise the effort only when ARIA gives shallow answers to hard questions.

## Background tasks: profiles

A **profile** is a named recipe for a background task. It says which model to use, how hard it thinks, which mode it works in,
how many credits it may spend before it pauses, and any extra instructions it always gets. Every task runs with one profile.

ARIA creates four profiles when you first start it:

| Profile | For | Model and effort | Budget |
| --- | --- | --- | --- |
| **Default** | Everyday tasks | A versatile model, medium effort | Yes, a starting limit |
| **Quick** | Small fixes, documentation and renames | A lightweight model, low effort | Yes |
| **Deep** | Features and refactors that need more thought. It costs more. | A powerful model, high effort | Yes |
| **CI fix** | The fixes that **Fix it** proposes for a failing check | A versatile model, medium effort | Yes |

A starting limit is set so that a task pauses before it spends much. You can raise it, or remove it.

### Edit a profile

Under **Background tasks (worker profiles)**, click the pencil next to a profile, or **Add profile** for a new one. Each profile has:

| Field | What it does |
| --- | --- |
| **Name** | Up to 40 characters. This is what you see on the New session page. |
| **Use it for** | A short note about when to use it. It is shown under the profile's name. |
| **Model** and **Reasoning effort** | As described above. |
| **Mode** | **Autopilot: works until it's done** (the default), **Interactive: stops after each reply**, or **Plan first: you approve its plan before it starts**. See [chapter 3](03-background-tasks.md). |
| **Pause a task at (AI credits)** | When the task has spent this many credits, it pauses and asks you. Leave it empty for no limit. |
| **Default agent** | An agent that the profile uses unless a task chooses another. Optional. |
| **Extra instructions for the worker** | Up to 4,000 characters, added to every task of this profile. For example: "Always write tests first." |

Click the star to make a profile the **default**. The default is used when a task does not name another profile. You cannot delete
the last profile.

### Who picks the profile

The section **Who picks the profile for a task ARIA starts?** decides what happens when ARIA starts a task for you:

- **Me** (the default): ARIA uses the default profile, unless your message asks for another one, with `!deep` or in words such
  as "use Deep for this". A word that only sounds like a profile ("deep copy", "make it fast") doesn't switch it.
- **ARIA, within my profiles**: ARIA picks one of your profiles and tells you which one, and why. It never uses a model outside
  your profiles.
- **Ask me**: ARIA proposes the task and a profile on a card. The task starts only when you press **Start** there.

Whichever you choose, you can pick the profile for one message by typing **!**, and ARIA can't change it. See
[Say which profile you want](03-background-tasks.md#say-which-profile-you-want).

### Fix it uses

**Fix it uses** chooses the profile for new fixes of failing checks (see [chapter 4](04-github.md)). A fix that continues an
earlier task keeps that task's profile.

## Daily budget and warnings

A **daily budget** caps the AI credits all your background tasks may use in one day. It is optional and off by default.

- **Daily AI-credit budget**: a number from 0.1 to 100,000. Leave it empty for no daily limit.
- **Warning threshold (%)**: when this share of the budget is used, ARIA warns you. From 50 to 99. The default is 80.

The line **Today** above the settings shows the credits used, the budget, and the percentage. It also says **Near daily budget**
when you pass the warning, and **Daily budget reached** when you hit the limit.

Be clear about what the daily budget does. It is a limit you watch. ARIA warns you as you approach it, and when it is reached
it stops its own proactive work for the day. It does **not** pause the background tasks you start. To stop one task before it
spends too much, use the profile's **Pause a task at** limit, described above. When a task pauses, you choose whether to add
credits or stop it.

The chat command `/budget` shows both budgets. `/budget daily 50` sets a daily cap of 50 credits, and `/budget daily off` removes it.
To add 20 credits to a paused task, write `/budget +20 @<task>`, using the task's name.

Proactive work has its own limit, set in **Customize › Proactive**. It is 10 credits a day by default ([chapter 6](06-proactive.md)).

## The utility model

The **utility model** is a small, cheap model for short jobs. It is **off** by default. Turn it on, and choose a **Model** and a
**Reasoning effort**, to use it for:

- the prose summary on the **Morning brief** card ([chapter 8](08-memory-automations-search-prompts.md)),
- the **AI rules** for email and GitHub notifications, and the AI sorting of Outlook mail when that option is on
  ([chapter 6](06-proactive.md)).

When it is off, the morning brief still appears, as a plain list that costs nothing.

## Timekeeper: the model for timesheets

The model that prepares your timesheet has its own settings, under **Timekeeper (daily timesheet)**. They are explained in
[chapter 5](05-tracker-and-time.md).

## ARIA's own runtime (ARIA Preview only)

**Preview only.** In ARIA Preview, a section called **ARIA's own runtime (preview)** lets some kinds of work run on ARIA's own
connection to model providers, instead of on GitHub Copilot's. You may want this to use an Anthropic or OpenAI account directly, or
local models through **Ollama** on your computer.

- **Everything**: one switch for all kinds of work, **GitHub Copilot** or **ARIA's own runtime**. Each kind below can also be set on
  its own. A change applies to the next task or message that starts. Running work stays where it started.
- The kinds are: **Utility summaries**, **Draft a config** (a task tracker configuration), **Timesheet drafts**, and **ARIA's
  conversation**.
- **Anthropic API key** and **OpenAI API key**: paste a key and click **Save key**. ARIA stores it in your keychain and does not show
  it again. **Remove key** deletes it. OpenAI's models appear only when a key is set.
- **Offer local models from Ollama**: turn this on to use models that run on your computer. Click **Look again** after you pull a
  model with `ollama pull`. Local models cost no credits.
- **AI credits per US dollar**: Anthropic and OpenAI bill in dollars. ARIA converts what it spends into AI credits with this rate. Leave
  it empty to use GitHub Copilot's prices.

Its calls go to your own accounts with those providers, and they count in AI credits in ARIA, as everything else does.

## Understanding AI credits

AI credits are the single unit ARIA uses for spending. Every model call is priced in credits, from the number of tokens read and
written and the model's price. You see the credits used:

- for each task: the `/tasks` command lists them,
- for the day, on the Models & budget page,
- for proactive work, on the Proactive page.

The exact number of credits each model uses is shown on the model's line, as **AI credits per 1M input / output tokens**. Compare
two models by their output price, because writing costs more than reading.

## Spending wisely

- **Use the Quick profile** for renames, documentation and tiny fixes: add `!quick` to your message.
- **Give long tasks a budget.** A **Pause a task at** limit stops a task that goes wrong before it spends too much.
- **Set a daily budget** if you share an account, or if you are testing new profiles.
- **Start with Interactive mode** for a new kind of work. A task that stops after each reply spends less when it is heading the wrong way.
- **Keep proactive work small.** Ten credits a day is enough for sorting and planning. Raise it only when you need more.
