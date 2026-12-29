(() => {
  "use strict";

  for (const name of ["dragstart","contextmenu"]) document.addEventListener(name, event => {
    if (event.target.closest("img")) event.preventDefault();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted && !document.body.classList.contains("doctor-page")) location.reload();
  });
  const $ = (id) => document.getElementById(id);
  const dateFormat = new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul"
  });
  const formatTime = (value) => dateFormat.format(new Date(value));
  const labels = { requested: "확인 요청 중", reviewing: "원장님 진료 중", complete: "원장님 진단 완료" };

  const role = location.pathname.startsWith("/doctor") || document.body.classList.contains("doctor-page") ? "doctor" : "counselor";
  function roleUrl(path, workspace = role) {
    const url = new URL(path, location.origin);
    url.searchParams.set("role", workspace);
    return url;
  }

  let requestsInFlight = 0;
  async function request(...args) {
    requestsInFlight++;
    try { return await sendRequest(...args); }
    finally { requestsInFlight--; }
  }

  const reads = new Map();
  const waiting = new Set();
  function connectionStatus(task, visible) {
    if (visible) waiting.add(task);
    else waiting.delete(task);
    let banner = $("clinicConnection");
    if (!waiting.size) { if (banner) banner.hidden = true; return; }
    if (!banner) {
      banner = document.createElement("aside");
      banner.id = "clinicConnection";
      banner.setAttribute("role","status");
      const label = document.createElement("span");
      label.textContent = "병원 서버에 다시 연결하고 있습니다. NetBird가 연결되면 자동으로 열립니다.";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "지금 다시 연결";
      retry.addEventListener("click", wakeReads);
      banner.append(label, retry);
      document.body.prepend(banner);
    }
    banner.hidden = false;
  }
  // VPN changes can strand a socket without an offline event. Interrupt only reads.
  function wakeReads() {
    if (document.hidden) return;
    for (const task of reads.values()) task.wake?.();
    window.dispatchEvent(new Event("clinic-resume"));
  }
  function cancelReads() {
    for (const task of reads.values()) {
      task.stopped = true;
      task.wake?.();
    }
    reads.clear();
  }
  window.addEventListener("online", wakeReads);
  document.addEventListener("visibilitychange", wakeReads);
  window.addEventListener("pageshow", e => { if (e.persisted) wakeReads(); });
  window.addEventListener("scalp-session-expired", cancelReads);

  async function doFetch(url, payload, method, workspace, signal) {
    const response = await fetch(roleUrl(url, workspace), {
      cache: "no-store", signal,
      method,
      ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } })
    });
    if ([502,503,504].includes(response.status)) throw new TypeError("서버에 연결할 수 없습니다.");
    const value = await response.json();
    if (!response.ok) {
      const error = new Error(value.error || "다시 시도해주세요.");
      error.status = response.status;
      throw error;
    }
    return value;
  }

  async function readAcrossReconnect(url, task) {
    let attempts = 0;
    const bannerDelay = setTimeout(() => connectionStatus(task,true), 1100);
    try {
      while (!task.stopped) {
        const controller = new AbortController();
        let interrupted = false;
        task.wake = () => { interrupted = true; controller.abort(); };
        const timeout = setTimeout(() => controller.abort(), attempts < 2 ? 3400 : 6000);
        try {
          return await doFetch(url, undefined, "GET", "doctor", controller.signal);
        } catch (error) {
          if (task.stopped || error.status || !(error instanceof TypeError || error.name === "AbortError" || controller.signal.aborted)) throw error;
          if (interrupted && !document.hidden) continue;
        } finally {
          clearTimeout(timeout);
          task.wake = null;
        }
        connectionStatus(task,true);
        attempts++;
        await new Promise(resolve => {
          const timer = setTimeout(resolve, document.hidden ? 30000 : Math.min(2000, attempts * 350));
          task.wake = () => { clearTimeout(timer); resolve(); };
        });
      }
      throw new DOMException("취소됨","AbortError");
    } finally {
      clearTimeout(bannerDelay);
      connectionStatus(task,false);
      if (reads.get(url) === task) reads.delete(url);
    }
  }

  async function sendRequest(url, payload, method = payload === undefined ? "GET" : "POST", workspace = role) {
    if (workspace !== "doctor") return doFetch(url,payload,method,workspace);
    if (method === "GET" && /^\/api\/(?:session|cases|mobile-setup)(?:\?|$)/.test(url)) {
      if (reads.has(url)) return reads.get(url).promise;
      const task = {};
      reads.set(url,task);
      task.promise = readAcrossReconnect(url,task);
      return task.promise;
    }
    // Never replay logins, opening a chart, confirmation, or notification requests.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try { return await doFetch(url,payload,method,workspace,controller.signal); }
    catch (error) {
      if (error.status || !(controller.signal.aborted || error instanceof TypeError)) throw error;
      throw new Error(url.endsWith("/confirm") && url.startsWith("/api/cases/")
        ? "전송 결과를 확인할 수 없습니다. 다시 확정하기 전에 완료된 진료를 확인하세요."
        : "연결을 확인할 수 없습니다. NetBird 연결과 처리 결과를 확인하세요.");
    } finally { clearTimeout(timer); }
  }

  const asApp = () => navigator.standalone === true || window.matchMedia?.("(display-mode: standalone)")?.matches === true;

  function prepareDoctorInstall(form, destination) {
    const links = [];
    if (form) {
      // Safari may offer installation while the doctor is still on the shared login page.
      for (const [rel, href] of [["manifest", "/review/manifest.webmanifest"], ["apple-touch-icon", "/assets/crm-192.png"]]) {
        const link = document.createElement("link");
        link.rel = rel;
        link.href = href;
        document.head.append(link);
        links.push(link);
      }
    }
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const safari = /Version\/.*Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|KAKAOTALK/i.test(ua);
    const inbox = destination.pathname === "/doctor" && !destination.searchParams.has("case");
    let tip = $("doctorInstallTip");
    if (ios && safari && inbox && !asApp()) {
      if (form) {
        tip = document.createElement("aside");
        tip.id = "doctorInstallTip";
        tip.setAttribute("aria-labelledby", "doctorInstallTitle");
        form.after(tip);
      }
      const title = document.createElement("strong");
      title.id = "doctorInstallTitle";
      title.textContent = "아이폰에서 진단 알림 받기";
      const steps = document.createElement("ol");
      for (const instruction of [
        "Safari에서 공유 → 홈 화면에 추가 → 웹 앱으로 열기 → 추가를 선택하세요.",
        "홈 화면의 ‘르샤인 CRM’ 아이콘을 열고 원장님 계정으로 로그인하세요.",
        "‘모바일 알림 설정’에서 알림을 켜고 테스트 알림을 확인하세요."
      ]) {
        const item = document.createElement("li");
        item.textContent = instruction;
        steps.append(item);
      }
      tip.replaceChildren(title, steps);
      tip.hidden = false;
    }
    return () => {
      for (const link of links) link.remove();
      if (form) tip?.remove();
    };
  }

  async function mountAccount(role, open, close) {
    if (location.protocol === "file:") return;
    const params = new URLSearchParams(location.search);
    const form = $("loginForm");
    const accountName = $("accountName");
    const modeBadge = $("modeBadge");
    const next = params.get("next");
    // Allow the shared login screen to resume a relative doctor link only.
    const doctorDestination = /^\/doctor(?:\/mobile-settings|\/completed)?\/?(?:\?[^#]*)?$/.test(next || "") ? next : "/doctor";
    const doctorLogin = form && next === doctorDestination;
    const clearInstall = doctorLogin || (!form && location.pathname === "/doctor")
      ? prepareDoctorInstall(form, new URL(doctorLogin ? next : location.href, location.origin)) : null;
    const loginUrl = new URL("/", location.origin);
    if (!form) loginUrl.searchParams.set("next", location.pathname + location.search);
    const receipt = /^#push=[\w-]{43}$/.test(location.hash) ? location.hash : "";
    const doctorTarget = doctorDestination + (doctorLogin && doctorDestination.startsWith("/doctor?") ? receipt : "");
    if (!form && location.pathname === "/doctor") loginUrl.hash = receipt;
    const signedOutUrl = new URL("/?login=1", location.origin);
    let loggedIn = false;
    let refreshTimer;
    const errorText = $("loginError");
    const submit = form?.querySelector("button[type=submit]");
    const setError = (message) => {
      if (!errorText) return;
      errorText.textContent = message;
      errorText.hidden = !message;
    };
    const showLogin = () => {
      loggedIn = false;
      clearInterval(refreshTimer);
      close();
      if (form) $("accountView").hidden = false;
      $("accountBar").hidden = true;
      if (accountName) accountName.textContent = "";
    };
    const resume = async () => {
      const user = await request("/api/session");
      if (form) $("accountView").hidden = true;
      else $("accountUnavailable").hidden = true;
      $("accountBar").hidden = false;
      if (accountName) accountName.textContent = user.name;
      if (modeBadge) modeBadge.hidden = true;
      loggedIn = true;
      if (!form && role === "doctor" && user.role === "doctor" && location.pathname !== "/doctor/mobile-settings") {
        if (asApp()) request("/api/mobile-setup/app-open", { standalone: true }).catch(() => {});
        // Install the public shell in Safari as well as the standalone app. No permission prompt.
        if (location.protocol === "https:" && "serviceWorker" in navigator)
          navigator.serviceWorker.register("/review/sw.js", { scope:"/", updateViaCache:"none" })
            .then(() => navigator.serviceWorker.ready)
            .then(reg => reg.active?.postMessage("doctor-ui-ready")).catch(() => {});
      }
      clearInterval(refreshTimer);
      refreshTimer = setInterval(async () => {
        try {
          await request("/api/session");
        } catch (error) {
          if (error.status === 401) window.dispatchEvent(new Event("scalp-session-expired"));
        }
      }, 24 * 60 * 60 * 1000);
      await open(user);
    };
    window.addEventListener("scalp-session-expired", () => {
      if (!loggedIn) return;
      showLogin();
      if (form) {
        history.replaceState(null, "", signedOutUrl);
        setError("로그인 시간이 만료되었습니다. 다시 로그인해주세요.");
      } else {
        loginUrl.searchParams.set("next", location.pathname + location.search);
        location.replace(loginUrl);
      }
    });
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      setError("");
      try {
        const user = await request("/api/session", {
          id: $("loginId").value,
          password: $("loginPassword").value
        });
        form.reset();
        if (user.role === "doctor") {
          location.replace(doctorTarget);
          return;
        }
        clearInstall?.();
        history.replaceState(null, "", "/");
        await resume();
      } catch (error) {
        setError(error.message);
      } finally {
        submit.disabled = false;
      }
    });
    $("logoutButton").addEventListener("click", async () => {
      try {
        await request("/api/logout", {});
        cancelReads();
        location.replace(signedOutUrl);
      } catch (error) {
        if (error.status === 401) location.replace(signedOutUrl);
        else window.alert(error.message);
      }
    });
    if (form && params.has("login") && !next) {
      showLogin();
      return;
    }
    async function forwardDoctor() {
      if (!form) return false;
      try {
        await request("/api/session", undefined, "GET", "doctor");
        location.replace(doctorTarget);
        return true;
      } catch (error) {
        if (error.status !== 401) throw error;
        return false;
      }
    }
    try {
      if (next && form) {
        if (!await forwardDoctor()) showLogin();
        return;
      }
      await resume();
    } catch (error) {
      if (!form) {
        if (error.status === 401) location.replace(loginUrl);
        else {
          showLogin();
          $("returnToLogin").href = loginUrl;
          $("accountUnavailable").hidden = false;
        }
        return;
      }
      if (!next && error.status === 401 && await forwardDoctor().catch(() => false)) return;
      showLogin();
      if (error.status !== 401) setError("CRM 서버에 접속할 수 없습니다.");
    }
  }

  async function encodePhoto(photo) {
    const image = new Image();
    image.src = photo.url;
    await image.decode();
    const ratio = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Re-encode pixels so the original filename, EXIF and location data are excluded.
    let payload = canvas.toDataURL("image/jpeg", .9).split(",")[1];
    if (payload.length > 2_796_204) payload = canvas.toDataURL("image/jpeg", .72).split(",")[1];
    if (!payload || payload.length > 2_796_204) throw new Error("사진 크기를 줄인 뒤 다시 등록해주세요.");
    return payload;
  }

  function reportError(error, output) {
    if (error.status === 401) {
      window.dispatchEvent(new Event("scalp-session-expired"));
      return;
    }
    output.hidden = false;
    output.textContent = error.message || "연결을 확인한 후 다시 시도해주세요.";
  }

  function buildCaseList(container, cases, open, {
    emptyMessage = "접수된 진단 요청이 없습니다.", statusLabels = labels
  } = {}) {
    container.replaceChildren();
    if (!cases.length) {
      container.textContent = emptyMessage;
      return;
    }
    for (const item of cases) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "case-row";
      const name = document.createElement("b");
      name.textContent = formatTime(item.finalStage ? item.confirmedAt : item.createdAt);
      const meta = document.createElement("small");
      meta.textContent = `접수 ${item.ticket} · ${item.finalStage || item.suggestedStage}단계 ${item.finalStage ? "확정" : "제안"}`;
      const status = document.createElement("span");
      status.textContent = statusLabels[item.status];
      status.className = `status-badge ${item.status === "complete" ? "is-confirmed" : "is-pending"}`;
      button.append(name, status, meta);
      button.addEventListener("click", () => open(item.id));
      container.append(button);
    }
  }

  const trackLabels = () => {
    const wrapper = document.createElement("div");
    wrapper.className = "score-labels";
    for (const band of window.ScalpReview.bands) {
      const span = document.createElement("span");
      span.textContent = `${band.label} ${band.min}~${band.max}`;
      wrapper.append(span);
    }
    return wrapper;
  };

  function watchRelease() {
    if (!/^https?:$/.test(location.protocol) || (!$("counselorWorkspace") && !$("doctorWorkspace"))) return;
    const navigation = performance.getEntriesByType?.("navigation")[0];
    let loaded = document.documentElement.dataset.clinicRelease || navigation?.serverTiming?.find(entry => entry.name === "leshine")?.description;
    let checking = false, printing = false, reloading = false, timer;
    let lastInput = Date.now();
    const notice = document.createElement("div");
    notice.className = "release-note";
    notice.setAttribute("role", "status");
    notice.hidden = true;
    document.body.prepend(notice);

    // Allow-list idle screens. Selected photos may live solely in JS memory.
    function idleScreen() {
      if (document.hidden || printing || requestsInFlight || Date.now() - lastInput < 5000 ||
          document.body.classList.contains("print-preview") || $("confirmedReport") ||
          document.querySelector("dialog[open], input:focus, textarea:focus, select:focus, [contenteditable]:focus")) return false;
      if ($("accountView")?.hidden === false) {
        return $("loginId")?.value === "" && $("loginPassword")?.value === "" &&
          $("loginForm").querySelector("button[type=submit]")?.disabled === false;
      }
      if ($("counselorWorkspace")?.hidden === false) return $("homeView").classList.contains("is-visible");
      return $("doctorWorkspace")?.hidden === false && $("caseWorkspace")?.hidden === true &&
        ($("caseInbox")?.hidden === false || $("completedCases")?.hidden === false);
    }
    function schedule(delay) {
      clearTimeout(timer);
      if (!document.hidden && !reloading) timer = setTimeout(check, delay);
    }
    async function workerCurrent(version) {
      if (!document.documentElement.dataset.clinicRelease || !navigator.serviceWorker?.controller) return true;
      const current = await new Promise(resolve => {
        const channel = new MessageChannel();
        const cleanup = value => { clearTimeout(timeout); channel.port1.close(); resolve(value); };
        const timeout = setTimeout(() => cleanup(""), 1200);
        channel.port1.onmessage = event => cleanup(event.data);
        navigator.serviceWorker.controller.postMessage("doctor-ui-version",[channel.port2]);
      });
      if (current === version) return true;
      // Avoid a reload loop while the new service worker is still installing.
      navigator.serviceWorker.getRegistration().then(reg => reg?.update()).catch(() => {});
      return false;
    }
    async function check() {
      if (checking || reloading || document.hidden) return;
      checking = true;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch("/healthz", {
          cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal
        });
        const version = response.headers.get("X-Leshine-Version");
        if (!response.ok || !/^[0-9a-f]{24}$/.test(version)) return;
        const status = await response.json();
        if (status.service !== "leshine-crm" || status.ready !== true) return;
        // Browsers without Navigation Timing use their first healthy sample.
        loaded ||= version;
        notice.hidden = loaded === version;
        if (notice.hidden) return;
        if (idleScreen() && await workerCurrent(version) && idleScreen()) {
          reloading = true;
          location.reload();
          return;
        }
        const target = $("accountView")?.hidden === false ? "로그인 후" :
          role === "doctor" ? "진료 목록으로 돌아오면" : "두피 진단 첫 화면으로 돌아오면";
        const message = "새 버전이 있습니다. " + target + " 자동으로 적용됩니다.";
        if (notice.textContent !== message) notice.textContent = message;
      } catch {
        // A VPN interruption or a server restart is not a release signal.
      } finally {
        clearTimeout(timeout);
        checking = false;
        schedule(notice.hidden ? 60000 : 10000);
      }
    }
    for (const event of ["pointerdown", "keydown", "input", "scroll"]) {
      document.addEventListener(event, () => { lastInput = Date.now(); }, { passive: true, capture: true });
    }
    window.addEventListener("beforeprint", () => { printing = true; });
    window.addEventListener("afterprint", () => { printing = false; schedule(5000); });
    window.addEventListener("online", () => schedule(1500));
    if (role === "doctor" && navigator.serviceWorker?.addEventListener)
      navigator.serviceWorker.addEventListener("controllerchange", () => schedule(5000));
    document.addEventListener("visibilitychange", () => schedule(1000));
    if (role === "doctor") schedule(5200);
    else check();
  }
  window.ReviewClient = { request, roleUrl, mountAccount, encodePhoto, reportError, buildCaseList, formatTime, labels, trackLabels };
  watchRelease();
})();
