/**
 * Sandbox access spike (docs/sandbox-access-plan.md, Phase C, C4). No model calls: every probe runs a built-in tool
 * through `session.rpc.tools.execute`, the session's own tool pipeline, in a session sandboxed exactly as ARIA
 * sandboxes a task (`sandboxSpec` in packages/core/src/policy/sandbox.ts, applied as `applySandbox` in
 * packages/core/src/runtime/copilot.ts does). The permission handler approves every request except a sandbox bypass,
 * so only the sandbox decides.
 *
 *   npx tsx spike/src/17-sandbox-access.ts [--runtime installed|bundled|sdk] [--only host,search,loopback,dotnet,resume]
 *     [--lan <address>] [--policies aria,loopback,...] [--force-tgrep] [--keep]
 *
 * --runtime installed (the default) starts the runtime as ARIA does: the Copilot CLI on PATH, or the SDK package's
 * copilot-runtime.exe when that CLI speaks a newer protocol. bundled starts the package's one; sdk the SDK's default.
 * --lan <address> names this PC's LAN address when the first Wi-Fi or Ethernet adapter isn't it (a virtual one).
 * --force-tgrep turns the runtime's indexed search (tgrep) on for the small probe repository.
 * --policies picks the network rules for loopback and dotnet (aria, loopback, lanBlocked, localOff, noHostFilter,
 * denyListOnly). Results: docs/spike-notes.md, "Sandbox access (17)".
 *
 * 1. host: what the runtime says it can do (`sandbox.getHostSupport`, `sandbox.checkWindowsHostLoopbackSupport`).
 * 2. search: `glob` and `grep` in the worktree, with ARIA's grants before C3, with the runtime's search programs
 *    (ripgrep, tgrep, both) read-only, and with ARIA's spec as C3 builds it (`runtimeTools`).
 * 3. loopback: from inside the sandbox, a server on 127.0.0.1 outside it (direct and through the proxy, and other
 *    spellings of loopback), a server on this PC's LAN address (same), two sandboxed processes talking over 127.0.0.1
 *    and ::1, an allowed host and one that isn't; under each set of network rules (--policies).
 * 4. dotnet: `dotnet restore` and `dotnet test` on a one-test xUnit project, with ARIA's rules, loopback no longer in
 *    `blockedHosts`, and no host rules.
 * 5. resume: a session sandboxed with one rule, disconnected, resumed and given another: which one holds.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { type CopilotClient, type CopilotSession, type PermissionRequest, RuntimeConnection } from "@microsoft/copilot-sdk";
// (--runtime: installed = as ARIA starts it; bundled = the SDK package's copilot-runtime.exe; sdk = the SDK's default.)
import { createRunLog, OUT_DIR, truncate } from "./lib/log.ts";
import { realServerNames } from "./lib/policy.ts";
import { argValue, hasFlag, runtimeEnv, startClient, stopClient } from "./lib/runtime.ts";
import { DEFAULT_ALLOWED_HOSTS } from "../../packages/core/src/policy/defaults.ts";
import { type AriaDirs, prepareAriaDirs, type SandboxSpec, sandboxSpec } from "../../packages/core/src/policy/sandbox.ts";
import { findBundledCopilotRuntime, findCopilotCli, protocolMismatch, runtimeSearchDirs } from "../../packages/core/src/runtime/copilot.ts";

const only = argValue("--only")?.split(",").map((s) => s.trim());
const want = (group: string) => !only || only.includes(group);
const runtimeKind = argValue("--runtime") ?? "installed";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Probe", "-c", "user.email=probe@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();

const wtRootExisted = existsSync("C:\\wt");
const base = "C:\\wt\\_aria-access-probe";
const repo = path.join(base, "repo");
const wt = path.join(base, "wt", "one");
const dirs: AriaDirs = {
  base: path.join(base, ".aria"),
  cache: path.join(base, ".aria", "cache"),
  tmp: path.join(base, ".aria", "tmp"),
  attachments: path.join(base, ".aria", "attachments"),
  sandbox: path.join(base, ".aria", "sandbox"),
  initScript: path.join(base, ".aria", "sandbox", "aria-env.ps1"),
  ghConfig: path.join(base, ".aria", "sandbox", "gh"),
};

function setUp() {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(path.join(repo, "src"), { recursive: true });
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  writeFileSync(path.join(repo, ".gitignore"), "bin/\nobj/\nTestResults/\n");
  writeFileSync(path.join(repo, "src", "alpha.ts"), "export const alpha = 'NEEDLE_ALPHA';\n");
  writeFileSync(path.join(repo, "src", "beta.ts"), "export const beta = 'plain';\n");
  writeFileSync(path.join(repo, "docs", "notes.md"), "# Notes\n\nNEEDLE_ALPHA in a document.\n");
  // A one-test xUnit project (dotnet group): VSTest's console and its test host talk over a loopback socket.
  mkdirSync(path.join(repo, "tests"), { recursive: true });
  writeFileSync(
    path.join(repo, "tests", "Probe.Tests.csproj"),
    [
      '<Project Sdk="Microsoft.NET.Sdk">',
      "  <PropertyGroup><TargetFramework>net10.0</TargetFramework><IsPackable>false</IsPackable></PropertyGroup>",
      "  <ItemGroup>",
      '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />',
      '    <PackageReference Include="xunit" Version="2.9.3" />',
      '    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />',
      "  </ItemGroup>",
      "</Project>",
      "",
    ].join("\n"),
  );
  writeFileSync(path.join(repo, "tests", "ProbeTest.cs"), "public class ProbeTest { [Xunit.Fact] public void Passes() => Xunit.Assert.True(true); }\n");
  // Two sandboxed processes over loopback (loopback group), as VSTest's console and its test host talk.
  writeFileSync(
    path.join(repo, "probe-loopback.js"),
    [
      "const net = require('node:net');",
      "const { spawn } = require('node:child_process');",
      "const host = process.argv[2] || '127.0.0.1';",
      "if (process.argv[3]) {",
      "  const socket = net.connect(Number(process.argv[3]), host);",
      "  socket.on('data', (d) => { console.log('child got ' + d); process.exit(0); });",
      "  socket.on('error', (e) => { console.log('child error ' + e.code + ' ' + e.message); process.exit(1); });",
      "  setTimeout(() => { console.log('child timeout'); process.exit(2); }, 8000);",
      "} else {",
      "  const server = net.createServer((c) => c.end('hello'));",
      "  server.on('error', (e) => { console.log('listen error ' + e.code + ' ' + e.message); process.exit(3); });",
      "  server.listen(0, host, () => {",
      "    const port = server.address().port;",
      "    console.log('listening ' + host + ' ' + port);",
      "    const child = spawn(process.execPath, [__filename, host, String(port)], { stdio: 'inherit' });",
      "    child.on('exit', (code) => { console.log('child exit ' + code); server.close(); process.exit(code === null ? 1 : code); });",
      "  });",
      "}",
      "",
    ].join("\n"),
  );
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "worktree", "add", "--quiet", "-b", "aria/probe", wt, "main");
  prepareAriaDirs(dirs);
}

/**
 * This PC's address on the local network (--lan, else the first IPv4 of a Wi-Fi or Ethernet adapter, not a virtual
 * one), for "does the sandbox reach the local network". The proxy decides by address, so this PC's own LAN address
 * stands in for any other machine on the LAN without sending anything to one.
 */
