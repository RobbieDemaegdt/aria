# 7. Integrations: servers, tools, plugins and skills

ARIA becomes more useful the more it can reach: your tracker, your Microsoft 365 mail and calendar, a documentation server,
a database your team uses. Each of these is connected through an **MCP server**. ARIA also supports **plugins**, **agents**
and **skills**, which add abilities and ways of working. This chapter explains each one, and how to decide what ARIA may do
with them.

## The words

- **MCP server**: a program or a web address that gives ARIA a set of **tools**. A tool is one action, such as "list my
  tasks" or "read a file". The Model Context Protocol (MCP) is the standard these servers follow.
- **Tool rule**: your decision for one tool: let it run by itself, ask you first, or never run it.
- **Plugin**: a bundle of MCP servers, agents and skills, which you install from a **marketplace** (a catalogue).
- **Agent**: a specialised helper with its own instructions, which a task can use.
- **Skill**: a set of instructions and examples that a task loads when it is relevant.

## Where everything is

**Customize › Integrations** holds the GitHub connection, the task tracker, the MCP servers and the tool rules.
**Customize › Plugins & skills** holds the marketplaces, the plugins, the agents and the skills.

![Customize, Integrations: the task tracker in use, and the MCP servers it talks to](../images/integrations.png)

*Integrations: the task tracker in use, and the MCP servers it talks to.*

## MCP servers

### Start from what you already have

If you already use GitHub Copilot's command line, you may have MCP servers set up there. ARIA can take them over:

1. Open **Customize › Integrations** and scroll to **Servers in your Copilot CLI setup**.
2. Click **Import from Copilot CLI**. ARIA reads the servers from the Copilot CLI's configuration and adds them to its own list.
3. Tick **Keep in sync** if you want ARIA to read the list again each time it starts, and when you click **Refresh**.

Click **Refresh** at any time to check what each server answers now.

### Add a server yourself

Click **Add server** and fill in the form:

| Field | What to write |
| --- | --- |
| **Server name** | A name you recognise, such as `Work IQ Mail` |
| **Transport** | **HTTP (Streamable)** or **SSE** for a web address, or **Stdio (local process)** for a program on your computer |
| **Server URL** | For HTTP or SSE: an `https://` address. A local address on your computer, `http://127.0.0.1`, is allowed too. |
| **Command** and **Arguments** | For Stdio: the program to start, such as `npx`, and its arguments, separated by spaces |
| **Bearer token** | Optional. For a server that wants a token. It is stored encrypted in your keychain. |
| **Environment variables** | Optional. For Stdio: what the program needs in its environment, such as `API_TOKEN`. Click **Add a variable** for each one. |
| **Other headers** | Optional. For HTTP or SSE: extra headers, such as `X-Api-Key`. Click **Add a header** for each one. |

A variable or a header whose name says it is a key is stored encrypted, like the token.

Click **Save server**. ARIA then connects and lists the server's tools.

### Check a server

Click **Test** on a server's card. ARIA connects to it directly and checks that its tools answer. The result appears on the card,
in green when it works, or with the reason when it does not.

### Sign in to a server

Some servers need you to sign in first, such as Microsoft 365. Their card has a **Sign in** button. ARIA opens the sign-in page in
your browser. Finish the sign-in there, and the card then says **Signed in.** On a server (see [chapter 13](13-linux-server.md)), the
sign-in page appears on the server, and you open it from your own computer.

If a server gives you a code to type, the card shows it while you wait. Click **Cancel** to stop the sign-in.

### Other buttons on a server's card

- **Enable** and **Disable** switch the server on or off without removing it.
- **Edit** changes the address or the command, and the values the server needs. ARIA never shows a saved token, variable or header. Leave
  its field empty to keep it, type a new value to change it, or click the cross next to a variable or header to remove it.
- **Remove** deletes the server from ARIA.
- **Use as task tracker** makes this server the one ARIA reads your tracker tasks from. See [chapter 5](05-tracker-and-time.md).

