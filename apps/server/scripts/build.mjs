/**
 * Builds the service as one folder that needs nothing of the server's but a few programs (docs/linux-plan.md, "Installing and updating"):
 * ARIA in two files, the page, Copilot's runtime and a Node of its own, next to install.sh. For the machine it runs on.
 *
 *   node scripts/build.mjs [--version 0.8.0-beta.1] [--tar] [--page <folder>]
 */
import childProcess from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import console from "node:console";
import path from "node:path";
import process from "node:process";
import { rolldown } from "rolldown";

const here = path.resolve(import.meta.dirname, "..");
const repo = path.resolve(here, "../..");
const option = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const fail = (text) => {
  console.error(text);
  process.exit(1);
};

if (process.platform !== "linux") fail("The service is for Linux: build it there.");
if (Number(process.versions.node.split(".")[0]) < 24) fail("The build brings its own Node along, the one it runs on: that has to be 24 or newer.");
const version = option("--version") ?? JSON.parse(readFileSync(path.join(repo, "apps/desktop/package.json"), "utf8")).version;
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(version)) fail(`"${version}" isn't a version.`);

const name = `ARIA-Server-${version}-linux-${process.arch}`;
const out = path.join(here, "dist", name);
rmSync(out, { recursive: true, force: true });
for (const dir of ["bin", "app"]) mkdirSync(path.join(out, dir), { recursive: true });

// The page is the app's: the one your phone gets from a PC too.
const page = option("--page") ?? path.join(repo, "apps/desktop/out/renderer");
if (!option("--page")) childProcess.execFileSync("npm", ["run", "build", "-w", "@aria/desktop"], { cwd: repo, stdio: "inherit" });
if (!existsSync(path.join(page, "web.html"))) fail(`There's no page in ${page}.`);
cpSync(page, path.join(out, "app/web"), { recursive: true });

// Copilot's SDK starts a program from its own folder, so it stays as it is. Everything else is in ARIA's two files.
const bundle = await rolldown({
  input: { service: path.join(here, "src/service-main.ts"), cli: path.join(here, "src/cli-main.ts") },
  platform: "node",
  external: [/^@microsoft\/copilot-sdk/, /^koffi/],
  transform: { define: { ARIA_BUILD: JSON.stringify({ version }) } },
});
await bundle.write({ dir: path.join(out, "app"), format: "esm", entryFileNames: "[name].mjs", chunkFileNames: "[name]-[hash].mjs" });
writeFileSync(path.join(out, "app/package.json"), `${JSON.stringify({ name: "aria-server", version, private: true, type: "module" }, null, 2)}\n`);

const modules = ["@microsoft/copilot-sdk", `@microsoft/copilot-sdk-linux-${process.arch}`, "vscode-jsonrpc", "zod", "lossless-json", "koffi", `@koromix/koffi-linux-${process.arch}`];
const resolveModule = (module) => {
  for (const base of [path.join(repo, "node_modules"), path.join(repo, "node_modules/@microsoft/copilot-sdk/node_modules")]) {
    const candidate = path.join(base, module);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
};
for (const module of modules) {
  const from = resolveModule(module);
  if (!from) fail(`${module} isn't installed: npm ci`);
  // koffi's sources and the programs for other systems are most of it; @microsoft/copilot-sdk's nested node_modules are copied above.
  const root = realpathSync(from);
  const skip = (file) => {
    const rel = path.relative(root, file);
    if (module === "koffi" && /^(?:src|vendor|doc|build)(?:\/|$)/.test(rel)) return true;
    if (module === "@microsoft/copilot-sdk" && /^node_modules(?:\/|$)/.test(rel)) return true;
    return false;
  };
  cpSync(root, path.join(out, "app/node_modules", module), { recursive: true, dereference: true, filter: (file) => !skip(file) });
}

cpSync(realpathSync(process.execPath), path.join(out, "bin/node"));
writeFileSync(
  path.join(out, "bin/aria"),
  `#!/bin/sh
# The aria command. With ARIA's own Node, and nothing of yours that would change how that starts.
here=$(dirname "$(readlink -f "$0")")
unset NODE_OPTIONS NODE_PATH NODE_EXTRA_CA_CERTS
[ -x "$here/node" ] || { echo "That needs sudo: sudo $(basename "$0") $*"; exit 1; }
exec "$here/node" "$here/../app/cli.mjs" "$@"
`,
);
for (const file of ["install.sh", "aria.service", "aria-update.sh", "aria-update.service", "aria-update.path"]) cpSync(path.join(here, "install", file), path.join(out, file));
cpSync(path.join(repo, "LICENSE"), path.join(out, "LICENSE"));
writeFileSync(path.join(out, "VERSION"), `${version}\n`);
for (const file of ["bin/node", "bin/aria", "install.sh"]) chmodSync(path.join(out, file), 0o755);
// Nobody but who installs it changes it.
childProcess.execFileSync("chmod", ["-R", "u+rwX,go+rX,go-w", out]);

if (process.argv.includes("--tar")) childProcess.execFileSync("tar", ["--owner=0", "--group=0", "--numeric-owner", "-czf", `${out}.tar.gz`, "-C", path.dirname(out), name], { stdio: "inherit" });
console.log(out);
