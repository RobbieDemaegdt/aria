/** Customize › General › Devices and its dialog (D101), as they render: in the window, and on another device. */
import type { AriaApi, LanState } from "@aria/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Rendered on the server, the store's hook just reads the state as it is.
vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zustand")>();
  return {
    ...actual,
    create: (createState: any) => {
      const store = actual.createStore(createState);
      return Object.assign((selector: (s: any) => any = (s: any) => s) => selector(store.getState()), store);
    },
  };
});

import { DevicesSection, seenText } from "../src/renderer/src/components/CustomizeDevices";
import { useAria } from "../src/renderer/src/store";

const view = { aria: {} as Partial<AriaApi>, ariaRemote: undefined as boolean | undefined };
(globalThis as { window?: unknown }).window = view;

const NOW = Date.now();
const lan = (over: Partial<LanState> = {}): LanState => ({
  enabled: true,
  addresses: ["https://my-pc.local:47800"],
  hasPin: true,
  keepAwake: false,
  devices: [{ id: "d1", name: "Pixel 9", access: "full", addedAt: NOW, lastSeenAt: NOW, connected: true, pinLocked: false }],
  ...over,
});
const pairing = { link: "https://my-pc.local:47800/#add=abc", addressLink: "https://192.168.1.20:47800/#add=abc", shortCode: "ABCD-EFGH", expiresAt: NOW + 300_000 };
const render = (state: LanState | null) => {
  useAria.setState({ lan: state });
  return renderToStaticMarkup(<DevicesSection onSaved={() => undefined} />);
};

afterEach(() => (view.ariaRemote = undefined));

describe("the Devices section", () => {
  it("shows only the switch and the list while it's off", () => {
    const html = render(lan({ enabled: false, addresses: [] }));
    expect(html).toContain('data-testid="lan-enabled"');
    expect(html).toContain("Pixel 9");
    for (const id of ["lan-add", "lan-pin", "lan-address", "add-device"]) expect(html).not.toContain(`data-testid="${id}"`);
  });
  it("says why nothing can reach it, and doesn't offer a code then", () => {
    const html = render(lan({ addresses: [], problem: "This PC isn't on a private network." }));
    expect(html).toContain("isn&#x27;t on a private network");
    expect(html).toMatch(/data-testid="lan-add"[^>]*disabled/);
  });
  it("shows a code, a question, what was added and what ended it, one at a time", () => {
    const steps = { "lan-qr": {}, "add-device-request": { request: { id: "r", name: "Pixel 9", digits: "8084" } }, "add-device-done": { added: { id: "d1", name: "Pixel 9" } }, "add-device-over": { ended: "tries" as const } };
    for (const [shown, over] of Object.entries(steps)) {
      const html = render(lan({ pairing: { ...pairing, ...over } as LanState["pairing"] & object }));
      for (const id of Object.keys(steps)) expect(html.includes(`data-testid="${id}"`), `${id} at ${shown}`).toBe(id === shown);
    }
    // To type over: the address without the long code, which only the picture has.
    expect(render(lan({ pairing }))).toContain('<span class="select-all font-mono text-fg">https://my-pc.local:47800</span>');
  });
  it("on another device: the list and Remove, and nothing that's decided at the PC", () => {
    view.ariaRemote = true;
    const html = render(lan({ pairing, devices: [{ ...lan().devices[0]!, pinLocked: true }] }));
    expect(html).toContain('data-testid="lan-device-remove"');
    expect(html).toContain("Five wrong PINs");
    for (const id of ["lan-enabled", "lan-add", "lan-pin", "lan-check", "lan-device-access", "add-device"]) expect(html).not.toContain(`data-testid="${id}"`);
    expect(html).not.toContain("Let it try again");
  });
});

it("says when a device was last there", () => {
  const seen = (ms: number, connected = false) => seenText({ connected, lastSeenAt: NOW - ms }, NOW);
  expect([seen(0, true), seen(30_000), seen(300_000), seen(3_600_000), seen(3 * 86_400_000)]).toEqual(["open now", "seen just now", "seen 5 minutes ago", "seen 1 hour ago", "seen 3 days ago"]);
});
