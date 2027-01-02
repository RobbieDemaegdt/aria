/** The two files the server's builds start from: the `aria` command and the service. What they start has its own tests. */
import { afterEach, describe, expect, it, vi } from "vitest";

const cli = vi.hoisted(() => vi.fn(async (_args: string[]) => 3));
const service = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../src/cli/main.ts", () => ({ main: cli }));
vi.mock("../src/service.ts", () => ({ main: service }));

const argv = process.argv;
const exitCode = process.exitCode;
afterEach(() => {
  process.argv = argv;
  process.exitCode = exitCode;
});

describe("the server's entry points", () => {
  it("runs the command with what was typed after it, and exits with its answer", async () => {
    process.argv = ["node", "aria", "devices", "--json"];
    await import("../src/cli-main.ts");
    expect(cli).toHaveBeenCalledWith(["devices", "--json"]);
    expect(process.exitCode).toBe(3);
  });

  it("starts the service", async () => {
    await import("../src/service-main.ts");
    expect(service).toHaveBeenCalledOnce();
  });
});
