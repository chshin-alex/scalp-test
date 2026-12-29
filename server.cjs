"use strict";

const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const fs = require("node:fs");
const { randomBytes, scrypt, timingSafeEqual, createHash } = require("node:crypto");
const { promisify } = require("node:util");
const { DatabaseSync } = require("node:sqlite");
const { stages, metrics, completeScores, includesDefaultChartClaim, defaultChartNote, chartLimit,
  parsePatient, patientPreview, maxPhotosPerMetric, parsePhotoGroups } = require("./review/shared.js");
const { sanitizeSubscription, sendPush, generateKeys } = require("./review/push.cjs");

const source = __dirname;
if (process.env.SCALP_MODE !== "clinic" || process.env.LESHINE_MANAGED !== "1" || !process.env.SCALP_DATA_DIR) throw Error("Managed service required");
const base=path.resolve(process.env.SCALP_DATA_DIR);
const data=path.join(base,"photo-v1");
const host = process.env.SCALP_HOST || "127.0.0.1";
const port = Number(process.env.SCALP_PORT || 4181);
const origin = new URL(process.env.SCALP_ORIGIN || `http://127.0.0.1:${port}`).origin;
const secure = origin.startsWith("https:");
const proxy = process.env.SCALP_PROXY === "tailscale";
if (proxy && (host !== "127.0.0.1" || !secure || !new URL(origin).hostname.endsWith(".ts.net") ||
    new URL(origin).port || process.env.SCALP_TLS_CERT || process.env.SCALP_TLS_KEY)) {
  throw new Error("비공개 연결에 사용할 로컬 주소와 Tailscale HTTPS 주소를 확인하세요.");
}
const defaultDoctor = "kwon";
const day = 86_400_000;
const cookieName = req => req.socket.encrypted ? "__Host-leshine" : "leshine_local";
const duration = 400 * day;
const maxPhoto = 2 * 1024 * 1024;
const maxEncodedPhoto = Math.ceil(maxPhoto / 3) * 4;
const maxUpload = metrics.length * maxPhotosPerMetric * maxEncodedPhoto + 16_384;
const maxChart = chartLimit;
const caseIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const apiPrefix = "/api/";
const derive = promisify(scrypt);
const issueToken = () => randomBytes(32).toString("base64url");
const hashToken = (token) => createHash("sha256").update(token).digest("hex");

if (!secure && (!["127.0.0.1", "::1", "localhost"].includes(host) ||
    !["127.0.0.1", "[::1]", "localhost"].includes(new URL(origin).hostname) || origin !== "http://127.0.0.1:"+port || host !== "127.0.0.1")) {
  throw new Error("다른 기기에서 접속하거나 병원 모드를 쓰려면 HTTPS 주소와 인증서가 필요합니다.");
}
if (process.platform !== "win32") process.umask(0o077);
fs.mkdirSync(data, { recursive: true, mode: 0o700 });
const accounts = JSON.parse(fs.readFileSync(path.join(base,"accounts.json"),"utf8")).filter(x=>x.role==="doctor" && x.active);
if (!accounts.some(x=>x.id===defaultDoctor)) throw Error("Missing doctor account");
const slots=require("./slots.cjs")(JSON.parse(fs.readFileSync(path.join(base,"..","netbird.json"),"utf8").replace(/^\uFEFF/,"")));
const staff=require("./staff.cjs")(data,slots.map(x=>x.id));
const activeAccount=id=>accounts.find(x=>x.id===id) || staff.lookup(id);
const journal=require("./activity.cjs")(data);
const vault=require("./photo-store.cjs")(base,data);
const opinionsPath = path.join(base, "stage-opinions.json");
const stageOpinions = fs.existsSync(opinionsPath) ? JSON.parse(fs.readFileSync(opinionsPath, "utf8").replace(/^\uFEFF/, "")) : {};
function registeredOpinion(stage) {
  const opinion = stageOpinions[stage];
  return typeof opinion === "string" ? opinion.trim().slice(0, maxChart) : "";
}
function chartDraft(stage) {
  return registeredOpinion(stage) || defaultChartNote;
}

const pushPath = path.join(base, "push.json");
const vapidSubject = process.env.SCALP_PUSH_CONTACT || "";
if (vapidSubject && !fs.existsSync(pushPath)) {
  fs.writeFileSync(pushPath, JSON.stringify(generateKeys()), { flag: "wx", mode: 0o600 });
}
const vapidDetails = vapidSubject ? {
  subject: vapidSubject,
  ...JSON.parse(fs.readFileSync(pushPath, "utf8"))
} : null;

