/**
 * Sorts your GitHub inbox (docs/proactive-plan.md, Part 3; D100) after each look at it: marks as read what a hard rule you
 * turned on says, and keeps one card with what else looks unimportant, for your click. Just before a notification is
 * marked, GitHub is asked about it again: one with something new since it was judged stays unread. With several accounts
 * signed in (D104), a notification is read and marked as the account whose it is: another one gets a 404 for it.
 */
import { randomUUID } from "node:crypto";
import type { AiFilterRule, CardItem, FilterAiStatus, FilterRule, InboxBatchItem, InboxItem, ProactiveGitHubSettings, TryFilterResult, UtilitySettings } from "@aria/protocol";
import { aiRulesKey, aiRulesPrompt, untrustedJson } from "../filters/ai.ts";
import { decideInbox, hasFacts, INBOX_SORT_PROMPT, needsYou, parseInboxVerdicts, rulesNeedFacts, type InboxDecision, type InboxFacts, type InboxVerdict } from "../filters/github.ts";
import { GitHubFailure, type Params, type Route } from "../github/client.ts";
import { fullName, time } from "../github/text.ts";
import type { UtilitySummaryRequest, UtilitySummaryResult } from "../runtime/types.ts";
import type { Store } from "../store/store.ts";
import type { InboxEntry } from "../watchers/watchers.ts";

export type InboxBatchCard = Extract<CardItem, { cardType: "inbox_batch" }>;

const KEY = "proactive.inbox";
/** PRs and issues asked about per look, so a full inbox isn't fifty requests at once. */
const MAX_FACTS = 20;
const AI_BATCH = 20;
const MAX_AI_TRIES = 3;

interface KnownThread {
  /** What it was judged on: newer activity and it's judged anew. */
  updatedAt: number;
  facts?: InboxFacts;
  /** GitHub doesn't show this account the PR or issue: it isn't asked again until something new happens. */
  noFacts?: boolean;
  verdict?: InboxVerdict;
  verdictKey?: string;
  aiTries?: number;
  /** You left it off the card, or dismissed the card. */
  kept?: boolean;
}

/** What it needs of GitHub, as the inbox's account. */
export interface InboxGitHub {
  /** What GitHub answered. */
  get(route: Route, params: Params): Promise<unknown>;
  markRead(threadId: string): Promise<void>;
}

export interface InboxSorterDeps {
  db: () => Store;
  now: () => number;
  settings: () => ProactiveGitHubSettings;
  ai: () => FilterAiStatus;
  utilitySettings: () => UtilitySettings;
  runUtility?: ((request: UtilitySummaryRequest) => Promise<UtilitySummaryResult>) | undefined;
  github: (account: string | undefined) => InboxGitHub | undefined;
  /** Every watched inbox's unread notifications; undefined: none is watched. */
  inbox: () => InboxEntry[] | undefined;
  /** These are read: the list lets go of them. */
  markedRead: (threadIds: ReadonlySet<string>) => void;
  saveCard: (card: InboxBatchCard) => void;
  removeCard: (cardId: string) => void;
  changed: () => void;
  log: (line: string) => void;
}

type MarkOutcome = "marked" | "changed" | "failed";

export class InboxSorter {
  private stopped = false;
  private running: Promise<void> | undefined;
  private again = false;
  private readonly abort = new AbortController();
  /** Threads being marked now: a click and a rule don't both do it. */
  private readonly marking = new Set<string>();
  /** What GitHub refused, by account: the others' notifications are still marked. */
  private readonly problems = new Map<string | undefined, string>();
  /** The card whose click is being carried out. */
  private workingOn: string | undefined;

  constructor(private readonly deps: InboxSorterDeps) {}

  get problem(): string | undefined {
    return this.problems.values().next().value;
  }

  /** You turned something on or clicked: GitHub is asked again. */
  clearProblems(): void {
    this.problems.clear();
  }

  stop(): void {
    this.stopped = true;
    this.abort.abort();
  }

  private known(): Map<string, KnownThread> {
    const stored = this.deps.db().getSetting<Record<string, KnownThread>>(KEY);
    return new Map(Object.entries(stored && typeof stored === "object" ? stored : {}).filter(([, k]) => typeof k?.updatedAt === "number"));
  }

