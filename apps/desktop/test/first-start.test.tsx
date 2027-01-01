// @vitest-environment jsdom
/**
 * The app's first start, clicked: a screen in a DOM (jsdom), where effects run and buttons do what they do. Most screen tests render to
 * text (`renderToStaticMarkup`), which can't click; write new ones like this one.
 */
import type { AppShellState } from "@aria/protocol";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FirstStart } from "../src/renderer/src/shell/FirstStart";

const app = (more: Partial<AppShellState> = {}) => ({ productName: "ARIA", elsewhere: [], ...more }) as AppShellState;

afterEach(() => {
  cleanup();
  delete (window as { ariaApp?: unknown }).ariaApp;
});

describe("the first start", () => {
  it.each(["here", "elsewhere", "both"] as const)("tells the app you chose %s", (what) => {
    const asked = vi.fn(async () => null);
    (window as { ariaApp?: unknown }).ariaApp = { do: asked };
    render(<FirstStart app={app()} />);
    expect(asked).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(`first-${what}`));
    expect(asked).toHaveBeenCalledExactlyOnceWith({ do: "choose", what });
  });

  it("says when ARIA runs as a service on this computer, and how to open that one", () => {
    const { rerender } = render(<FirstStart app={app()} />);
    expect(screen.getByTestId("first-elsewhere").textContent).not.toContain("runs as a service");
    rerender(<FirstStart app={app({ service: { command: "aria" } as AppShellState["service"] })} />);
    expect(screen.getByTestId("first-elsewhere").textContent).toContain("ARIA runs as a service on this computer (aria)");
  });
});
