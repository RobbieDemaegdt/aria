/**
 * ARIA's page kept on the phone (docs/lan-access-plan.md, D111), so it opens from the home screen at once and can say that the PC
 * doesn't answer, where the browser would show an error of its own. Only the page and its files: never what ARIA knows, which
 * is under /api/ and goes past this. The PC's own page is always tried first, so an updated ARIA is there right away.
 *
 * The browser runs this only once it trusts ARIA's certificate. It isn't bundled: its name has to stay the same.
 */
const CACHE = "aria-page";
/** A PC that sleeps doesn't refuse, it just doesn't answer. */
const WAIT_MS = 2_500;

const kept = () => caches.open(CACHE);

/** Keeps this page with the files it names, and lets go of the last version's. */
async function keep(response) {
  const html = await response.text();
  const cache = await kept();
  const before = await cache.match("/");
  if (before && (await before.text()) === html) return;
  const files = [...new Set(html.match(/assets\/[\w.~-]+/g) ?? [])].map((file) => `/${file}`);
  // The files first: a page without them is worth nothing.
  await cache.addAll(files);
  const headers = new Headers();
  for (const name of ["Content-Type", "Content-Security-Policy"]) if (response.headers.has(name)) headers.set(name, response.headers.get(name));
  await cache.put("/", new Response(html, { headers }));
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/" && !files.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(fetch("/", { cache: "no-store" }).then((response) => (response.ok ? keep(response) : undefined)));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function page(event) {
  const fresh = fetch(event.request);
  // Whatever comes of it, also after the answer was given.
  event.waitUntil(fresh.then((response) => (response.ok ? keep(response.clone()) : undefined)).catch(() => undefined));
  const late = new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  const first = await Promise.race([fresh.catch(() => undefined), late]);
  return first ?? (await (await kept()).match("/")) ?? fresh;
}

/** Their names change with what's in them, so one that's here is right. */
async function file(request) {
  const cache = await kept();
  const have = await cache.match(request);
  if (have) return have;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // With anything after a "?" it's the browser's own business: that's how you see what's wrong with the connection.
  if (request.mode === "navigate" && url.pathname === "/" && !url.search) event.respondWith(page(event));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(file(request));
});