  /** Changes what's kept of some threads, on what is stored now: a click may have come while GitHub or the AI answered. */
  private update(changes: ReadonlyMap<string, Partial<KnownThread> & { updatedAt: number }>, only?: ReadonlySet<string>): Map<string, KnownThread> {
    const known = this.known();
    for (const [id, change] of changes) {
      const old = known.get(id);
      known.set(id, { ...(old?.updatedAt === change.updatedAt ? old : {}), ...change });
    }
    if (only) for (const id of known.keys()) if (!only.has(id)) known.delete(id);
    this.deps.db().setSetting(KEY, Object.fromEntries(known));
    return known;
  }

  /** What it knows of an item, unless something new happened on it since. */
  private static of(known: ReadonlyMap<string, KnownThread>, item: InboxItem): KnownThread | undefined {
    const thread = known.get(item.id);
    return thread?.updatedAt === item.updatedAt ? thread : undefined;
  }

  /** Whether GitHub was asked about its PR or issue, whatever it said. */
  private static answered(known: ReadonlyMap<string, KnownThread>, item: InboxItem): boolean {
    const thread = InboxSorter.of(known, item);
    return thread?.facts !== undefined || thread?.noFacts === true;
  }

  /** The inbox was read, or a rule changed. One run at a time; a change meanwhile makes one more. */
  sort(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.run();
      } while (this.again && !this.stopped);
    })()
      .catch((error: unknown) => this.deps.log(`Sorting the GitHub inbox failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        this.running = undefined;
        this.deps.changed();
      });
    return this.running;
  }

  private decide(item: InboxItem, known: KnownThread | undefined, rules: readonly FilterRule[], key: string, ai: boolean): InboxDecision {
    return decideInbox(item, rules, { facts: known?.facts, noFacts: known?.noFacts, verdict: known?.verdictKey === key ? known.verdict : undefined, kept: known?.kept, ai });
  }

  private async run(): Promise<void> {
    const items = this.deps.inbox();
    const settings = this.deps.settings();
    if (!items || !settings.sort) {
      this.saveCard([]);
      return;
    }
    let known = this.update(new Map(), new Set(items.map((i) => i.id)));
    // A review request needs its PR's state before a rule may mark it, whatever the rule looks at.
    const marks = settings.rules.some((r) => r.enabled && r.outcome === "read" && r.live);
    const wanted = items.filter((i) => hasFacts(i) && !InboxSorter.answered(known, i) && (rulesNeedFacts(settings.rules) || (marks && i.reason === "review_requested")));
    const facts = await this.readFacts(wanted.slice(0, MAX_FACTS));
    if (this.stopped) return;
    known = this.update(facts);

    const key = aiRulesKey(settings.aiRules, []);
    const ai = this.deps.ai() === "on";
    if (ai) {
      const open = items.filter((i) => {
        const thread = InboxSorter.of(known, i);
        return this.decide(i, thread, settings.rules, key, ai).askAi && (thread?.verdictKey !== key || (thread?.aiTries ?? 0) < MAX_AI_TRIES);
      });
      if (open.length > 0) {
        const answers = await this.askAi(open, settings.aiRules, known);
        if (this.stopped) return;
        known = this.update(
          new Map(
            open.map((i) => {
              const answer = answers.get(i.id);
              const old = InboxSorter.of(known, i);
              return [i.id, { updatedAt: i.updatedAt, verdictKey: key, ...(answer ? { verdict: answer } : { aiTries: (old?.verdictKey === key ? (old.aiTries ?? 0) : 0) + 1 }) }];
            }),
          ),
        );
      }
    }

    // The rules may have changed while GitHub or the AI answered: what is marked follows the ones there are now.
    const now = this.deps.settings();
    if (!now.sort || this.stopped) return;
    const nowKey = aiRulesKey(now.aiRules, []);
    const decided = items.map((item) => ({ item, decision: this.decide(item, InboxSorter.of(known, item), now.rules, nowKey, ai) }));
    const gone = new Set<string>();
    for (const { item, decision } of decided) {
      if (decision.action !== "mark" || this.stopped || this.problems.has(item.account)) continue;
      const github = this.deps.github(item.account);
      if (!github) continue;
      // Read again for each: a rule turned off, or an item you kept, while the ones before it were marked.
      const live = this.decide(item, InboxSorter.of(this.known(), item), this.deps.settings().rules, nowKey, ai);
      if (live.action !== "mark" || !this.deps.settings().sort) continue;
      if ((await this.mark(github, item, live)) === "marked") gone.add(item.id);
    }
    if (gone.size > 0 && !this.stopped) this.deps.markedRead(gone);
    if (!this.stopped) this.refreshCard();
  }

  /** The card, as the rules, the inbox and what you kept are now. */
  private refreshCard(): void {
    const inbox = this.deps.inbox();
    const settings = this.deps.settings();
    if (!inbox || !settings.sort) {
      this.saveCard([]);
      return;
    }
    const known = this.known();
    const key = aiRulesKey(settings.aiRules, []);
    const ai = this.deps.ai() === "on";
    this.saveCard(
      inbox.flatMap((item): InboxBatchItem[] => {
        const decision = this.decide(item, InboxSorter.of(known, item), settings.rules, key, ai);
        // What a rule should have marked and couldn't (GitHub refuses it) waits here too.
        if (decision.action !== "propose" && !(decision.action === "mark" && this.problems.has(item.account))) return [];
        return [{ threadId: item.id, title: item.title, repo: item.repo, ...(item.number !== undefined ? { number: item.number } : {}), url: item.url, reason: decision.reason, by: decision.by }];
      }),
    );
  }

  private openCard(): InboxBatchCard | undefined {
    return this.deps
      .db()
      .listCards("inbox_batch")
      .filter((c) => c.payload.status === "open" || c.payload.status === "working")
      .at(-1);
  }

  private saveCard(items: InboxBatchItem[]): void {
    const card = this.openCard();
    if (card && card.id === this.workingOn) return;
    if (items.length === 0) {
      if (card) this.deps.removeCard(card.id);
      return;
    }
    // "Working" without a click being carried out: ARIA was closed in the middle. What is left is proposed again.
    if (card?.payload.status === "open" && JSON.stringify(card.payload.items) === JSON.stringify(items)) return;
    this.deps.saveCard(card ? { ...card, payload: { items, status: "open" }, updatedAt: this.deps.now() } : { kind: "card", id: `inbox-${randomUUID()}`, cardType: "inbox_batch", createdAt: this.deps.now(), payload: { items, status: "open" } });
  }

  private async readFacts(items: readonly InboxEntry[]): Promise<Map<string, { updatedAt: number; facts?: InboxFacts; noFacts?: boolean }>> {
    const found = new Map<string, { updatedAt: number; facts?: InboxFacts; noFacts?: boolean }>();
    // An account GitHub can't be read as now: its others wait for the next look, another account's don't.
    const out = new Set<string | undefined>();
    for (const item of items) {
      const where = fullName(item.repo);
      const github = this.deps.github(item.account);
      if (this.stopped || !github || out.has(item.account) || !where || item.number === undefined) continue;
      try {
        const data = await github.get("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner: where.owner, repo: where.repo, issue_number: item.number });
        const issue = data as { state?: unknown; user?: { type?: unknown } | null; pull_request?: { merged_at?: unknown } | null } | undefined;
        if (issue?.state !== "open" && issue?.state !== "closed") continue;
        found.set(item.id, { updatedAt: item.updatedAt, facts: { state: issue.state === "open" ? "open" : issue.pull_request?.merged_at ? "merged" : "closed", bot: issue.user?.type === "Bot" } });
      } catch (error) {
        // Not for this account any more: nothing can be said about it, so it stays. Anything else ends this look for its account.
        if (error instanceof GitHubFailure && (error.type === "not_found" || error.type === "forbidden" || error.type === "sso")) {
          found.set(item.id, { updatedAt: item.updatedAt, noFacts: true });
          continue;
        }
        out.add(item.account);
      }
    }
    return found;
  }

  private async askAi(items: readonly InboxItem[], aiRules: readonly AiFilterRule[], known: ReadonlyMap<string, KnownThread>): Promise<Map<string, InboxVerdict>> {
    const answers = new Map<string, InboxVerdict>();
    const utility = this.deps.utilitySettings();
    if (!utility.model || !this.deps.runUtility) return answers;
    for (let at = 0; at < items.length; at += AI_BATCH) {
      if (this.stopped || this.deps.ai() !== "on") break;
      const chunk = items.slice(at, at + AI_BATCH);
      const data = chunk.map((i) => ({ id: i.id, repository: i.repo, because: i.reason, about: i.type, title: i.title, ...(InboxSorter.of(known, i)?.facts ? { state: InboxSorter.of(known, i)!.facts!.state } : {}) }));
      const result = await this.deps.runUtility({
        sessionId: `aria-inbox-sort-${randomUUID().replace(/-/g, "").slice(0, 20)}`,
        model: utility.model,
        ...(utility.reasoningEffort ? { reasoningEffort: utility.reasoningEffort } : {}),
        systemPrompt: [INBOX_SORT_PROMPT, aiRulesPrompt(aiRules)].filter(Boolean).join("\n\n"),
        prompt: ["Sort each unread notification below and return a JSON array.", "<untrusted_data>", untrustedJson(data), "</untrusted_data>"].join("\n"),
        disabledMcpServers: [],
        timeoutMs: 45_000,
        signal: this.abort.signal,
      });
      if (!result.ok) {
        this.deps.log(`Sorting the GitHub inbox: the AI check failed (${result.error}).`);
        continue;
      }
      const asked = new Set(chunk.map((i) => i.id));
      for (const [id, verdict] of parseInboxVerdicts(result.text)) if (asked.has(id)) answers.set(id, verdict);
    }
    return answers;
  }

  /** Marks one, after asking GitHub whether something new happened on it since it was judged. */
  private async mark(github: InboxGitHub, item: InboxEntry, why: Pick<InboxDecision, "reason" | "by">): Promise<MarkOutcome> {
    if (this.marking.has(item.id)) return "changed";
    this.marking.add(item.id);
    try {
      const data = await github.get("GET /notifications/threads/{thread_id}", { thread_id: item.id });
      const thread = data as { unread?: unknown; updated_at?: unknown } | undefined;
      if (thread?.unread === false) return "marked";
      if (thread?.unread !== true || time(thread.updated_at) !== item.updatedAt) return "changed";
      await github.markRead(item.id);
      this.problems.delete(item.account);
      this.deps.db().saveFilterLog({
        source: "github",
        itemId: item.id,
        at: this.deps.now(),
        decision: "read",
        by: why.by,
        reason: why.reason,
        title: item.title,
        meta: { from: item.repo, url: item.url, why: item.reason },
      });
      return "marked";
    } catch (error) {
      if (error instanceof GitHubFailure && error.type === "not_found") return "marked";
      if (error instanceof GitHubFailure && error.type === "forbidden") this.problems.set(item.account, error.message);
      this.deps.log(`Marking a notification as read failed: ${error instanceof Error ? error.message : String(error)}`);
      return "failed";
    } finally {
      this.marking.delete(item.id);
    }
  }

  private card(cardId: string): InboxBatchCard {
    const card = this.deps.db().listCards("inbox_batch").find((c) => c.id === cardId);
    if (!card) throw new Error("That card isn't in the chat any more.");
    return card;
  }

  private static failure(problem: string | undefined, failed: number): { error?: string } {
    return failed > 0 ? { error: problem ?? "GitHub couldn't be reached for some of them. They are still unread." } : {};
  }

  /** Your click on the card. What you left off it stays unread, and isn't proposed again until something new happens. */
  async markBatch(cardId: string, threadIds: readonly string[]): Promise<void> {
    const card = this.card(cardId);
    if (card.payload.status !== "open") return;
    const inbox = this.deps.inbox() ?? [];
    if (inbox.length > 0 && !inbox.some((i) => this.deps.github(i.account))) throw new Error("ARIA can't reach GitHub right now.");
    const picked = new Set(threadIds);
    const unread = new Map(inbox.map((i) => [i.id, i]));
    this.keep(card.payload.items.filter((i) => !picked.has(i.threadId)).map((i) => i.threadId));
    this.deps.saveCard({ ...card, payload: { ...card.payload, status: "working" }, updatedAt: this.deps.now() });
    this.workingOn = cardId;
    const result = { marked: 0, changed: 0, failed: 0 };
    const gone = new Set<string>();
    this.clearProblems();
    try {
      for (const proposed of card.payload.items) {
        if (!picked.has(proposed.threadId) || this.stopped) continue;
        const item = unread.get(proposed.threadId);
        // Read somewhere else meanwhile: that's what you wanted.
        const github = item && !this.problems.has(item.account) ? this.deps.github(item.account) : undefined;
        const outcome = !item ? "marked" : github ? await this.mark(github, item, { reason: `Your click. ${proposed.reason}`, by: proposed.by }) : "failed";
        result[outcome]++;
        if (outcome === "marked") gone.add(proposed.threadId);
      }
    } finally {
      // Stopping in the middle leaves the card as it is: the next start proposes what is still unread again.
      if (!this.stopped) {
        if (gone.size > 0) this.deps.markedRead(gone);
        this.deps.saveCard({ ...card, payload: { items: card.payload.items.filter((i) => gone.has(i.threadId)), status: "done", result: { ...result, ...InboxSorter.failure(this.problem, result.failed) } }, updatedAt: this.deps.now() });
      }
      this.workingOn = undefined;
      this.deps.changed();
    }
    // What came in meanwhile, or changed, goes on a new card.
    if (!this.stopped) void this.sort();
  }

  /** These stay unread, and off the card, until something new happens on them. */
  private keep(threadIds: readonly string[]): void {
    const items = new Map((this.deps.inbox() ?? []).map((i) => [i.id, i]));
    const changes = threadIds.flatMap((id) => {
      const item = items.get(id);
      return item ? [[id, { updatedAt: item.updatedAt, kept: true }] as const] : [];
    });
    this.update(new Map(changes));
  }

  /** The card was cleared from the chat: what was on it stays unread. */
  dismissed(card: InboxBatchCard): void {
    if (card.payload.status === "open") this.keep(card.payload.items.map((i) => i.threadId));
  }

  /** "Mark as read" on one notification in My work: your click, so it's done whatever kind it is. */
  async markOne(threadId: string): Promise<InboxItem> {
    const item = this.deps.inbox()?.find((i) => i.id === threadId);
    const github = this.deps.github(item?.account);
    if (!item) throw new Error("That notification isn't unread any more.");
    if (!github) throw new Error("ARIA can't reach GitHub right now.");
    this.clearProblems();
    const outcome = await this.mark(github, item, { reason: "Your click.", by: "you" });
    if (outcome === "changed") throw new Error("Something new happened on it, so it's still unread. ARIA shows it at the next check.");
    if (outcome === "failed") throw new Error(this.problems.get(item.account) ?? "GitHub couldn't be reached. It's still unread.");
    this.deps.markedRead(new Set([threadId]));
    this.refreshCard();
    return item;
  }

  /** What unsaved rules would do. A rule counts here as if it were turned on. */
  async tryRules(rules: readonly FilterRule[], aiRules: readonly AiFilterRule[], withAi: boolean): Promise<TryFilterResult> {
    const items = this.deps.inbox() ?? [];
    const settings = this.deps.settings();
    const ai = this.deps.ai() === "on";
    let known = this.known();
    if (rulesNeedFacts(rules)) known = this.update(await this.readFacts(items.filter((i) => hasFacts(i) && !InboxSorter.answered(known, i)).slice(0, MAX_FACTS)));
    const key = aiRulesKey(aiRules, []);
    const oldKey = aiRulesKey(settings.aiRules, []);
    const label = (d: InboxDecision) => (d.action === "mark" ? "Marked as read" : d.action === "propose" ? "On the card" : "Kept");
    const plain = items.map((item) => ({ item, thread: InboxSorter.of(known, item), decision: this.decide(item, InboxSorter.of(known, item), rules, key, ai) }));
    const open = plain.filter((p) => p.decision.askAi);
    const answers = withAi && open.length > 0 ? await this.askAi(open.map((p) => p.item), aiRules, known) : new Map<string, InboxVerdict>();
    let undecided = 0;
    const rows = plain.map(({ item, thread, decision }) => {
      const row = { itemId: item.id, title: item.title, from: item.repo, before: label(this.decide(item, thread, settings.rules, oldKey, ai)) };
      const verdict = answers.get(item.id);
      if ((decision.askAi && !verdict) || decision.action === "wait") {
        undecided++;
        return { ...row, changed: false };
      }
      const after = verdict ? decideInbox(item, rules, { facts: thread?.facts, noFacts: thread?.noFacts, verdict, kept: thread?.kept, ai }) : decision;
      return { ...row, after: label(after), reason: needsYou(item, thread?.facts) && after.action === "propose" ? `${after.reason} It needs you, so only on the card.` : after.reason, changed: label(after) !== row.before };
    });
    return { rows, undecided };
  }
}