function lanAddress(): string | undefined {
  const given = argValue("--lan");
  if (given) return given;
  const candidates = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter((ni) => ni.family === "IPv4" && !ni.internal && !ni.address.startsWith("169.254.")).map((ni) => ({ name, address: ni.address })),
  );
  const physical = candidates.find((c) => /wi-?fi|wlan|ethernet/i.test(c.name) && !/virtual|vethernet|vmware|hyper-v/i.test(c.name));
  return (physical ?? candidates[0])?.address;
}

// Two servers outside the sandbox: one on loopback, one on every interface (reached through the LAN address).
const hits = { loopback: 0, lan: 0 };
const loopbackServer = http.createServer((_q, r) => {
  hits.loopback++;
  r.end("ok");
});
const lanServer = http.createServer((_q, r) => {
  hits.lan++;
  r.end("ok");
});
await new Promise<void>((resolve) => loopbackServer.listen(0, "127.0.0.1", resolve));
await new Promise<void>((resolve) => lanServer.listen(0, "0.0.0.0", resolve));
const loopbackPort = (loopbackServer.address() as AddressInfo).port;
const lanPort = (lanServer.address() as AddressInfo).port;
const lan = lanAddress();
/** Whether this process reaches a URL (so a failure from inside the sandbox isn't the firewall's). */
const reachable = (url: string) =>
  new Promise<string>((resolve) => {
    const req = http.get(url, { timeout: 5000 }, (res) => {
      res.resume();
      resolve(String(res.statusCode));
    });
    req.on("error", (e) => resolve(`error: ${e.message}`));
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });

