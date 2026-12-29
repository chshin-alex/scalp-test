"use strict";
// No browser, live server, account database or patient data is used here.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const client = new vm.Script(read("review/client.js"), { filename: "review/client.js" });
const old = "a".repeat(24), next = "b".repeat(24);
const flush = () => new Promise(resolve => setImmediate(resolve));
const ready = { service: "leshine-crm", ready: true };
const response = (version, data = ready, ok = true) => ({
  ok, headers: { get: key => key === "X-Leshine-Version" ? version : null }, json: async () => data
});

test("server release depends on deployed code and references, not clocks or clinic data", async () => {
  const source = read("server.cjs");
  // Execute only the deployment fingerprint and request handler, with virtual files.
  const start = source.indexOf("const publicFiles =");
  const end = source.indexOf("const server = secure", start);
  assert.ok(start >= 0 && end > start);
  const script = new vm.Script(source.slice(start, end) + "\n({release, handle})");
  const origin = "https://clinic.invalid";
  function deployment(change = "") {
    const readFile = file => Buffer.from(file === change ? "replacement" : "original");
    return script.runInNewContext({
      path: path.posix, createHash, source: "/app", origin, URL, proxy: false, apiPrefix: "/api/",
      fs: { readdirSync: () => ["reference-1.jpg", "unrelated.jpg"], readFileSync: readFile,
        promises: { readFile: async file => readFile(file) } },
      sql: () => ({ get() {} }), send: (res, status, body) => { res.status = status; res.body = body; }
    });
  }
  const { release, handle } = deployment();
  assert.match(release, /^[a-f0-9]{24}$/);
  assert.equal(deployment().release, release);
  assert.equal(deployment("/app/assets/unrelated.jpg").release, release);
  for (const file of ["server.cjs", "index.html", "review/client.js", "review/doctor.js", "assets/reference-1.jpg"]) {
    assert.notEqual(deployment("/app/" + file).release, release, file);
  }
  for (const url of ["/healthz", "/", "/doctor", "/doctor/completed", "/doctor/mobile-settings"]) {
    const headers = {};
    const res = { setHeader(k, v) { headers[k] = v; }, writeHead(code) { this.status = code; }, end() {} };
    await handle({ url, headers: { host: "clinic.invalid" }, method: "GET" }, res);
    assert.equal(res.status, 200);
    assert.equal(headers["Cache-Control"], "no-store");
    if (url === "/healthz") {
      assert.equal(headers["X-Leshine-Version"], release);
      assert.deepEqual({ ...res.body }, ready);
    } else assert.equal(headers["Server-Timing"], 'leshine;desc="' + release + '"');
  }
});

// A tab starts with the indicated navigation version and polls a controllable clock.
async function tab(view = "home", loaded = old) {
  const doctor = ["inbox", "completed", "diagnosis", "mobile"].includes(view);
  const state = { view, now: 0, reloads: 0, focused: false, calls: [], check: () => response(old) };
  const events = new Map(), timers = new Map();
  const listen = (key, fn) => events.set(key, fn);
  state.emit = key => events.get(key)?.({});
  state.tick = async ms => {
    const until = state.now + ms;
    for (;;) {
      const task = [...timers.keys()].sort((a, b) => a.at - b.at)[0];
      if (!task || task.at > until) break;
      state.now = task.at;
      timers.delete(task);
      task.fn();
      await flush();
    }
    state.now = until;
  };
  const body = {
    classList: { contains: key => key === "doctor-page" ? doctor : key === "print-preview" && state.print },
    prepend: node => { state.note = node; }
  };
  const nodes = state.nodes = view === "mobile" ? { mobileSetup: {} } : doctor ? {
    doctorWorkspace: { hidden: false },
    caseWorkspace: { get hidden() { return state.view !== "diagnosis"; } },
    caseInbox: { get hidden() { return state.view !== "inbox"; } },
    completedCases: { get hidden() { return state.view !== "completed"; } }
  } : {
    loginId: { value: "" }, loginPassword: { value: "" },
    loginForm: { querySelector: () => ({ disabled: !!state.submitting }) },
    accountView: { get hidden() { return state.view !== "login"; } },
    counselorWorkspace: { get hidden() { return state.view === "login"; } },
    homeView: { classList: { contains: key => key === "is-visible" && state.view === "home" } }
  };
  const document = state.document = {
    body, hidden: false, getElementById: id => nodes[id] || null, querySelector: () => state.focused,
    createElement: () => ({ setAttribute() {} }), addEventListener: listen
  };
  const window = state.window = { addEventListener: listen };
  client.runInNewContext({
    window, document, URL, AbortController, Date: { now: () => state.now },
    location: { protocol: "https:", origin: "https://clinic.invalid", pathname: doctor ? "/doctor" : "/",
      reload: () => state.reloads++ },
    performance: { getEntriesByType: () => loaded ? [{ serverTiming: [{ name: "leshine", description: loaded }] }] : [] },
    setTimeout(fn, ms) { const task = { fn, at: state.now + ms }; timers.set(task, true); return task; },
    clearTimeout: task => timers.delete(task),
    fetch: async (url, options) => {
      if (url instanceof URL) return state.api();
      state.calls.push({ url, ...options });
      return state.check(options.signal);
    }
  });
  await flush();
  state.update = () => { state.check = () => response(next); };
  return state;
}