const db = new DatabaseSync(vault.dbPath);
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS sessions (
    hash TEXT PRIMARY KEY, account TEXT NOT NULL, version INTEGER NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS push_devices (
    endpoint TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,
    subscription TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mobile_contacts (
    doctor TEXT PRIMARY KEY, phone_last4 TEXT NOT NULL,
    endpoint TEXT REFERENCES push_devices(endpoint) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS mobile_tests (
    doctor TEXT PRIMARY KEY, id TEXT NOT NULL, session TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,
    created INTEGER NOT NULL, status TEXT NOT NULL, confirmed INTEGER
  );
  CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY, counselor TEXT NOT NULL, doctor TEXT NOT NULL,
    suggested TEXT NOT NULL, chart_draft TEXT NOT NULL, primary_index INTEGER NOT NULL,
    status TEXT NOT NULL, push_status TEXT NOT NULL, created TEXT NOT NULL,
    opened TEXT, confirmed TEXT, result TEXT, handed_off TEXT
  );
  CREATE TABLE IF NOT EXISTS photos (
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    photo_index INTEGER NOT NULL, image BLOB NOT NULL, PRIMARY KEY(case_id, photo_index)
  );
  CREATE TABLE IF NOT EXISTS push_receipts (
    case_id TEXT PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
    proof TEXT, expires INTEGER NOT NULL, opened_at TEXT
  );
  CREATE TABLE IF NOT EXISTS case_patients (
    case_id TEXT PRIMARY KEY NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    identity BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS case_photo_groups (
    case_id TEXT PRIMARY KEY NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    grouping BLOB NOT NULL
  );
`);
const statements = new Map();
function sql(query) {
  if (!statements.has(query)) statements.set(query, db.prepare(query));
  return statements.get(query);
}

function transaction(write) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = write();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new RequestError(status, message);
}

function send(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

async function jsonBody(req, limit = 16_384) {
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
    fail(415, "지원하지 않는 요청 형식입니다.");
  }
  if (Number(req.headers["content-length"]) > limit) fail(413, "등록할 사진의 크기를 줄여주세요.");
  const chunks = [];
  let size = 0;
  // Leave the connection open long enough to send the size error.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      fail(413, "요청 크기가 너무 큽니다.");
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Use the same response for malformed and unsupported JSON.
  }
  fail(400, "요청 내용을 확인해주세요.");
}

function sessionFor(req, role) {
  if (!["doctor", "counselor"].includes(role)) return null;
  const name = cookieName(req) + "-" + role;
  const token = req.headers.cookie?.split(/;\s*/).find((item) => item.startsWith(name + "="))?.slice(name.length + 1);
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const hash = hashToken(token);
  const row = sql("SELECT account, version, expires FROM sessions WHERE hash = ?").get(hash);
  const account = row && row.expires > Date.now() && activeAccount(row.account);
  return account?.role === role && row.version === (account.version || 0) ? { hash, account, token, expires: row.expires } : null;
}

function cookie(req, role, token, maxAge = duration / 1000) {
  return `${cookieName(req)}-${role}=${token}; Path=/; HttpOnly; SameSite=Strict${req.socket.encrypted ? "; Secure" : ""}; Max-Age=${maxAge}`;
}

const loginAttempts = new Map();
async function login(req, res) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim();
  const peer = proxy && require("node:net").isIP(forwarded) ? forwarded : req.socket.remoteAddress;
  const now = Date.now();
  for (const [key, attempt] of loginAttempts) {
    if (now >= attempt.until) loginAttempts.delete(key);
  }
  const { id, password } = await jsonBody(req, 4096);
  if (typeof id !== "string" || typeof password !== "string" || password.length > 128) {
    fail(400, "계정과 비밀번호를 확인해주세요.");
  }
  const account = activeAccount(id.toLowerCase().trim());
  const attempt = loginAttempts.get(peer) || { failures: 0, pending: 0, until: now + 60_000 };
  if (attempt.failures >= 15 || attempt.pending >= 20) fail(429, "로그인 시도가 많습니다. 잠시 후 다시 시도해주세요.");
  loginAttempts.set(peer, attempt);
  const expected = Buffer.from(account?.passwordHash || "0".repeat(128), "hex");
  attempt.pending++;
  try {
    const supplied = await derive(password, account?.salt || "0".repeat(32), 64);
    if (!timingSafeEqual(expected, supplied) || !account) {
      attempt.failures++;
      fail(401, "계정 또는 비밀번호를 확인해주세요.");
    }
  } finally {
    attempt.pending--;
  }
  if ((activeAccount(account.id)?.version ?? 0) !== (account.version || 0)) fail(401, "다시 로그인하세요.");
  journal(req,account,"login");
  const token = issueToken();
  const previous = sessionFor(req, account.role);
  transaction(() => {
    sql("DELETE FROM sessions WHERE expires <= ?").run(Date.now());
    if (previous) sql("DELETE FROM sessions WHERE hash = ?").run(previous.hash);
    sql("INSERT INTO sessions VALUES (?, ?, ?, ?)").run(hashToken(token), account.id, account.version || 0, Date.now() + duration);
  });
  res.setHeader("Set-Cookie", cookie(req, account.role, token));
  send(res, 200, { role: account.role, name: account.name });
}

function ownedCase(id, account) {
  const item = account.role === "doctor"
    ? sql("SELECT * FROM cases WHERE id = ? AND doctor = ?").get(id, account.id)
    : sql("SELECT * FROM cases WHERE id = ? AND counselor = ?").get(id, account.id);
  if (!item) fail(404, "진단 요청을 찾을 수 없습니다.");
  return item;
}

function patientForCase(id) {
  const row = sql("SELECT identity FROM case_patients WHERE case_id = ?").get(id);
  return row ? vault.openPatient(id, row.identity) : null;
}

function photoGroupsForCase(id) {
  const row = sql("SELECT grouping FROM case_photo_groups WHERE case_id = ?").get(id);
  return row ? vault.openPhotoGroups(id, row.grouping) : null;
}

function publicCase(item, viewer = null) {
  const assigned = accounts.find(({ id }) => id === item.doctor);
  const summary = {
    id: item.id, status: item.status, createdAt: item.created, confirmedAt: item.confirmed,
    suggestedStage: item.suggested, assignedName: assigned?.name,
    ticket: item.id.slice(0,8).toUpperCase(), pushStatus: item.push_status, handedOff: Boolean(item.handed_off)
  };
  if (viewer) {
    if (viewer.role === "counselor" && viewer.id === item.counselor) {
      summary.pushOpenedAt = sql("SELECT opened_at FROM push_receipts WHERE case_id = ?").get(item.id)?.opened_at || null;
      const preview = patientPreview(patientForCase(item.id));
      if (preview) summary.patientPreview = preview;
    }
    summary.chartDraft = item.chart_draft || (item.result ? "" : chartDraft(item.suggested));
    summary.hasOfficialOpinion = Boolean(registeredOpinion(item.suggested)) && registeredOpinion(item.suggested) === summary.chartDraft;
    summary.stageDrafts = Object.fromEntries(stages.map((stage) => [stage, chartDraft(stage)]));
    summary.officialStages = stages.filter((stage) => registeredOpinion(stage));
    summary.openedAt = item.opened;
    summary.result = item.result ? vault.openResult(item) : null;
    summary.primaryIndex = item.primary_index;
    summary.photoCount = sql("SELECT count(*) AS quantity FROM photos WHERE case_id = ?").get(item.id).quantity;
    const groups = photoGroupsForCase(item.id);
    if (groups) summary.photoGroups = groups;
  }
  return summary;
}

async function notifyDoctor(id, doctor) {
  const devices = sql(`SELECT device.endpoint, device.subscription FROM push_devices AS device
    JOIN sessions ON sessions.hash = device.session
    LEFT JOIN mobile_contacts AS contact ON contact.doctor = sessions.account
    WHERE sessions.account = ? AND sessions.expires > ?
      AND (contact.doctor IS NULL OR contact.endpoint = device.endpoint)`).all(doctor, Date.now());
  let status = "unavailable";
  if (vapidDetails && devices.length) {
    // This receipt is never a login credential. Only the assigned doctor can redeem it.
    const receipt = issueToken();
    const now = Date.now();
    sql("DELETE FROM push_receipts WHERE expires < ? AND opened_at IS NULL").run(now);
    sql(`INSERT INTO push_receipts(case_id,proof,expires) VALUES (?,?,?)
         ON CONFLICT(case_id) DO UPDATE SET proof=excluded.proof,expires=excluded.expires
         WHERE opened_at IS NULL`).run(id,hashToken(receipt),now+86400000);
    const responses = await Promise.all(devices.map(async (device) => {
      try {
        await sendPush(JSON.parse(device.subscription), { caseId: id, receipt }, vapidDetails);
        return true;
      } catch (error) {
        if ([404, 410].includes(error.statusCode)) sql("DELETE FROM push_devices WHERE endpoint = ? AND subscription = ?").run(device.endpoint, device.subscription);
        return false;
      }
    }));
    status = responses.includes(true) ? "sent" : "failed";
  }
  sql("UPDATE cases SET push_status = ? WHERE id = ?").run(status, id);
}

async function createCase(req, res, account) {
  const payload = await jsonBody(req, maxUpload);
  if (Object.hasOwn(payload,"sample") || payload.source !== "file-v2") {
    fail(400, "화면을 새로 열고 직접 촬영한 사진을 항목별로 등록해 주세요.");
  }
  const { id, suggestedStage, photos, primaryIndex, assignedDoctor = defaultDoctor } = payload;
  if (typeof id !== "string" || !caseIdPattern.test(id) || !stages.includes(suggestedStage) ||
      !Array.isArray(photos) || !Number.isInteger(primaryIndex) || primaryIndex < 0 || primaryIndex >= photos.length) {
    fail(400, "사진, 대표 사진과 제안 단계를 확인해주세요.");
  }
  const photoGroups = parsePhotoGroups(payload.photoGroups, photos.length);
  if (!photoGroups) fail(400, "민감성(붉음), 각질, 유분 항목마다 사진을 1~3장씩 등록해 주세요.");
  const { patient, error } = parsePatient(payload.patient);
  if (error) fail(400, error);
  if (activeAccount(assignedDoctor)?.role !== "doctor") fail(400, "현재 배정할 수 있는 원장님을 선택해주세요.");
  const existing = sql("SELECT * FROM cases WHERE id = ?").get(id);
  if (existing) {
    if (existing.counselor !== account.id) fail(409, "새 진단 요청으로 다시 시도해주세요.");
    const stored = patientForCase(id);
    // A retry must reference the same pictures, even if an altered gallery uses identical indices.
    if (stored?.name !== patient?.name || stored?.phone !== patient?.phone ||
        existing.doctor !== assignedDoctor || existing.suggested !== suggestedStage ||
        existing.primary_index !== primaryIndex || JSON.stringify(photoGroupsForCase(id)) !== JSON.stringify(photoGroups) ||
        !photos.every((photo, index) => {
          const row = sql("SELECT image FROM photos WHERE case_id = ? AND photo_index = ?").get(id, index);
          return row && vault.openImage(id, index, row.image).toString("base64") === photo;
        })) {
      fail(409, "이미 다른 정보로 저장된 접수 건입니다. 진단 요청 목록을 확인해 주세요.");
    }
    return send(res, 200, publicCase(existing, account));
  }
  const images = photos.map((photo) => {
    if (typeof photo !== "string" || photo.length > maxEncodedPhoto || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo)) {
      fail(400, "전송할 사진 형식을 확인해주세요.");
    }
    const bytes = Buffer.from(photo, "base64");
    if (bytes.length < 4 || bytes.length > maxPhoto || bytes[0] !== 255 || bytes[1] !== 216 ||
        bytes[2] !== 255 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) {
      fail(400, "전송할 사진을 다시 등록해주세요.");
    }
    return bytes;
  });
  const created = new Date().toISOString();
  transaction(() => {
    sql(`INSERT INTO cases (id, counselor, doctor, suggested, chart_draft, primary_index, status, push_status, created)
      VALUES (?, ?, ?, ?, ?, ?, 'requested', 'queued', ?)`)
      .run(id, account.id, assignedDoctor, suggestedStage, chartDraft(suggestedStage), primaryIndex, created);
    if (patient) {
      sql("INSERT INTO case_patients (case_id, identity) VALUES (?, ?)").run(id, vault.patient(id, patient));
    }
    sql("INSERT INTO case_photo_groups (case_id, grouping) VALUES (?, ?)").run(id, vault.photoGroups(id, photoGroups));
    images.forEach((bytes, index) => sql("INSERT INTO photos VALUES (?, ?, ?)").run(id, index, vault.image(id,index,bytes)));
  });
  journal(req,account,"upload",id);
  send(res, 201, publicCase(ownedCase(id, account), account));
  notifyDoctor(id, assignedDoctor).catch(() => {
    sql("UPDATE cases SET push_status = 'failed' WHERE id = ?").run(id);
  });
}

async function confirmCase(req, res, item, account) {
  if (item.status !== "reviewing") fail(409, "진료 중인 건을 열고 다시 확인해주세요.");
  const { route, stage, chart, scores, photoIndices, chartConfirmed } = await jsonBody(req);
  const count = sql("SELECT count(*) AS quantity FROM photos WHERE case_id = ?").get(item.id).quantity;
  const groups = photoGroupsForCase(item.id);
  if (!["diagnosis", "patient"].includes(route) || !stages.includes(stage) ||
      !completeScores(scores) || !photoIndices || !metrics.every(({ key }) =>
        Number.isInteger(photoIndices[key]) && photoIndices[key] >= 0 && photoIndices[key] < count)) {
    fail(400, "최종 단계와 세 항목의 점수·사진을 모두 확인해주세요.");
  }
  if (groups && (Object.keys(photoIndices).length !== metrics.length ||
      !metrics.every(({ key }) => photoIndices[key] === groups[key][0]))) {
    fail(400, "등록된 항목별 대표 사진과 다릅니다. 원장님 화면을 새로 열어 주세요.");
  }

  if (route === "diagnosis" && item.chart_draft && chartDraft(item.suggested) !== item.chart_draft) {
    fail(409, "접수 후 소견 양식이 바뀌었습니다. 환자 확인에서 소견을 검토해 주세요.");
  }
  const text = typeof chart === "string" ? chart.trim() : "";
  if (!text || text.length > maxChart || (route === "diagnosis" && stage !== item.suggested)) {
    fail(400, "최종 단계에 맞는 차트 소견을 입력해주세요.");
  }
  if (includesDefaultChartClaim(text) && chartConfirmed !== true) {
    fail(400, "차트의 진단명과 창상피복재 관련 소견을 확인해주세요.");
  }
  const confirmedAt = new Date().toISOString();
  const result = {
    doctorId: account.id, doctorName: account.name, confirmedAt, route, stage, chart: text,
    scores: Object.fromEntries(metrics.map(({ key }) => [key, scores[key]])),
    photoIndices: Object.fromEntries(metrics.map(({ key }) => [key, photoIndices[key]]))
  };
  const update = sql("UPDATE cases SET status = 'complete', confirmed = ?, result = ? WHERE id = ? AND status = 'reviewing'")
    .run(confirmedAt, vault.result(item.id,result), item.id);
  if (!update.changes) fail(409, "이미 확정된 진단입니다. 요청 목록을 다시 확인해주세요.");
  journal(req,account,"confirm",item.id);
  send(res, 200, publicCase(ownedCase(item.id, account), account));
}

function mobileState(session, testId) {
  const id = session.account.id;
  const contact = sql(`SELECT contact.phone_last4, device.session FROM mobile_contacts AS contact
    LEFT JOIN push_devices AS device ON device.endpoint = contact.endpoint
    LEFT JOIN sessions ON sessions.hash = device.session
    WHERE contact.doctor = ? AND (sessions.account IS NULL OR (sessions.account = contact.doctor AND sessions.expires > ?))`).get(id, Date.now());
  // Keep the saved suffix visible after the selected device's session expires.
  const detail = contact || sql("SELECT phone_last4 FROM mobile_contacts WHERE doctor = ?").get(id);
  const test = contact?.session ? sql("SELECT * FROM mobile_tests WHERE doctor = ? AND session = ?").get(id,contact.session) : null;
  const expired = test && Date.now() - test.created >= 600_000;
  const status = expired && test.status !== "confirmed" && test.status !== "failed" ? "expired" : test?.status;
  return {
    phoneLast4: detail?.phone_last4 || null,
    pushConfigured: Boolean(vapidDetails),
    https: Boolean(session.isTLS),
    mobileUrl: vapidSubject ? `${vapidSubject.replace(/^https:\/\/([a-z0-9-]+\.lancert\.dev)(?=:)/i, "https://go.$1")}/doctor/mobile-settings` : null,
    linked: Boolean(contact?.session),
    thisDevice: contact?.session === session.hash,
    testStatus: status || null,
    confirmedAt: test?.confirmed ? new Date(test.confirmed).toISOString() : null,
    canConfirm: Boolean(testId && test?.id === testId && test.session === session.hash && !expired &&
      contact?.session === session.hash && ["sending", "sent"].includes(test.status))
  };
}

async function mobileApi(req, res, url, session) {
  if (session.account.role !== "doctor") fail(403, "원장 계정으로 로그인해주세요.");
  const id = session.account.id;
  const route = url.pathname;
  if (route === "/api/mobile-setup" && req.method === "GET") {
    return send(res, 200, mobileState(session, url.searchParams.get("test")));
  }
  if (req.method !== "POST") fail(405, "지원하지 않는 요청입니다.");

  if (route === "/api/mobile-setup/app-open") {
    if (!session.isTLS) fail(403,"병원 HTTPS 주소에서 열어주세요.");
    const body = await jsonBody(req, 512);
    if (body?.standalone !== true) fail(400,"홈 화면 앱에서 열어주세요.");
    journal(req,session.account,"app_open");
    return send(res,200,{});
  }

  if (route === "/api/mobile-setup/phone") {
    const { phone } = await jsonBody(req, 1024);
    const digits = typeof phone === "string" ? phone.trim().replace(/[() .-]/g, "").replace(/^\+82/, "0") : "";
    if (!/^010\d{8}$/.test(digits)) fail(400, "010으로 시작하는 휴대폰 번호 11자리를 입력해주세요.");
    transaction(() => {
      sql(`INSERT INTO mobile_contacts (doctor, phone_last4) VALUES (?, ?)
        ON CONFLICT(doctor) DO UPDATE SET phone_last4 = excluded.phone_last4, endpoint = NULL`).run(id, digits.slice(-4));
      sql("DELETE FROM mobile_tests WHERE doctor = ?").run(id);
    });
    return send(res, 200, mobileState(session));
  }
  if (route === "/api/mobile-setup/test") {
    if (!vapidDetails) fail(409, "병원 서버의 Web Push 설정을 확인해주세요.");
    const device = sql(`SELECT device.endpoint, device.subscription, device.session FROM mobile_contacts AS contact
      JOIN push_devices AS device ON device.endpoint = contact.endpoint
      JOIN sessions ON sessions.hash = device.session
      WHERE contact.doctor = ? AND sessions.account = ? AND sessions.expires > ?`).get(id, id, Date.now());
    if (!device) fail(409, "원장 휴대폰에서 먼저 이 기기 알림을 켜주세요.");
    const now = Date.now();
    const last = sql("SELECT created FROM mobile_tests WHERE doctor = ?").get(id);
    if (last && now - last.created < 15_000) fail(429, "잠시 후 다시 테스트 알림을 보내주세요.");
    const testId = issueToken();
    sql(`INSERT INTO mobile_tests VALUES (?, ?, ?, ?, 'sending', NULL)
      ON CONFLICT(doctor) DO UPDATE SET id = excluded.id, session = excluded.session,
      created = excluded.created, status = excluded.status, confirmed = NULL`).run(id, testId, device.session, now);
    try {
      await sendPush(JSON.parse(device.subscription), { mobileTest: testId }, vapidDetails);
      sql("UPDATE mobile_tests SET status = 'sent' WHERE doctor = ? AND id = ? AND status = 'sending'").run(id, testId);
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) {
        sql("DELETE FROM push_devices WHERE endpoint = ? AND session = ?").run(device.endpoint, device.session);
      }
      console.warn("모바일 테스트 푸시 실패", error.statusCode || error.code || error.name);
      sql("UPDATE mobile_tests SET status = 'failed' WHERE doctor = ? AND id = ? AND status = 'sending'").run(id, testId);
    }
    return send(res, 200, mobileState(session));
  }
  if (route === "/api/mobile-setup/confirm") {
    const { testId } = await jsonBody(req, 1024);
    if (typeof testId !== "string" || !/^[\w-]{43}$/.test(testId)) fail(400, "테스트 알림을 열어주세요.");
    if (!mobileState(session, testId).canConfirm) fail(409, "등록한 휴대폰에서 최근 테스트 알림을 다시 열어주세요.");
    sql("UPDATE mobile_tests SET status = 'confirmed', confirmed = ? WHERE doctor = ? AND id = ?").run(Date.now(), id, testId);
    return send(res, 200, mobileState(session));
  }
  fail(404, "요청을 찾을 수 없습니다.");
}

async function api(req, res, url, requestOrigin) {
  const { pathname } = url;
  const method = req.method;
  if (method === "POST" && req.headers.origin !== requestOrigin) fail(403, "허용된 화면에서 다시 시도해주세요.");
  if (pathname === "/api/session" && method === "POST") return login(req, res);
  const session = sessionFor(req, url.searchParams.get("role"));
  if (!session) fail(401, "로그인이 필요합니다.");
  session.isTLS = Boolean(req.socket.encrypted);
  const { account } = session;
  const doctor = account.role === "doctor";

  if (pathname === "/api/session" && method === "GET") {
    if (session.expires - Date.now() < duration - day) {
      sql("UPDATE sessions SET expires = ? WHERE hash = ?").run(Date.now() + duration, session.hash);
      res.setHeader("Set-Cookie", cookie(req, account.role, session.token));
    }

    return send(res, 200, {
      role: account.role, name: account.name,
      pushKey: doctor && session.isTLS ? vapidDetails?.publicKey : null,
      pushRegistered: doctor && Boolean(sql("SELECT 1 FROM push_devices WHERE session = ? LIMIT 1").get(session.hash)),
      ...(doctor ? {} : {
        defaultDoctor,
        doctors: accounts.filter(({ role }) => role === "doctor").map(({ id, name, active }) => ({ id, name, active }))
      })
    });
  }
  if (pathname === "/api/logout" && method === "POST") {
    journal(req,account,"logout");
    sql("DELETE FROM sessions WHERE hash = ?").run(session.hash);
    res.setHeader("Set-Cookie", cookie(req, account.role, "", 0));
    return send(res, 200, {});
  }
  if (pathname === "/api/mobile-setup" || pathname.startsWith("/api/mobile-setup/")) return mobileApi(req, res, url, session);
  if (pathname === "/api/push" && method === "POST") {
    if (!doctor || !vapidDetails) fail(403, "이 계정의 알림을 등록할 수 없습니다.");
    if (!req.socket.encrypted) fail(403, "휴대폰의 HTTPS 원장 화면에서 기기 알림을 연결해주세요.");
    const payload = await jsonBody(req);
    const subscription = sanitizeSubscription(payload);
    const bindMobile = payload.bindMobile === true;
    if (!subscription) fail(400, "지원하는 브라우저에서 알림을 다시 등록해주세요.");
    transaction(() => {
      const prior = sql("SELECT endpoint FROM mobile_contacts WHERE doctor = ?").get(account.id);
      sql("DELETE FROM push_devices WHERE session = ? AND endpoint <> ?").run(session.hash, subscription.endpoint);
      sql("UPDATE mobile_contacts SET endpoint = NULL WHERE endpoint = ? AND doctor <> ?")
        .run(subscription.endpoint, account.id);
      sql(`INSERT INTO push_devices VALUES (?, ?, ?) ON CONFLICT(endpoint)
        DO UPDATE SET session = excluded.session, subscription = excluded.subscription`)
        .run(subscription.endpoint, session.hash, JSON.stringify(subscription));
      if (bindMobile) {
        sql(`INSERT INTO mobile_contacts(doctor,phone_last4,endpoint) VALUES (?,'',?)
             ON CONFLICT(doctor) DO UPDATE SET endpoint=excluded.endpoint`).run(account.id,subscription.endpoint);
        if (prior?.endpoint !== subscription.endpoint) sql("DELETE FROM mobile_tests WHERE doctor = ?").run(account.id);
      }
    });
    return send(res, 200, {});
  }
  if (pathname === "/api/cases") {
    if (method === "POST" && !doctor) return createCase(req, res, account);
    if (method === "GET") {
      const view = url.searchParams.get("view");
      journal(req,account,"list");
      if (doctor && ["pending", "completed"].includes(view)) {
        const completed = view === "completed";
        const order = completed ? "confirmed" : "created";
        const cursor = url.searchParams.get("before");
        const prior = cursor && caseIdPattern.test(cursor) ? ownedCase(cursor, account) : null;
        if (cursor && !prior?.[order]) fail(400, "목록을 새로고침해주세요.");
        const rows = sql(`SELECT * FROM cases WHERE doctor = ? AND confirmed IS ${completed ? "NOT " : ""}NULL
          AND (? IS NULL OR (${order},id) < (?,?)) ORDER BY ${order} DESC,id DESC LIMIT 101`)
          .all(account.id, prior?.[order] ?? null, prior?.[order] ?? null, prior?.id ?? null);
        const page = rows.slice(0, 100);
        return send(res, 200, {
          cases: page.map(row => ({ ...publicCase(row), ...(completed ? { finalStage: vault.openResult(row).stage } : {}) })),
          nextCursor: rows.length > page.length ? page.at(-1).id : null
        });
      }
      const rows = doctor
        ? sql("SELECT * FROM cases WHERE doctor = ? ORDER BY created DESC LIMIT 100").all(account.id)
        : sql("SELECT * FROM cases WHERE counselor = ? ORDER BY created DESC LIMIT 100").all(account.id);
      return send(res, 200, rows.map((row) => publicCase(row)));
    }
  }
  const match = /^\/api\/cases\/([a-f\d-]{36})(?:\/(open|confirm|handoff|notify|photos)(?:\/(\d))?)?$/.exec(pathname);
  if (!match || !caseIdPattern.test(match[1])) fail(404, "요청을 찾을 수 없습니다.");
  const [, id, action, photoIndex] = match;
  const item = ownedCase(id, account);
  if (!action && method === "GET") {
    journal(req,account,"case",id);
    return send(res, 200, publicCase(item, account));
  }
  if (action === "photos" && method === "GET" && photoIndex !== undefined) {
    const picture = sql("SELECT image FROM photos WHERE case_id = ? AND photo_index = ?").get(id, Number(photoIndex));
    if (!picture) fail(404, "진단 사진을 찾을 수 없습니다.");
    const bytes=vault.openImage(id,Number(photoIndex),picture.image);
    journal(req,account,"photo",id,Number(photoIndex)+1);
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": bytes.length, "Cross-Origin-Resource-Policy":"same-origin" });
    return res.end(bytes);
  }
  if (action === "open" && method === "POST" && doctor) {
    if (url.searchParams.get("via") === "push" && session.isTLS) {
      const {receipt} = await jsonBody(req, 512);
      if (typeof receipt === "string" && /^[\w-]{43}$/.test(receipt)) {
        const clicked = sql(`UPDATE push_receipts SET proof = NULL, opened_at = ?
          WHERE case_id = ? AND proof = ? AND expires > ? AND opened_at IS NULL`)
          .run(new Date().toISOString(),id,hashToken(receipt),Date.now());
        if (clicked.changes === 1) journal(req,account,"push_open",id);
      }
    }
    journal(req,account,"open",id);
    sql("UPDATE cases SET status = 'reviewing', opened = ? WHERE id = ? AND status = 'requested'")
      .run(new Date().toISOString(), id);
    return send(res, 200, publicCase(ownedCase(id, account), account));
  }
  if (action === "confirm" && method === "POST" && doctor) return confirmCase(req, res, item, account);
  if (action === "notify" && method === "POST" && !doctor && item.status === "requested") {
    const updated = sql(`UPDATE cases SET push_status = 'queued'
      WHERE id = ? AND status = 'requested' AND push_status IN ('unavailable', 'failed')`).run(id);
    if (!updated.changes) fail(409, "이미 알림을 요청했습니다.");
    send(res, 200, publicCase(ownedCase(id, account), account));
    notifyDoctor(id, item.doctor).catch(() => {
      sql("UPDATE cases SET push_status = 'failed' WHERE id = ?").run(id);
    });
    return;
  }
  if (action === "handoff" && method === "POST" && !doctor && item.status === "complete") {
    journal(req,account,"handoff",id);
    sql("UPDATE cases SET handed_off = ? WHERE id = ? AND handed_off IS NULL").run(new Date().toISOString(), id);
    return send(res, 200, publicCase(ownedCase(id, account), account));
  }
  fail(403, "이 단계에서 실행할 권한이 없습니다.");
}

const publicFiles = new Map([
  ["/", ["index.html", "text/html"]], ["/index.html", ["index.html", "text/html"]],
  ["/doctor/completed", ["doctor.html", "text/html"]],
  ["/doctor/mobile-settings", ["mobile-settings.html", "text/html"]],
  ["/doctor", ["doctor.html", "text/html"]], ["/doctor.html", ["doctor.html", "text/html"]],
  ["/styles.css", ["styles.css", "text/css"]], ["/review/review.css", ["review/review.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]], ["/reference-model.js", ["reference-model.js", "text/javascript"]],
  ["/scalp-classifier.js", ["scalp-classifier.js", "text/javascript"]],
  ["/review/shared.js", ["review/shared.js", "text/javascript"]],
  ["/review/client.js", ["review/client.js", "text/javascript"]], ["/review/doctor.js", ["review/doctor.js", "text/javascript"]],
  ["/review/mobile-setup.js", ["review/mobile-setup.js", "text/javascript"]],
  ["/review/sw.js", ["review/sw.js", "text/javascript"]], ["/review/manifest.webmanifest", ["review/manifest.webmanifest", "application/manifest+json"]]
]);

// Fingerprint this deployment once, independent of paths, clocks and clinic data.
// A service restart with identical application files must not refresh open screens.
function releaseId() {
  const files = new Set([...publicFiles.values()].map(([name]) => name));
  for (const file of ["server.cjs", "photo-store.cjs", "review/push.cjs", "slots.cjs", "staff.cjs", "activity.cjs"]) {
    files.add(file);
  }
  for (const file of fs.readdirSync(path.join(source, "assets"))) {
    if (/^(?:(?:stage|reference)-(?:0|[1-4](?:-plus)?)|(?:healthy|severe)-comparison)\.jpg$|^crm-(?:192|512)\.png$/.test(file)) {
      files.add("assets/" + file);
    }
  }
  const hash = createHash("sha256");
  for (const file of [...files].sort()) {
    const bytes = fs.readFileSync(path.join(source, file));
    hash.update(file + "\0" + bytes.length + "\0").update(bytes);
  }
  return hash.digest("hex").slice(0, 24);
}
const release = releaseId();

async function handle(req, res, requestOrigin = origin) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Leshine-Workflow", "photo-v1");
  res.setHeader("X-Leshine-Consult", "windows-restore-1");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  try {
    if (proxy && (req.headers["tailscale-funnel-request"] || req.socket.remoteAddress !== "127.0.0.1" || req.headers["x-forwarded-proto"] !== "https")) {
      fail(403, "지정된 병원 HTTPS 주소로 접속해주세요.");
    }
    if (req.headers.host !== new URL(requestOrigin).host) fail(403, "실행할 때 안내된 주소로 접속해주세요.");
    const url = new URL(req.url, requestOrigin);
    if (url.pathname === "/healthz" && req.method === "GET") {
      sql("SELECT 1").get();
      res.setHeader("X-Leshine-Version", release);
      return send(res, 200, { service: "leshine-crm", ready: true });
    }
    if (url.pathname.startsWith(apiPrefix)) return await api(req, res, url, requestOrigin);
    if (!["GET", "HEAD"].includes(req.method)) fail(405, "지원하지 않는 요청입니다.");
    let file = publicFiles.get(url.pathname);
    if (url.pathname === "/assets/healthy-comparison.jpg" ||
        url.pathname === "/assets/severe-comparison.jpg" ||
        /^\/assets\/(?:stage|reference)-(?:0|[1-4](?:-plus)?)\.jpg$/.test(url.pathname)) {
      if (!sessionFor(req,"counselor")) fail(401,"상담실 로그인이 필요합니다.");
      res.setHeader("Cross-Origin-Resource-Policy","same-origin");
      file = [url.pathname.slice(1),"image/jpeg"];
    }

    if (/^\/assets\/crm-(?:192|512)\.png$/.test(url.pathname)) file = [url.pathname.slice(1), "image/png"];
    if (!file) fail(404, "페이지를 찾을 수 없습니다.");
    const [filename, type] = file;
    if (type === "text/html") res.setHeader("Server-Timing", 'leshine;desc="' + release + '"');
    let bytes = await fs.promises.readFile(path.join(source, filename));
    res.setHeader("X-Leshine-Version",release);
    if (url.pathname === "/review/sw.js") {
      res.setHeader("Service-Worker-Allowed", "/");
      // A new public bundle also changes the worker bytes, so existing installs update.
      bytes = Buffer.from(bytes.toString("utf8").replace("__CLINIC_BUILD__",release));
    }
    res.writeHead(200, { "Content-Type": `${type}${/^text\/|^application\//.test(type) ? "; charset=utf-8" : ""}`, "Content-Length": bytes.length });
    res.end(req.method === "HEAD" ? undefined : bytes);
  } catch (error) {
    if (res.headersSent) return res.end();
    if (error instanceof RequestError) return send(res, error.status, { error: error.message });
    if (error.code === "ENOENT") return send(res, 404, { error: "파일을 찾을 수 없습니다." });
    console.error("요청 처리 오류", error.code || error.name);
    return send(res, 500, { error: "저장에 실패했습니다. 잠시 후 다시 시도해주세요." });
  }
}

const server = secure && !proxy
  ? https.createServer({
    cert: fs.readFileSync(process.env.SCALP_TLS_CERT),
    key: fs.readFileSync(process.env.SCALP_TLS_KEY)
  }, handle)
  : http.createServer(handle);
server.listen(port, host, () => {
  sql("UPDATE cases SET push_status = 'failed' WHERE push_status = 'queued'").run();
  sql("UPDATE mobile_tests SET status = 'failed' WHERE status = 'sending'").run();
  console.log(`르샤인 두피진단 · ${origin}`);
  console.log(`원장님 화면 · ${origin}/doctor`);
});

module.exports={handle,server};
