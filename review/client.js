(() => {
  "use strict";

  for (const name of ["dragstart","contextmenu"]) document.addEventListener(name, event => {
    if (event.target.closest("img")) event.preventDefault();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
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

  async function request(url, payload, method = payload === undefined ? "GET" : "POST", workspace = role) {
    const response = await fetch(roleUrl(url, workspace), {
      cache: "no-store",
      method,
      ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } })
    });
    const value = await response.json();
    if (!response.ok) {
      const error = new Error(value.error || "다시 시도해주세요.");
      error.status = response.status;
      throw error;
    }
    return value;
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
    const loginUrl = new URL("/", location.origin);
    if (!form) loginUrl.searchParams.set("next", location.pathname + location.search);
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
          location.replace(doctorDestination);
          return;
        }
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
        location.replace(doctorDestination);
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

  window.ReviewClient = { request, roleUrl, mountAccount, encodePhoto, reportError, buildCaseList, formatTime, labels, trackLabels };
})();
