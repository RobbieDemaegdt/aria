/** What a link opens in ARIA on a device: a notification's card (D111). `https://<pc>:47800/#card=<id>&task=<id>`. */
import { useAria } from "../store";

export interface Target {
  cardId?: string;
  taskId?: string;
}

export function readTarget(hash: string): Target | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const id = (name: string) => {
    const value = params.get(name);
    return value && value.length <= 200 ? value : undefined;
  };
  const cardId = id("card");
  const taskId = id("task");
  return cardId || taskId ? { ...(cardId ? { cardId } : {}), ...(taskId ? { taskId } : {}) } : undefined;
}

let waiting: Target | undefined;
let subscribed = false;

/** Once ARIA's state is here: the card can't be found before that. */
function open(): void {
  const { loaded, focusCard, openTask, tasks } = useAria.getState();
  if (!waiting || !loaded) return;
  const { cardId, taskId } = waiting;
  waiting = undefined;
  if (cardId) focusCard(cardId, taskId);
  else if (taskId && tasks.some((task) => task.id === taskId)) openTask(taskId);
}

/** The same for a toast that was clicked in ARIA's app. */
export function openTarget(target: Target): void {
  waiting = target;
  open();
}

/** Takes the target from the address, now and whenever a link opens in this same page. */
export function watchTarget(): void {
  const take = () => {
    const target = readTarget(location.hash);
    if (!target) return;
    history.replaceState(null, "", "/");
    openTarget(target);
  };
  take();
  window.addEventListener("hashchange", take);
  if (!subscribed) useAria.subscribe(open);
  subscribed = true;
}
