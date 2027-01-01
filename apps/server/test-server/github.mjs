/**
 * GitHub's part in an update, for the try (try.mjs): this machine takes github.com for itself, with a certificate it trusts. It has the
 * releases in the folder it's given: `<version>/ARIA-Server-<version>-linux-<arch>.tar.gz`, and with `<version>/other-checksums` in it, a
 * version whose list of checksums says something else.
 */
import { createHash } from "node:crypto";
import console from "node:console";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import https from "node:https";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";

const [folder, certificates] = process.argv.slice(2);
const REPO = "/RobbieDemaegdt/aria/releases/download";
const sums = new Map();
const sum = (file) => {
  // Another file can have come in its place.
  const key = `${file} ${statSync(file).mtimeMs}`;
  if (!sums.has(key)) sums.set(key, createHash("sha256").update(readFileSync(file)).digest("hex"));
  return sums.get(key);
};
const files = (version) => readdirSync(path.join(folder, version)).filter((name) => name.endsWith(".tar.gz"));

const release = (version) => ({
  tag_name: `v${version}`,
  name: `ARIA Preview v${version}`,
  draft: false,
  prerelease: version.includes("-"),
  html_url: `https://github.com/RobbieDemaegdt/aria/releases/tag/v${version}`,
  assets: files(version).map((name) => {
    const file = path.join(folder, version, name);
    return { name, size: statSync(file).size, digest: `sha256:${sum(file)}`, browser_download_url: `https://github.com${REPO}/v${version}/${name}` };
  }),
});

https
  .createServer({ key: readFileSync(path.join(certificates, "key.pem")), cert: readFileSync(path.join(certificates, "cert.pem")) }, (req, res) => {
    const url = new URL(req.url, `https://${req.headers.host}`);
    console.log(`${req.headers.host}${url.pathname}`);
    if (url.host === "api.github.com") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(readdirSync(folder).map(release)));
      return;
    }
    // As GitHub does: what's in a release is somewhere else.
    if (url.host === "github.com" && url.pathname.startsWith(`${REPO}/v`)) {
      res.writeHead(302, { location: `https://release-assets.githubusercontent.com/${url.pathname.slice(REPO.length + 2)}` }).end();
      return;
    }
    const [, version, name] = url.pathname.split("/");
    if (url.host !== "release-assets.githubusercontent.com" || !version || !existsSync(path.join(folder, version))) {
      res.writeHead(404).end();
      return;
    }
    if (name === "SHA256SUMS") {
      const other = existsSync(path.join(folder, version, "other-checksums"));
      res.writeHead(200).end(files(version).map((file) => `${other ? "0".repeat(64) : sum(path.join(folder, version, file))}  ${file}\n`).join(""));
      return;
    }
    const file = path.join(folder, version, name);
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-length": statSync(file).size });
    createReadStream(file).pipe(res);
  })
  .listen(443, "127.0.0.1", () => console.log("ready"));
