/**
 * What makes a screen usable on a phone (docs/lan-access-plan.md, "Made for touch"), measured on the page as it is: nothing
 * past its edges, touch areas of 44 px that don't overlap, fields that don't zoom in, and no button that needs a mouse over it.
 *
 * `phoneProblems` runs in the page, so it uses nothing from outside itself.
 */
export function phoneProblems(): string[] {
  const TOUCH = 44;
  const problems: string[] = [];
  const width = document.documentElement.clientWidth;
  // Under an open dialog the rest is out of reach.
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")];
  const root: ParentNode = dialogs[dialogs.length - 1] ?? document;
  const name = (el: Element) => {
    const id = el.getAttribute("data-testid") ?? el.getAttribute("aria-label") ?? (el as HTMLElement).innerText?.trim().slice(0, 30);
    const card = el.closest('[data-testid^="card-"]')?.getAttribute("data-testid");
    return `${el.tagName.toLowerCase()} "${id ?? ""}"${card && card !== id ? ` in ${card}` : ""}`;
  };
  const shown = (el: Element) => !el.closest("[inert]") && el.checkVisibility({ visibilityProperty: true });
  const scrollsSideways = (el: Element) => {
    for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
    return false;
  };
  if (document.documentElement.scrollWidth > width + 1) problems.push(`the page scrolls sideways (${document.documentElement.scrollWidth} px wide)`);

  const controls: Array<{ el: Element; box: DOMRect }> = [];
  for (const el of root.querySelectorAll('button, select, textarea, input, summary, [role="button"]')) {
    if (/\bgroup-hover(\/\w+)?:(block|flex|inline-flex|opacity-100)\b/.test(el.className) && !el.closest("[inert]")) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.opacity === "0") problems.push(`${name(el)} needs a mouse over it`);
    }
    if (!shown(el)) continue;
    const input = el instanceof HTMLInputElement ? el : undefined;
    const tick = input && (input.type === "checkbox" || input.type === "radio");
    const box = (tick ? (el.closest("label") ?? el) : el).getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    if (box.height < TOUCH - 0.5 || (!tick && box.width < TOUCH - 0.5)) problems.push(`${name(el)} is ${Math.round(box.width)} × ${Math.round(box.height)} px`);
    if ((box.right > width + 1 || box.left < -1) && !scrollsSideways(el)) problems.push(`${name(el)} is past the edge (${Math.round(box.left)} to ${Math.round(box.right)} px)`);
    if (!tick && (input || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) && parseFloat(getComputedStyle(el).fontSize) < 16) problems.push(`${name(el)} has text of ${getComputedStyle(el).fontSize}`);
    controls.push({ el, box });
  }
  // Text that runs out of its box where nothing scrolls and no "…" says so.
  for (const el of root.querySelectorAll<HTMLElement>('[data-testid^="card-"] *')) {
    if (!shown(el) || el.scrollWidth <= el.clientWidth + 1 || el.clientWidth < 20 || !el.innerText.trim()) continue;
    const style = getComputedStyle(el);
    if (/hidden|clip/.test(style.overflowX) && style.textOverflow !== "ellipsis") problems.push(`text is cut off at the side: "${el.innerText.slice(0, 40)}"`);
  }
  // Two touch areas over each other, or a card's buttons too close to tell apart with a thumb.
  for (let i = 0; i < controls.length; i++) {
    for (let k = i + 1; k < controls.length; k++) {
      const a = controls[i]!;
      const b = controls[k]!;
      if (a.el.contains(b.el) || b.el.contains(a.el) || a.el.closest("label") === (b.el.closest("label") ?? b.el)) continue;
      const x = Math.max(a.box.left, b.box.left) - Math.min(a.box.right, b.box.right);
      const y = Math.max(a.box.top, b.box.top) - Math.min(a.box.bottom, b.box.bottom);
      const gap = Math.max(x, y);
      // What scrolls passes under what's fixed above or below it.
      const sameScroller = (el: Element) => {
        for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
        return null;
      };
      const pinned = (el: Element) => {
        for (let p: Element | null = el; p; p = p.parentElement) if (/sticky|fixed|absolute/.test(getComputedStyle(p).position)) return p;
        return null;
      };
      if (sameScroller(a.el) !== sameScroller(b.el) || pinned(a.el) !== pinned(b.el)) continue;
      if (gap < -1) problems.push(`${name(a.el)} and ${name(b.el)} overlap`);
      else if (gap < 7.5 && a.el.parentElement === b.el.parentElement && a.el.closest('[data-testid^="card-"]')) problems.push(`${name(a.el)} and ${name(b.el)} are ${gap.toFixed(1)} px apart`);
    }
  }
  return [...new Set(problems)];
}
