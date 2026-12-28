/** Customize › General › Devices and its dialog (D109), as they render: in the window, and on another device. */
import type { AriaApi, LanLink, LanPairing, LanState } from "@aria/protocol";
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

import { DevicesSection, Progress, seenText } from "../src/renderer/src/components/CustomizeDevices";
import { useAria } from "../src/renderer/src/store";

const view = { aria: {} as Partial<AriaApi>, ariaRemote: undefined as boolean | undefined };
(globalThis as { window?: unknown }).window = view;

const NOW = Date.now();
const lan = (over: Partial<LanState> = {}): LanState => ({
  enabled: true,
  addresses: ["https://192.168.1.20:47800", "https://my-pc.local:47800"],
  hasPin: true,
  keepAwake: false,
  devices: [{ id: "d1", name: "Pixel 9", access: "full", addedAt: NOW, lastSeenAt: NOW, connected: true, pinLocked: false }],
  ...over,
});
const to = (host: string, adapter?: string): LanLink => ({ link: `https://${host}:47800/#add=abc`, host, ...(adapter ? { adapter } : {}) });
const pairing: LanPairing = { links: [to("192.168.1.20", "Wi-Fi"), to("my-pc.local")], shortCode: "ABCD-EFGH", expiresAt: NOW + 300_000 };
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
      const html = render(lan({ pairing: { ...pairing, ...over } }));
      for (const id of Object.keys(steps)) expect(html.includes(`data-testid="${id}"`), `${id} at ${shown}`).toBe(id === shown);
    }
    // To type over: the address without the long code, which only the picture has.
    expect(render(lan({ pairing }))).toContain('<span class="select-all font-mono text-fg">https://192.168.1.20:47800</span>');
  });
  it("leads to the PC's address, and offers the others and the name", () => {
    const html = render(lan({ pairing: { ...pairing, links: [to("192.168.1.20", "Ethernet"), to("10.8.0.6", "Ethernet 2"), to("my-pc.local")] } }));
    expect(html).toContain('data-link="https://192.168.1.20:47800/#add=abc"');
    const options = [...html.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map((m) => m[1]!.replace(/<!-- -->/g, ""));
    expect(options).toEqual(expect.arrayContaining(["Ethernet · 192.168.1.20", "Ethernet 2 · 10.8.0.6", "This PC&#x27;s name · my-pc.local"]));
    expect(html).toContain("If your router ever gives this PC another address");
    // Nothing to choose, no choice.
    expect(render(lan({ pairing: { ...pairing, links: [to("192.168.1.20", "Wi-Fi")] } }))).not.toContain("add-device-host");
  });
  it("adds a device again in the place of the one that can't find the PC, with the same access", () => {
    const lost = { ...lan().devices[0]!, connected: false, lostHost: "192.168.1.20" };
    const html = render(lan({ devices: [lost] }));
    expect(html).toContain('data-testid="lan-device-lost"');
    expect(html).toContain('data-testid="lan-device-again"');
    view.ariaRemote = true;
    expect(render(lan({ devices: [lost] }))).not.toContain("lan-device-again");
    view.ariaRemote = undefined;
    const asks = (access: "full" | "look") => render(lan({ pairing: { ...pairing, replaces: { id: "d1", name: "My phone", access }, request: { id: "r", name: "Pixel 9", digits: "8084" } } }));
    expect(asks("look")).toContain("It takes the place of My phone on the list, and can only look, as before.");
    expect(asks("full")).toContain("has full control, as before.");
    expect(asks("look")).not.toContain("add-device-allow-look");
  });
  it("says whether a device has the certificate, and has it as a file for one that can't get it (D113)", () => {
    const certificate = { name: "ARIA on MY-PC", fingerprint: "AA:BB" };
    const device = lan().devices[0]!;
    expect(render(lan())).not.toContain("lan-device-trusts");
    expect(render(lan({ devices: [{ ...device, trusts: true }] }))).toContain("certificate installed");
    expect(render(lan({ devices: [{ ...device, trusts: false }] }))).toContain("no certificate yet");
    expect(render(lan())).not.toContain("lan-save-certificate");
    expect(render(lan({ certificate }))).toContain("lan-save-certificate");
    const added = (trusts?: boolean) => render(lan({ devices: [{ ...device, ...(trusts === undefined ? {} : { trusts }) }], pairing: { ...pairing, added: { id: "d1", name: "Pixel 9" } } }));
    for (const html of [added(), added(false)]) expect(html).toContain("its screen says how to let it recognize this PC");
    expect(added(true)).toContain("nothing more to do");
    expect(added(true)).not.toContain("add-device-certificate");
  });
  it("says how far a device got, and after a while what may be in its way", () => {
    const at = (over: Partial<Parameters<typeof Progress>[0]>) => renderToStaticMarkup(<Progress reached={false} waitedMs={0} byName={false} several={false} {...over} />);
    expect(at({})).toBe("");
    expect(at({ waitedMs: 19_999 })).toBe("");
    expect(at({ waitedMs: 20_000 })).toContain("put it on the same network");
    expect(at({ waitedMs: 20_000 })).not.toMatch(/NXDOMAIN|next address/);
    expect(at({ waitedMs: 20_000, byName: true, several: true })).toContain("DNS_PROBE_FINISHED_NXDOMAIN");
    expect(at({ waitedMs: 20_000, several: true })).toContain("choose the next address");
    expect(at({ waitedMs: 20_000, reached: true })).toContain("A device reached this PC");
    expect(at({ waitedMs: 20_000, reached: true })).not.toContain("No device has reached");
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
