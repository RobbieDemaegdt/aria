/** A phone on ARIA's network, in a network namespace of its own: node phone.mjs <address> <what> [json]. It trusts no certificate but the one in /tmp/aria-ca.crt. */
import console from "node:console";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import https from "node:https";
import process from "node:process";
import { URL } from "node:url";

const [address, route, text = "{}", token] = process.argv.slice(2);
const CA = "/tmp/aria-ca.crt";
const url = new URL(route, address);
const headers = { "content-type": "application/json", "x-aria-call": randomUUID(), "x-aria-page": "page-0001", ...(token ? { authorization: `Bearer ${token}` } : {}) };
const get = route === "/";
const req = https.request(url, { method: get ? "GET" : "POST", ...(existsSync(CA) ? { ca: readFileSync(CA) } : {}), headers: get ? {} : headers, timeout: 10_000 }, async (res) => {
  let said = "";
  for await (const chunk of res) said += chunk;
  console.log(get ? JSON.stringify({ status: res.statusCode, aria: said.includes("<title>ARIA") }) : said);
});
req.on("timeout", () => req.destroy(new Error("no answer")));
req.on("error", (error) => {
  console.log(JSON.stringify({ failed: error.code ?? error.message }));
});
req.end(get ? undefined : text);
