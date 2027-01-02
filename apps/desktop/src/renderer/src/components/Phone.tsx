/**
 * The phone layout's frame (docs/lan-access-plan.md, "On a phone"): one screen at a time with a bar at the bottom, where the
 * window has its panes. The screens are the window's own components, so what they gain works here too.
 */
import { BookOpen, Briefcase, CalendarClock, ChevronRight, Clock, ListTodo, MessageSquare, MoreHorizontal, Plus, ScanSearch, Search, Settings, Smartphone, Wrench, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { isUnderMore, phoneScreen, useBackLayer, useKeyboardUp, type PhoneScreen } from "../phone";
import { useAria } from "../store";
import { needsYou as waitingFor } from "../timelineGroups";
import { ThisDevice } from "../web/ThisDevice";
import { useTrust } from "../web/trust";
import { AutomationsView } from "./AutomationsView";
import { Button } from "./CardParts";
import { Chat } from "./Chat";
import { Customize } from "./Customize";
import { Inspector } from "./Inspector";
import { MyWork } from "./MyWork";
import { NewSessionPage } from "./NewSessionPage";
import { SearchView } from "./SearchView";
import { SessionView } from "./SessionView";
import { ChatsSection, ProjectsSection, SessionRow } from "./Sidebar";
import { byAttention, needsYou } from "./tasks";
import { TimeView } from "./TimeView";
import { UpdateBar } from "./UpdateBar";
import { say } from "../pc";

/** `boundary` wraps a screen, so one that breaks leaves the others (and the bar) working. */
export function PhoneApp({ boundary }: { boundary: (key: string, back: () => void, screen: ReactNode) => ReactNode }) {
  const screen = useAria((s) => phoneScreen(s.ui.view, s.phoneTab));
  const openTaskId = useAria((s) => s.openTaskId);
  const inspecting = useAria((s) => s.inspecting);
  const setView = useAria((s) => s.setView);
  const setPhoneTab = useAria((s) => s.setPhoneTab);
  const newSession = useAria((s) => s.newSessionPage !== null);
  const closeTask = useAria((s) => s.closeTask);
  const closeNewSession = useAria((s) => s.closeNewSession);
  const customizeOpen = useAria((s) => s.phoneCustomizeOpen);
  const closeCustomizePage = useAria((s) => s.closeCustomizePage);
  const typing = useKeyboardUp();
  const over = openTaskId !== null || inspecting || newSession;
  const closeOver = newSession ? closeNewSession : closeTask;
  useBackLayer(screen !== "chat", () => setView("chat"));
  useBackLayer(isUnderMore(screen), () => setPhoneTab("more"));
  useBackLayer(screen === "customize" && customizeOpen, closeCustomizePage);
  useBackLayer(over, closeOver);
  const layer = "absolute inset-0 bg-canvas";
  return (
    <div className="flex h-full flex-col pt-[env(safe-area-inset-top)]" data-testid="phone" data-screen={screen}>
      <UpdateBar />
      <div className="relative min-h-0 flex-1">
        {/* The chat stays where it is under the other screens: what you were writing, and where you had scrolled to. */}
        <div className={layer} inert={screen !== "chat" || over}>
          {boundary("chat", () => setView("chat"), <Chat />)}
        </div>
        {screen !== "chat" && (
          <div className={layer} inert={over}>
            {boundary(screen, () => setView("chat"), SCREENS[screen]())}
          </div>
        )}
        {over && <div className={layer}>{boundary(`over:${newSession}:${openTaskId ?? ""}`, closeOver, newSession ? <NewSessionPage /> : openTaskId !== null ? <SessionView /> : <Inspector />)}</div>}
      </div>
      {!typing && !over && <PhoneBar screen={screen} />}
      {over && !typing && <div className="h-[env(safe-area-inset-bottom)] shrink-0" />}
    </div>
  );
}

const SCREENS: Record<Exclude<PhoneScreen, "chat">, () => ReactNode> = {
  tasks: () => <PhoneTasks />,
  work: () => <MyWork />,
  time: () => <TimeView />,
  more: () => <PhoneMore />,
  customize: () => <Customize />,
  automations: () => <AutomationsView />,
  search: () => <SearchView />,
};

function PhoneBar({ screen }: { screen: PhoneScreen }) {
  // The same count as in the chat's header.
  const waiting = useAria((s) => waitingFor(s.timeline, s.tasks, needsYou).count);
  const due = useAria((s) => s.reminders.filter((r) => r.status === "fired").length);
  const setView = useAria((s) => s.setView);
  const setPhoneTab = useAria((s) => s.setPhoneTab);
  const openMyWork = useAria((s) => s.openMyWork);
  const openTimeView = useAria((s) => s.openTimeView);
  const tabs: Array<{ id: string; label: string; icon: LucideIcon; active: boolean; count?: number; open: () => void }> = [
    { id: "chat", label: "Chat", icon: MessageSquare, active: screen === "chat", count: waiting, open: () => setView("chat") },
    { id: "tasks", label: "Tasks", icon: ListTodo, active: screen === "tasks", open: () => setPhoneTab("tasks") },
    { id: "work", label: "Work", icon: Briefcase, active: screen === "work", open: () => openMyWork() },
    { id: "time", label: "Time", icon: Clock, active: screen === "time", open: () => openTimeView() },
    { id: "more", label: "More", icon: MoreHorizontal, active: screen === "more" || isUnderMore(screen), count: due, open: () => setPhoneTab("more") },
  ];
  return (
    <nav aria-label="Screens" data-testid="phone-bar" className="flex shrink-0 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)]">
      {tabs.map(({ id, label, icon: Icon, active, count = 0, open }) => (
        <button
          key={id}
          type="button"
          data-testid={`phone-tab-${id}`}
          aria-current={active ? "page" : undefined}
          onClick={open}
          className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${active ? "font-medium text-accent" : "text-muted"}`}
        >
          <span className="relative">
            <Icon className="h-5 w-5" />
            {count > 0 && (
              <span data-testid={`phone-tab-${id}-count`} aria-label={id === "chat" ? `${count} need${count === 1 ? "s" : ""} you` : `${count} due`} className="absolute -right-3 -top-1.5 min-w-4 rounded-full bg-bad px-1 text-center text-[10px] font-semibold leading-4 text-white">
                {count}
              </span>
            )}
          </span>
          {label}
        </button>
      ))}
    </nav>
  );
}

/** What the window's sidebar lists: the sessions that need you, then chats, then projects with their sessions. */
function PhoneTasks() {
  const tasks = useAria((s) => s.tasks);
  const openNewSession = useAria((s) => s.openNewSession);
  const waiting = tasks.filter(needsYou).sort(byAttention);
  return (
    <div className="flex h-full flex-col" data-testid="phone-tasks">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
        <h1 className="font-semibold">Tasks</h1>
        <Button primary testId="phone-new-session" onClick={() => openNewSession()}>
          <Plus className="h-4 w-4" /> New
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-4 pt-1">
        {waiting.length > 0 && (
          <section data-testid="phone-tasks-waiting">
            <h2 className="px-3 pb-1 pt-2 text-[11px] font-semibold tracking-wide text-bad">NEEDS YOU</h2>
            <div className="space-y-0.5 px-2 text-sm">
              {waiting.map((task) => (
                <SessionRow key={task.id} task={task} testId="phone-waiting" />
              ))}
            </div>
          </section>
        )}
        <ChatsSection />
        <ProjectsSection />
      </div>
    </div>
  );
}

function PhoneMore() {
  const openAutomations = useAria((s) => s.openAutomations);
  const setView = useAria((s) => s.setView);
  const openSearch = useAria((s) => s.openSearch);
  const openInspector = useAria((s) => s.openInspector);
  const openOnboardingModal = useAria((s) => s.openOnboardingModal);
  const openWhatsNewModal = useAria((s) => s.openWhatsNewModal);
  const due = useAria((s) => s.reminders.filter((r) => r.status === "fired").length);
  const [device, setDevice] = useState(false);
  const unknown = useTrust() === "no";
  const items: Array<{ id: string; label: string; what: string; warn?: boolean; icon: LucideIcon; count?: number; open: () => void }> = [
    { id: "search", label: "Search", what: "Transcripts, tasks, projects and memories", icon: Search, open: openSearch },
    { id: "automations", label: "Automations", what: "Routines and reminders", icon: CalendarClock, count: due, open: openAutomations },
    { id: "customize", label: "Customize", what: "Models, permissions, integrations and more", icon: Settings, open: () => setView("customize") },
    ...(window.ariaRemote ? [{ id: "device", label: "This device", what: unknown ? say("Your browser doesn't recognize this PC yet") : "The home screen, its certificate, announcements aloud", warn: unknown, icon: Smartphone, open: () => setDevice(true) }] : []),
    { id: "setup", label: "Setup guide", what: "What ARIA is connected to, and checks for when something fails", icon: Wrench, open: openOnboardingModal },
    { id: "news", label: "What's new", what: "The changes in each version", icon: BookOpen, open: openWhatsNewModal },
    { id: "inspect", label: "Inspect ARIA", what: "What it was sent with each message, and what it did", icon: ScanSearch, open: () => openInspector() },
  ];
  return (
    <div className="flex h-full flex-col" data-testid="phone-more">
      <header className="flex h-14 shrink-0 items-center border-b border-line px-4">
        <h1 className="font-semibold">More</h1>
      </header>
      <ul className="min-h-0 flex-1 overflow-y-auto py-2">
        {items.map(({ id, label, what, warn, icon: Icon, count = 0, open }) => (
          <li key={id}>
            <button type="button" data-testid={`phone-more-${id}`} onClick={open} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-raised">
              <Icon className="h-5 w-5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{label}</span>
                <span className={`block text-xs ${warn ? "text-warn" : "text-muted"}`}>{what}</span>
              </span>
              {count > 0 && <span className="shrink-0 rounded-full bg-bad/20 px-2 text-xs text-bad">{count} due</span>}
              <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
            </button>
          </li>
        ))}
      </ul>
      {device && <ThisDevice onClose={() => setDevice(false)} />}
    </div>
  );
}
