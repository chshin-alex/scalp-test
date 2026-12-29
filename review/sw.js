"use strict";

const casePattern = /^[0-9a-f-]{36}$/;
const testPattern = /^[A-Za-z0-9_-]{43}$/;

// Only the empty, public doctor UI. Never add requests, URLs with case IDs,
// patient records, API responses, JPEGs, the shared login page or form values.
const build = "__CLINIC_BUILD__";
const cachePrefix = "leshine-doctor-ui-";
const cacheName = cachePrefix + build;
const pages = new Set(["/doctor", "/doctor/completed", "/doctor/mobile-settings"]);
const resources = new Set(["/styles.css","/review/review.css","/review/client.js",
  "/review/doctor.js","/review/shared.js","/review/mobile-setup.js",
  "/review/manifest.webmanifest","/assets/crm-192.png","/assets/crm-512.png"]);

async function installShell() {
  if (typeof caches === "undefined" || !/^[a-f0-9]{24}$/.test(build)) return;
  const cache = await caches.open(cacheName);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const files = await Promise.all([...pages,...resources].map(async path => {
      const response = await fetch(path,{credentials:"omit",cache:"no-store",redirect:"error",signal:controller.signal});
      if (response.status !== 200 || response.headers.get("X-Leshine-Version") !== build) throw Error("Release changed");
      // Consume bodies as they arrive. Waiting for every header first can stall
      // a mobile HTTP/1.1 pool whose connection slots all have unread bodies.
      const body = pages.has(path)
        ? (await response.text()).replace("<html ", '<html data-clinic-release="'+build+'" ')
        : await response.arrayBuffer();
      const headers = new Headers(response.headers);
      headers.delete("Content-Length");
      headers.delete("Content-Encoding");
      return [path,new Response(body,{headers})];
    }));
    await Promise.all(files.map(([path,res]) => cache.put(path,res)));
  } finally { clearTimeout(timeout); }
}
let recovery;
async function ensureShell() {
  if (!("caches" in self)) return;
  const keys = await (await caches.open(cacheName)).keys();
  if (keys.length !== pages.size + resources.size) await installShell();
}
self.addEventListener("install", event => event.waitUntil((async () => {
  try { await installShell(); }
  catch {
    // Preserve the last working shell across a transient tunnel failure.
    if (self.registration.active) throw Error("Waiting for hospital network");
    // A device without storage can still run online and receive notifications.
  }
  await self.skipWaiting();
})()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  try {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n.startsWith(cachePrefix) && n !== cacheName).map(n => caches.delete(n)));
  } catch {}
  await self.clients.claim();
})()));
self.addEventListener("message", e => {
  if (e.data === "doctor-ui-version") e.ports[0]?.postMessage(build);
  if (e.data === "doctor-ui-ready") {
    if (!recovery) recovery = ensureShell().catch(() => {}).finally(() => { recovery = null; });
    e.waitUntil(recovery);
  }
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const page = request.mode === "navigate" && pages.has(url.pathname);
  const resource = url.search === "?doctor-ui" && resources.has(url.pathname);
  if (!page && !resource) return;
  event.respondWith((async () => {
    try {
      const cached = await caches.match(url.pathname,{cacheName});
      if (cached) return cached;
    } catch {}
    return fetch(request);
  })());
});

self.addEventListener("push", (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  const { caseId, mobileTest, receipt } = payload || {};
  if (testPattern.test(mobileTest)) {
    event.waitUntil(self.registration.showNotification("르샤인 CRM · 테스트 알림", {
      body: "알림을 열고 수신을 확인해주세요.",
      icon: "/assets/crm-192.png",
      lang: "ko",
      tag: "scalp-mobile-test",
      data: { mobileTest }
    }));
    return;
  }
  if (!casePattern.test(caseId)) return;
  const actions = [
    { action: "diagnosis", title: "진단 확인" },
    { action: "patient", title: "환자 확인" }
  ].slice(0, Number.isInteger(Notification.maxActions) ? Notification.maxActions : 2);
  event.waitUntil(self.registration.showNotification("르샤인 CRM", {
    body: "새 두피 진단 확인 요청이 있습니다.",
    icon: "/assets/crm-192.png",
    lang: "ko",
    tag: `scalp-review-${caseId}`,
    data: { caseId, receipt: testPattern.test(receipt) ? receipt : null },
    actions
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { caseId, mobileTest, receipt } = event.notification.data || {};
  if (testPattern.test(mobileTest)) {
    event.waitUntil(self.clients.openWindow(`/doctor/mobile-settings?${new URLSearchParams({ mobileTest })}`));
    return;
  }
  if (!casePattern.test(caseId)) return;
  const search = new URLSearchParams({ case: caseId });
  if (["diagnosis", "patient"].includes(event.action)) search.set("path", event.action);
  // Keep the single-use receipt out of HTTP navigation URLs and referrers.
  const fragment = testPattern.test(receipt) ? "#push=" + receipt : "";
  event.waitUntil(self.clients.openWindow(`/doctor?${search}${fragment}`));
});