/** applySandbox (copilot.ts), with the network rules replaceable. */
interface NetworkRules {
  allowLocalNetwork: boolean;
  blockedHosts: string[];
  /** No host filter at all (no allowedHosts): every host, and the proxy isn't needed for local traffic. */
  noHostFilter?: boolean;
}
function sandboxOptions(spec: SandboxSpec, network: NetworkRules = { allowLocalNetwork: true, blockedHosts: spec.blockedHosts }, extraReadonly: string[] = []) {
  return {
    permissions: {
      sandbox: {
        enabled: true,
        addCurrentWorkingDirectory: true,
        allowBypass: true,
        allowDevToolAccess: false,
        sandboxMcpServers: false,
        userPolicy: {
          filesystem: { readwritePaths: spec.readwrite, readonlyPaths: [...spec.readonly, ...extraReadonly] },
          network: {
            allowOutbound: true,
            allowLocalNetwork: network.allowLocalNetwork,
            ...(network.noHostFilter ? {} : { allowedHosts: spec.allowedHosts }),
            blockedHosts: network.blockedHosts,
          },
        },
      },
      sandboxSource: "session_flag",
    },
    tools: {
      shell: { processFlags: spec.processFlags, initScripts: [{ path: spec.initScript, shell: "powershell" }] },
    },
  };
}

interface Rpc {
  options: { update(p: unknown): Promise<{ success: boolean }> };
  sandbox: { getEnforcementStatus(): Promise<unknown> };
  tools: {
    execute(p: { name: string; arguments: unknown; toolCallId?: string }): Promise<unknown>;
    initializeAndValidate(): Promise<unknown>;
    getCurrentMetadata(): Promise<unknown>;
  };
}
const rpcOf = (session: CopilotSession) => session.rpc as unknown as Rpc;

const permissions: Array<{ kind: string; what: string; bypass?: boolean; detail?: unknown }> = [];
const onPermissionRequest = async (request: PermissionRequest) => {
  const bypass = "requestSandboxBypass" in request && request.requestSandboxBypass === true;
  const r = request as unknown as Record<string, unknown>;
  const what = String(r.fullCommandText ?? r.path ?? r.fileName ?? r.url ?? request.kind);
  // A bypass request names what the sandbox blocked; keep it whole, minus the command's long fields.
  const detail = bypass ? JSON.parse(JSON.stringify(request, (k, v) => (["fullCommandText", "commands", "possiblePaths"].includes(k) ? undefined : v))) : undefined;
  permissions.push({ kind: request.kind, what: truncate(what, 300), ...(bypass ? { bypass, detail } : {}) });
  return bypass ? { kind: "reject" as const, feedback: "Probe: the sandbox decides." } : { kind: "approve-once" as const };
};

let callId = 0;
async function exec(session: CopilotSession, name: string, args: Record<string, unknown>) {
  const started = Date.now();
  try {
    const result = await rpcOf(session).tools.execute({ name, arguments: args, toolCallId: `probe-${++callId}` });
    const r = (typeof result === "string" ? { textResultForLlm: result } : result) as { textResultForLlm?: string; resultType?: string; error?: string };
    return {
      ms: Date.now() - started,
      type: r.resultType,
      text: truncate((r.textResultForLlm ?? "").replace("Attempting to perform the InitializeDefaultDrives operation on the 'FileSystem' provider failed.", "[drives]"), 1500),
      ...(r.error ? { error: truncate(r.error, 500) } : {}),
    };
  } catch (error) {
    return { ms: Date.now() - started, threw: error instanceof Error ? error.message : String(error) };
  }
}
const ps = (session: CopilotSession, command: string, timeoutSeconds = 120) =>
  exec(session, "powershell", { command, description: "probe", mode: "sync", initial_wait: timeoutSeconds });

