// @vitest-environment jsdom
/** What the window knows of the app around its ARIAs (shell/state.ts): the first answer and what the app says later come in any order. */
import type { AppShellState } from "@aria/protocol";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = (productName: string) => ({ productName, elsewhere: [] }) as unknown as AppShellState;

beforeEach(() => vi.resetModules());
afterEach(() => {
  cleanup();
  delete (window as { ariaApp?: unknown }).ariaApp;
});

/** The app's side of `window.ariaApp`, whose first answer the test gives when it likes. */
async function watched() {
  let push: ((state: AppShellState) => void) | undefined;
  let answer!: (state: AppShellState) => void;
  (window as { ariaApp?: unknown }).ariaApp = {
    onState: (listener: (state: AppShellState) => void) => void (push = listener),
    onCloseQuick: () => {},
    state: () => new Promise<AppShellState>((resolve) => void (answer = resolve)),
    do: async () => null,
  };
  const { useShell, watchApp } = await import("../src/renderer/src/shell/state");
  watchApp();
  const { result, rerender } = renderHook(() => useShell());
  const now = async () => {
    await Promise.resolve();
    rerender();
    return result.current?.productName;
  };
  return { push: (state: AppShellState) => push!(state), answer: (state: AppShellState) => answer(state), now };
}

describe("the app's state in its window", () => {
  it("takes the first answer when nothing was said before it", async () => {
    const app = await watched();
    app.answer(shell("ARIA"));
    expect(await app.now()).toBe("ARIA");
  });

  it("keeps what the app said meanwhile, which is newer than the first answer", async () => {
    const app = await watched();
    app.push(shell("newer"));
    app.answer(shell("older"));
    expect(await app.now()).toBe("newer");
  });
});