A server that came with [settings from another computer](15-data-updates-and-troubleshooting.md#moving-your-settings-to-another-computer)
can miss a key. Its card then says which one to enter with **Edit**.

If you renamed a server in the Copilot CLI, ARIA keeps your tool rules for its old name, and shows **Renamed in the CLI?**. Use
**Move its rules to…** to move them to the new name, or **Forget…** to drop them.

### Your own sign-in for a server (advanced)

Some organisations register an app for ARIA. If yours did, a card can show **ARIA's own sign-in…**. Enter the **Client ID** of that
app, and the directory (tenant) if your organisation gave you one. Then **Save and sign in**. Use this only when your IT team has
told you to. Most people never need it.

## Tool rules

Every tool a server offers has a **class**, which ARIA decides from the tool's name:

| Class | Means | Example |
| --- | --- | --- |
| **read** | It only reads | `list_tasks` |
| **write** | It changes something | `create_task`. A name that does not clearly say "read" counts as a write. |
| **destructive** | It deletes or overwrites | `delete_comment` |
| **unrestricted** | It can do anything | a generic request tool |

Each tool then has a rule for two places, **ARIA** (the chat) and **Tasks** (background tasks):

| Choice | In the chat (ARIA) | In a background task |
| --- | --- | --- |
| **Runs on its own** | Only for read tools | For read tools |
| **Ask (action card)** | Shows a card, and runs only after your click | - |
| **Asks you** | - | Asks before a read tool is used |
| **Asks you every time** | - | Asks you for each use of a change tool |
| **Never** | Refused | Refused |

A rule can only make a tool stricter than its class allows. A tool that changes things is never set to run on its own.
Some GitHub tools that merge pull requests, or write branches, files, commits or tags, are always refused for tasks.

**The defaults.** In the chat, ARIA runs the read tools of a server on its own, and a tool that changes things waits for an action
card. The tools of a server that is the same as another server you have (ARIA says so on its card) are set to **Never**. For tasks, only the read tools of
GitHub run on their own. Every other tool is set to **Never** until you allow it.

Use the search box **Filter by server or tool** to find a tool, and **Only your rules** to see the ones you changed. Each rule
has a **Reset** link to go back to the default, and a **Why?** link where the page explains a choice.

A tool you change applies to tasks that start from now on. A task that is running keeps the tools it started with, until it
starts again. The page says so when this matters.

## Microsoft 365: Work IQ

**Work IQ** is Microsoft's server for Microsoft 365. Once it is connected, ARIA can read your mail, calendar and Teams activity:

- for **My work**, to show mail that may need you (see [chapter 6](06-proactive.md)),
- for the **Time** view, to propose time entries from meetings and sent mail ([chapter 5](05-tracker-and-time.md)).

ARIA uses the reading tools of this server on its own. A tool that would change something, such as sending a message, asks you
first, under the tool rules described above. To connect it:

1. Open **Customize › Plugins & skills › Plugin marketplaces**, type `microsoft/work-iq` in the box, and click **Add marketplace**.
2. Open that marketplace's catalogue, find **Work IQ**, and click **Install**.
3. Open **Customize › Integrations**, find the Work IQ server under **MCP servers**, and click **Sign in**. Finish the sign-in in
   your browser with the Microsoft 365 account of your work.
4. Check the server with **Test**.

If your company does not allow the plugin, ask your IT team before you try to connect it.

## Plugins

### Marketplaces

A **marketplace** is a catalogue of plugins. In **Customize › Plugins & skills › Plugin marketplaces**:

- **Add marketplace** adds one. Type its name, such as `microsoft/work-iq`, or `owner/repo` for a repository on GitHub, and click
  **Add marketplace**.
- Open a marketplace to see its catalogue. **Install** adds a plugin, and **Installed** shows the ones you already have.
- The refresh control reads all the catalogues again.
- Removing a marketplace also removes the plugins that came from it. ARIA asks you first, and lists them.

### Installed plugins

Under **Installed agent plugins**, type a plugin's name in the form `plugin@marketplace`, or a repository, or a folder path, and
click **Install plugin**. For each installed plugin you can:

- **Disable** or **Enable** it,
- **Update** it,
- and uninstall it.

**Local plugin directories** lets you point ARIA at a folder on your computer that holds plugins. Add it with its absolute path,
and remove it with the trash icon.

## Agents

Agents come from your plugins, and from folders you name under **Additional agent directories**. In **Customize › Plugins & skills
› Installed agents**:

- A filter box finds an agent by its name.
- Some agents are **sub-agent only**: a task uses them to help itself, and you cannot start a task with them.
- An agent can have **preloaded skills**, which it always knows.

To start a task with an agent, open **More options** on the New session page and choose it under **Agent**. In the chat,
`/agents @task <agent>` changes the agent of a task, and `/agents` lists the agents you have.

## Skills

A skill is a folder with a file called `SKILL.md`. ARIA finds skills in four places: ARIA's own, your personal skills folder
(`~/.copilot/skills`), the project's own skills, and the skills of your plugins. You can add more folders under **Additional skill
directories**.

In **Customize › Plugins & skills › Installed skills** you see every skill, filter them and switch each one on or off. An enabled
skill can be loaded by ARIA and by background tasks when they need it. `/skills` in the chat lists them.

## Good practice

- **Install only what you trust.** A plugin and a skill both give a task instructions and abilities. Read what it does before you install it.
- **Start with read tools.** Set write tools to **Asks you every time** or **Ask (action card)** until you know what they do.
- **Test after every change.** A server that answers **Test** correctly today may fail after a token expires. Click **Refresh**
  now and then.
- **Use the doctor.** `/doctor` in the chat checks the MCP integrations and says which server is not answering.