test("idle counselor, blank login and doctor lists reload once per change", async () => {
  for (const view of ["home", "login", "inbox", "completed"]) {
    const t = await tab(view);
    await t.tick(60000);
    assert.equal(t.reloads, 0);
    t.update();
    await t.tick(60000);
    assert.equal(t.reloads, 1, view);
    t.emit("online");
    await t.tick(180000);
    assert.equal(t.reloads, 1);
    for (const r of t.calls) {
      assert.equal(r.url, "/healthz");
      assert.equal(r.cache, "no-store");
      assert.equal(r.credentials, "omit");
      assert.equal(r.redirect, "error");
      assert.equal(r.body, undefined);
    }
  }
  const fallback = await tab("home", null);
  fallback.update();
  await fallback.tick(60000);
  assert.equal(fallback.reloads, 1);
});

test("defer until consultation ends and leave mobile notification setup alone", async () => {
  for (const view of ["upload", "analysis", "result", "diagnosis", "mobile"]) {
    const t = await tab(view);
    t.update();
    await t.tick(90000);
    assert.equal(t.reloads, 0, view);
    if (view === "mobile") continue;
    assert.equal(t.note.hidden, false);
    t.view = view === "diagnosis" ? "inbox" : "home";
    await t.tick(10000);
    assert.equal(t.reloads, 1);
  }
});

test("protect login input, print dialogs, and late interaction during the version request", async () => {
  const t = await tab("login");
  let finish;
  t.check = () => new Promise(resolve => { finish = resolve; });
  await t.tick(60000);
  t.emit("input");
  finish(response(next));
  await flush();
  assert.equal(t.reloads, 0);
  t.update();
  for (const field of [t.nodes.loginId, t.nodes.loginPassword]) {
    field.value = "pending";
    await t.tick(10000);
    assert.equal(t.reloads, 0);
    field.value = "";
  }
  for (const key of ["focused", "submitting", "print"]) {
    t[key] = true;
    await t.tick(10000);
    assert.equal(t.reloads, 0);
    t[key] = false;
  }
  t.emit("beforeprint");
  await t.tick(10000);
  assert.equal(t.reloads, 0);
  t.emit("afterprint");
  await t.tick(5000);
  assert.equal(t.reloads, 1);
});

test("a doctor opening a case is protected before the list disappears", async () => {
  const t = await tab("inbox");
  let finish;
  t.api = () => new Promise(resolve => { finish = resolve; });
  const pending = t.window.ReviewClient.request("/api/cases/example/open", {});
  t.update();
  await t.tick(60000);
  assert.equal(t.reloads, 0);
  finish(response(old));
  await pending;
  t.view = "diagnosis";
  await t.tick(10000);
  assert.equal(t.reloads, 0);
  t.view = "inbox";
  await t.tick(10000);
  assert.equal(t.reloads, 1);
});

test("ignore outages, malformed replies, timeouts and hidden tabs, recover when online", async () => {
  const t = await tab();
  for (const check of [
    () => { throw new Error("offline"); }, () => response("broken"), () => response(next, ready, false),
    () => response(next, { ...ready, ready: false }), () => response(next, { ...ready, service: "other" }),
    signal => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("timeout"))))
  ]) {
    t.check = check;
    await t.tick(60000);
    assert.equal(t.reloads, 0);
  }
  await t.tick(8000);
  t.document.hidden = true;
  t.emit("visibilitychange");
  const count = t.calls.length;
  await t.tick(120000);
  assert.equal(t.calls.length, count);
  t.document.hidden = false;
  t.check = () => response(old);
  t.emit("visibilitychange");
  await t.tick(1000);
  assert.equal(t.calls.length, count + 1);
  t.update();
  t.emit("online");
  await t.tick(1500);
  assert.equal(t.reloads, 1);
});