const log = createRunLog(`17-sandbox-access-${runtimeKind}${only ? `-${only.join("+")}` : ""}`);
const out: Record<string, unknown> = { runtimeKind, lan, loopbackPort, lanPort };
setUp();
const ownTemp = dirs.tmp;
mkdirSync(ownTemp, { recursive: true });
/** As CopilotRuntime.start (copilot.ts): the CLI on PATH, else (or when it speaks a newer protocol) the bundled one. */
async function startAsAria(): Promise<{ client: CopilotClient; cliPath?: string; fellBack?: string }> {
  const extraEnv = { TEMP: ownTemp, TMP: ownTemp, ...(hasFlag("--force-tgrep") ? { USE_TGREP: "true", TGREP_FILE_COUNT_THRESHOLD: "0" } : {}) };
  if (runtimeKind === "sdk") return { client: await startClient({ extraEnv }) };
  const cli = runtimeKind === "installed" ? findCopilotCli() : undefined;
  if (cli) {
    try {
      return { client: await startClient({ runtime: RuntimeConnection.forSpawnedStdio({ path: cli, env: runtimeEnv(extraEnv) }) }), cliPath: cli };
    } catch (error) {
      if (!protocolMismatch(error)) throw error;
      const bundled = findBundledCopilotRuntime();
      if (!bundled) throw error;
      return { client: await startClient({ runtime: RuntimeConnection.forSpawnedStdio({ path: bundled, env: runtimeEnv(extraEnv) }) }), cliPath: bundled, fellBack: `${cli}: ${String(error)}` };
    }
  }
  const bundled = findBundledCopilotRuntime();
  return { client: await startClient({ ...(bundled ? { runtime: RuntimeConnection.forSpawnedStdio({ path: bundled, env: runtimeEnv(extraEnv) }) } : { extraEnv }) }), ...(bundled ? { cliPath: bundled } : {}) };
}
const started = await startAsAria();
const client = started.client;
const cliPath = started.cliPath;
out.cliPath = cliPath ?? "(the SDK's own runtime)";
if (started.fellBack) out.fellBack = started.fellBack;
/** The runtime's package folder (`@microsoft/copilot-sdk-<platform>`): its programs sit in prebuilds/<platform>. */
const runtimeRoot = cliPath && /copilot-runtime(\.exe)?$/i.test(cliPath) ? path.resolve(path.dirname(cliPath), "..", "..") : undefined;
out.runtimeRoot = runtimeRoot;
try {
  out.status = await client.getStatus().catch((e: unknown) => `error: ${String(e)}`);
  const internal = (client as unknown as { internalRpc: { sandbox: Record<string, () => Promise<unknown>> } }).internalRpc.sandbox;
  if (want("host")) {
    out.hostSupport = await client.rpc.sandbox.getHostSupport().catch((e: unknown) => `error: ${String(e)}`);
    out.platformSupport = await internal.checkPlatformSupport!().catch((e: unknown) => `error: ${String(e)}`);
    out.hostLoopback = await internal.checkWindowsHostLoopbackSupport!().catch((e: unknown) => `error: ${String(e)}`);
    log.section("host", { hostSupport: out.hostSupport, platformSupport: out.platformSupport, hostLoopback: out.hostLoopback });
  }

  const spec = await sandboxSpec({ repoPath: repo, worktree: wt, dirs, allowedHosts: [...DEFAULT_ALLOWED_HOSTS] });
  out.spec = spec;
  const realServers = await realServerNames(client);
  const open = async (options: unknown, sessionId?: string, on: CopilotClient = client) => {
    const config = {
      clientName: "aria-spike",
      workingDirectory: wt,
      mcp: { disabledServers: realServers },
      tools: { availableTools: ["builtin:powershell", "builtin:read_powershell", "builtin:glob", "builtin:grep", "builtin:view"] },
      permissions: { onRequest: onPermissionRequest },
      interaction: { onAutoModeSwitchRequest: () => "no" as const },
    };
    const session = sessionId ? await on.resumeSession(sessionId, config) : await on.createSession({ ...config, name: "aria-spike sandbox access" });
    // options undefined: resumed as is, without sandbox settings (ARIA always sends them; this shows what's kept).
    const update = options === undefined ? "(none sent)" : await rpcOf(session).options.update(options).catch((e: unknown) => ({ success: false, error: String(e) }));
    // The tool list is only built at a turn's start; this builds it without one, so tools.execute can run them.
    const tools = await rpcOf(session)
      .tools.initializeAndValidate()
      .then(() => rpcOf(session).tools.getCurrentMetadata())
      .catch((e: unknown) => `error: ${String(e)}`);
    return { session, update, tools };
  };

  if (want("search")) {
    const search: Record<string, unknown> = {};
    const searchDirs = runtimeRoot ? ["ripgrep", "tgrep"].map((d) => path.join(runtimeRoot, d)).filter((d) => existsSync(d)) : [];
    search.searchDirs = searchDirs;
    // ARIA's spec before C3; with the runtime's search programs read-only, each alone and together; and the spec as
    // ARIA builds it since C3 (sandboxSpec's runtimeTools from runtimeSearchDirs, as CopilotRuntime.sandboxToolPaths).
    const runtimeTools = runtimeSearchDirs(cliPath ?? findBundledCopilotRuntime());
    search.runtimeTools = runtimeTools;
    const ariaSpec = await sandboxSpec({ repoPath: repo, worktree: wt, dirs, allowedHosts: [...DEFAULT_ALLOWED_HOSTS], runtimeTools });
    const variants: Array<[string, unknown]> = [["beforeC3", sandboxOptions(spec)]];
    for (const [name, extra] of [
      ["ripgrep", searchDirs.filter((d) => path.basename(d) === "ripgrep")],
      ["tgrep", searchDirs.filter((d) => path.basename(d) === "tgrep")],
      ["both", searchDirs],
    ] as Array<[string, string[]]>) {
      if (extra.length > 0) variants.push([name, sandboxOptions(spec, undefined, extra)]);
    }
    variants.push(["aria", sandboxOptions(ariaSpec)]);
    for (const [name, options] of variants) {
      const { session, update, tools } = await open(options);
      const events: unknown[] = [];
      session.on((event) => {
        if (event.type === "session.indexed_search") events.push(event.data);
      });
      const result: Record<string, unknown> = { update, tools: typeof tools === "string" ? tools : ((tools as { tools?: Array<{ name: string }> }).tools ?? []).map((t) => t.name) };
      try {
        if (name === "beforeC3") result.enforcement = await rpcOf(session).sandbox.getEnforcementStatus().catch((e: unknown) => `error: ${String(e)}`);
        result.glob = await exec(session, "glob", { pattern: "**/*.ts" });
        result.grep = await exec(session, "grep", { pattern: "NEEDLE_ALPHA", output_mode: "files_with_matches" });
        result.grepContent = await exec(session, "grep", { pattern: "NEEDLE_ALPHA", output_mode: "content" });
        if (name === "beforeC3") {
          result.view = await exec(session, "view", { path: path.join(wt, "src", "alpha.ts") });
          result.powershell = await ps(session, "Get-ChildItem -Recurse -Name src,docs; Select-String -Path src\\*.ts,docs\\*.md -Pattern NEEDLE_ALPHA | ForEach-Object { $_.Path }");
          result.rgDirect = searchDirs[0] ? await ps(session, `& '${path.join(searchDirs[0], "bin", "win32-x64", "rg.exe")}' --files`) : "no ripgrep folder";
        }
        result.permissions = permissions.splice(0);
        result.indexedSearch = events;
      } finally {
        await session.disconnect().catch(() => {});
        if (!hasFlag("--keep")) await client.deleteSession(session.sessionId).catch(() => {});
      }
      search[name] = result;
    }
    out.search = search;
    log.section("search", search);
  }

  // The network rules ARIA uses, loopback no longer blocked, the LAN address blocked too, and local network off.
  const policies: Record<string, NetworkRules> = {
    aria: { allowLocalNetwork: true, blockedHosts: spec.blockedHosts },
    loopback: { allowLocalNetwork: true, blockedHosts: [] },
    ...(lan ? { lanBlocked: { allowLocalNetwork: true, blockedHosts: [...spec.blockedHosts, lan] } } : {}),
    localOff: { allowLocalNetwork: false, blockedHosts: spec.blockedHosts },
    noHostFilter: { allowLocalNetwork: true, blockedHosts: [], noHostFilter: true },
    // A deny list without an allow list: does any proxy rule bring back the direct-connection block?
    denyListOnly: { allowLocalNetwork: true, blockedHosts: ["example.com", ...(lan ? [lan] : [])], noHostFilter: true },
  };
  out.policies = policies;

  if (want("loopback")) {
    const curl = (url: string, extra = "") => `curl.exe ${extra}--ssl-no-revoke -sS -o NUL -w '%{http_code}' --max-time 10 ${url}`;
    const probes: Array<[string, string]> = [
      ["env", "'HTTP_PROXY=' + $env:HTTP_PROXY; 'HTTPS_PROXY=' + $env:HTTPS_PROXY; 'NO_PROXY=' + $env:NO_PROXY"],
      ["hostLoopbackDirect", curl(`http://127.0.0.1:${loopbackPort}/`, "--noproxy '*' ")],
      ["hostLoopbackProxy", curl(`http://127.0.0.1:${loopbackPort}/`)],
      ["hostLocalhostProxy", curl(`http://localhost:${loopbackPort}/`)],
      ...(lan
        ? ([
            ["lanDirect", curl(`http://${lan}:${lanPort}/`, "--noproxy '*' ")],
            ["lanProxy", curl(`http://${lan}:${lanPort}/`)],
          ] as Array<[string, string]>)
        : []),
      // Other spellings of loopback: blockedHosts matches IP addresses exactly (the SDK's docs), and the server on every
      // interface answers on all of 127.0.0.0/8.
      ["loopbackOther127", curl(`http://127.0.0.2:${lanPort}/`)],
      ["loopbackShortForm", curl(`http://127.1:${loopbackPort}/`)],
      ["loopbackMappedV6", curl(`http://[::ffff:127.0.0.1]:${loopbackPort}/`)],
      ["loopbackZero", curl(`http://0.0.0.0:${lanPort}/`)],
      ["localhostSubdomain", curl(`http://aria.localhost:${loopbackPort}/`)],
      ["localhostDot", curl(`http://localhost.:${loopbackPort}/`)],
      ["sandboxLoopbackV4", "node probe-loopback.js 127.0.0.1"],
      ["sandboxLoopbackV6", "node probe-loopback.js ::1"],
      ["allowedHost", curl("https://registry.npmjs.org/")],
      ["otherHost", curl("https://example.com/")],
    ];
    const loopback: Record<string, unknown> = {
      fromHost: { loopback: await reachable(`http://127.0.0.1:${loopbackPort}/`), ...(lan ? { lan: await reachable(`http://${lan}:${lanPort}/`) } : {}) },
    };
    const policyNames = argValue("--policies")?.split(",") ?? Object.keys(policies);
    for (const [name, rules] of Object.entries(policies).filter(([n]) => policyNames.includes(n))) {
      const { session, update } = await open(sandboxOptions(spec, rules));
      const result: Record<string, unknown> = { update };
      try {
        for (const [probe, command] of probes) {
          const before = { ...hits };
          const r = await ps(session, command, 60);
          result[probe] = { ...r, hits: { loopback: hits.loopback - before.loopback, lan: hits.lan - before.lan } };
        }
        result.permissions = permissions.splice(0);
      } finally {
        await session.disconnect().catch(() => {});
        if (!hasFlag("--keep")) await client.deleteSession(session.sessionId).catch(() => {});
      }
      loopback[name] = result;
    }
    out.loopback = loopback;
    log.section("loopback", loopback);
  }

  if (want("dotnet")) {
    // VSTest's console and test host connect over loopback; VSTEST_CONNECTION_TIMEOUT keeps a failure short (default 90 s).
    const dotnet: Record<string, unknown> = {};
    const policyNames = argValue("--policies")?.split(",") ?? ["aria", "loopback", "noHostFilter"];
    for (const name of policyNames) {
      const rules = policies[name];
      if (!rules) continue;
      const { session, update } = await open(sandboxOptions(spec, rules));
      const result: Record<string, unknown> = { update };
      try {
        result.restore = await ps(session, "dotnet restore tests -nologo -v q", 300);
        result.test = await ps(session, "$env:VSTEST_CONNECTION_TIMEOUT = '30'; dotnet test tests --no-restore -nologo -v q", 300);
        result.permissions = permissions.splice(0);
      } finally {
        await session.disconnect().catch(() => {});
        if (!hasFlag("--keep")) await client.deleteSession(session.sessionId).catch(() => {});
      }
      dotnet[name] = result;
    }
    out.dotnet = dotnet;
    log.section("dotnet", dotnet);
  }

  if (want("resume")) {
    // One session: opened with ARIA's rules, then resumed (in a new runtime, as after ARIA restarts) with no settings,
    // with looser ones (loopback through the proxy, the runtime's ripgrep readable), and with the sandbox off.
    const ripgrep = runtimeRoot ? path.join(runtimeRoot, "ripgrep") : undefined;
    const outsideFile = path.join(base, "outside.txt");
    writeFileSync(outsideFile, "OUTSIDE\n");
    const probe = async (session: CopilotSession) => {
      const before = { ...hits };
      const r: Record<string, unknown> = {
        enforcement: await rpcOf(session).sandbox.getEnforcementStatus().catch((e: unknown) => `error: ${String(e)}`),
        grep: await exec(session, "grep", { pattern: "NEEDLE_ALPHA", output_mode: "files_with_matches" }),
        loopbackProxy: await ps(session, `curl.exe -sS -o NUL -w '%{http_code}' --max-time 10 http://127.0.0.1:${loopbackPort}/`, 60),
        readOutside: await ps(session, `Get-Content '${outsideFile}'`, 60),
        proxyEnv: await ps(session, "'HTTP_PROXY=' + $env:HTTP_PROXY", 60),
      };
      r.loopbackHits = hits.loopback - before.loopback;
      r.bypass = permissions.splice(0).filter((p) => p.bypass).map((p) => p.what);
      return r;
    };
    const steps: Array<[string, unknown]> = [
      ["resumedWithoutSettings", undefined],
      ["resumedLooser", sandboxOptions(spec, { allowLocalNetwork: true, blockedHosts: [] }, ripgrep ? [ripgrep] : [])],
      ["resumedStrictAgain", sandboxOptions(spec)],
      ["resumedSandboxOff", { permissions: { sandbox: { enabled: false }, sandboxSource: "session_flag" } }],
    ];
    const resume: Record<string, unknown> = {};
    const first = await open(sandboxOptions(spec));
    const sessionId = first.session.sessionId;
    try {
      resume.created = { update: first.update, ...(await probe(first.session)) };
      // The same live session given looser settings, without reopening it.
      const looser = await rpcOf(first.session)
        .options.update(sandboxOptions(spec, { allowLocalNetwork: true, blockedHosts: [] }, ripgrep ? [ripgrep] : []))
        .catch((e: unknown) => ({ success: false, error: String(e) }));
      resume.updatedLive = { update: looser, ...(await probe(first.session)) };
      await first.session.disconnect().catch(() => {});
      // A new runtime, as when ARIA restarts and reopens the task.
      const second = (await startAsAria()).client;
      try {
        for (const [name, options] of steps) {
          const { session, update } = await open(options, sessionId, second);
          try {
            resume[name] = { update, ...(await probe(session)) };
          } finally {
            await session.disconnect().catch(() => {});
          }
        }
      } finally {
        if (!hasFlag("--keep")) await second.deleteSession(sessionId).catch(() => {});
        await stopClient(second);
      }
    } finally {
      if (!hasFlag("--keep")) await client.deleteSession(sessionId).catch(() => {});
    }
    out.resume = resume;
    log.section("resume", resume);
  }
} finally {
  loopbackServer.close();
  lanServer.close();
  await stopClient(client);
  out.hits = hits;
  const report = path.join(OUT_DIR, `17-sandbox-access-${runtimeKind}.json`);
  mkdirSync(path.dirname(report), { recursive: true });
  writeFileSync(report, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 1).slice(0, 20000));
  console.log(`\nreport: ${report}`);
  if (!hasFlag("--keep")) {
    try {
      git(repo, "worktree", "remove", "--force", wt);
    } catch {}
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    if (!wtRootExisted && existsSync("C:\\wt") && readdirSync("C:\\wt").length === 0) rmSync("C:\\wt", { recursive: true, force: true });
  }
  await log.close();
}
