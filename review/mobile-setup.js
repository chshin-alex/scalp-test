(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const { request, formatTime, mountAccount } = window.ReviewClient;
  const page = $("mobileSetup");
  const errorOutput = $("mobileSetupError");
  const feedback = $("mobileSetupFeedback");
  const phone = $("mobilePhone");
  const enable = $("enablePush");
  const send = $("sendMobileTest");
  const confirm = $("confirmMobileTest");
  const params = new URLSearchParams(location.search);
  const testId = params.get("mobileTest");
  const testQuery = testId ? `?test=${encodeURIComponent(testId)}` : "";
  const asApp = () => navigator.standalone === true || window.matchMedia?.("(display-mode: standalone)")?.matches === true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const supported = () => location.protocol === "https:" && window.isSecureContext &&
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  let account = null;
  let state = {};
  let epoch = 0;
  let working = false;
  let poll;
  let registration;
  let subscriptionFound = false;
  let testFocused = false;
  let refreshing = false;

  function clearMessages() {
    errorOutput.hidden = true;
    errorOutput.textContent = "";
    feedback.textContent = "";
  }

  function showError(error) {
    if (error.status === 401) window.dispatchEvent(new Event("scalp-session-expired"));
    else {
      errorOutput.textContent = error.message || "설정을 확인한 뒤 다시 시도해주세요.";
      errorOutput.hidden = false;
    }
  }

  function render() {
    const needsInstall = ios && !asApp();
    const denied = supported() && Notification.permission === "denied";
    const ready = state.thisDevice && supported() && Notification.permission === "granted" && subscriptionFound && !needsInstall;
    $("mobilePhoneStatus").textContent = state.phoneLast4 ? `등록된 번호 · 끝 ${state.phoneLast4}` : "번호 없이도 알림을 받을 수 있습니다.";
    $("mobileDeviceStatus").textContent = ready ? "이 기기 알림 연결됨"
      : !state.https && state.https !== false ? "연결 확인 중"
      : needsInstall ? "홈 화면 앱에서 설정하세요"
      : state.thisDevice ? "알림 권한과 연결을 확인하세요"
      : state.linked ? "다른 기기에 연결됨" : "알림 연결 전";
    const statuses = {
      sending: "테스트 알림을 보내는 중입니다.",
      sent: "발송 접수 · 수신 확인 대기",
      confirmed: state.confirmedAt ? `수신 확인 완료 · ${formatTime(state.confirmedAt)}` : "",
      failed: "발송에 실패했습니다. 네트워크와 기기 알림 설정을 확인해주세요.",
      expired: "테스트 알림 시간이 만료됐습니다. 다시 보내주세요."
    };
    $("mobileTestStatus").textContent = state.canConfirm ? "테스트 알림을 열었습니다." : statuses[state.testStatus] || "테스트 대기";
    $("mobileTestHeading").textContent = state.canConfirm ? "테스트 알림 수신 확인" : "2. 테스트 알림 확인";
    $("mobileDeviceHeading").textContent = state.canConfirm ? "이 기기 알림 상태" : "1. 이 기기에서 알림 받기";
    $("mobileTestHelp").textContent = state.canConfirm ? "아래 ‘수신 확인’을 눌러 이 기기에서 알림을 받았다고 알려주세요."
      : state.testStatus === "confirmed" ? "이제 진단 요청 알림을 누르면 해당 요청이 열립니다. 앱에서 로그아웃하면 알림 연결이 해제됩니다."
      : testId && !state.thisDevice ? "알림을 등록한 앱에서 같은 원장님 계정으로 열어주세요."
      : "테스트를 보낸 뒤 10분 안에 알림을 눌러 ‘수신 확인’을 선택하세요. 환자 정보는 전송하지 않습니다.";
    $("mobilePhoneHelp").textContent = "기기를 구분할 수 있도록 번호 끝 4자리만 보관합니다. 번호를 다시 등록하면 기기를 다시 연결해야 합니다.";
    $("mobileDeviceHelp").textContent = !state.https ? "휴대폰 연결은 병원 HTTPS 주소에서 사용할 수 있습니다."
      : !state.pushConfigured ? "병원 서버에 Web Push 발송 설정이 필요합니다."
      : needsInstall ? "아이폰 홈 화면에서 ‘르샤인 CRM’을 여세요. 아이콘이 없으면 Safari에서 공유 → 홈 화면에 추가 → 웹 앱으로 열기 → 추가를 선택하세요."
      : !supported() ? "이 브라우저에서는 알림을 사용할 수 없습니다. 아이폰에서는 홈 화면의 앱을 열어주세요."
      : denied ? "기기 설정에서 르샤인 CRM의 알림을 허용한 뒤 앱을 다시 여세요."
      : ready ? "연결을 유지한 채 테스트하세요. 알림에서 요청을 열 때는 NetBird 연결이 필요합니다."
      : state.linked && !state.thisDevice ? "이 기기로 바꾸면 이전 기기에는 새 알림이 가지 않습니다."
      : "‘이 기기 알림 켜기’를 누르고 알림 요청에서 ‘허용’을 선택하세요.";
    $("mobilePhoneForm").querySelector('button[type="submit"]').disabled = working;
    enable.hidden = Boolean(ready || needsInstall || denied);
    enable.disabled = working || !state.https || !state.pushConfigured || !registration || needsInstall || denied;
    enable.textContent = state.linked && !state.thisDevice ? "이 기기로 알림 변경" : "이 기기 알림 켜기";
    send.hidden = Boolean(state.canConfirm);
    send.disabled = working || !state.linked || state.testStatus === "sending" || !state.pushConfigured;
    send.textContent = state.linked && !state.thisDevice ? "등록된 기기로 테스트 알림 보내기" : "테스트 알림 보내기";
    confirm.disabled = working;
    confirm.hidden = !state.canConfirm;
    page.classList.toggle("is-confirming", Boolean(state.canConfirm));
    if (state.canConfirm && !testFocused) {
      testFocused = true;
      confirm.focus();
    }
  }

  async function refresh() {
    if (refreshing || working || !account) return;
    refreshing = true;
    const version = epoch;
    try {
      const value = await request(`/api/mobile-setup${testQuery}`);
      if (version !== epoch || working) return;
      state = value;
      if (location.protocol !== "https:" && value.mobileUrl) $("mobileAddress").value = value.mobileUrl;
      render();
    } finally { refreshing = false; }
  }
  window.addEventListener("clinic-resume", () => refresh().catch(showError));

  async function action(work) {
    if (working) return;
    const version = epoch;
    working = true;
    clearMessages();
    render();
    try {
      const result = await work();
      if (version !== epoch) return;
      state = result;
    } catch (error) {
      if (version === epoch) showError(error);
    } finally {
      if (version === epoch) {
        working = false;
        render();
      }
    }
  }

  $("copyMobileAddress").addEventListener("click", async () => {
    const address = $("mobileAddress");
    address.select();
    try {
      await navigator.clipboard.writeText(address.value);
      feedback.textContent = "원장 접속 주소를 복사했습니다.";
    } catch {
      feedback.textContent = "선택된 주소를 복사해주세요.";
    }
  });

  $("mobilePhoneForm").addEventListener("submit", (event) => {
    event.preventDefault();
    action(async () => {
      if ((state.phoneLast4 || state.linked) && !window.confirm("번호 등록 시 기존 알림 연결과 테스트 기록이 초기화됩니다. 계속할까요?")) return state;
      const result = await request("/api/mobile-setup/phone", { phone: phone.value });
      phone.value = "";
      return result;
    });
  });
  enable.addEventListener("click", () => action(async () => {
    if (!account?.pushKey || !registration) throw new Error("휴대폰 HTTPS 접속과 알림 지원을 확인해주세요.");
    if (Notification.permission === "denied") throw new Error("이 앱의 알림 권한을 허용한 뒤 다시 눌러주세요.");
    if (state.linked && !state.thisDevice && !window.confirm("앞으로 알림을 이 기기에서만 받으시겠습니까?")) return state;
    if (Notification.permission !== "granted" && await Notification.requestPermission() !== "granted")
      throw new Error("알림 허용이 필요합니다. 기기 설정을 확인해주세요.");
    const base64 = account.pushKey.replace(/-/g, "+").replace(/_/g, "/");
    const applicationServerKey = Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    await request("/api/push", { ...subscription.toJSON(), bindMobile: true });
    subscriptionFound = true;
    return request("/api/mobile-setup");
  }));
  send.addEventListener("click", () => action(() => request("/api/mobile-setup/test", {})));
  confirm.addEventListener("click", () => action(async () => {
    const result = await request("/api/mobile-setup/confirm", { testId });
    if (result.testStatus === "confirmed") history.replaceState(null, "", "/doctor/mobile-settings");
    return result;
  }));

  mountAccount("doctor", (user) => {
    const version = ++epoch;
    account = user;
    if (asApp()) request("/api/mobile-setup/app-open", {standalone:true}).catch(() => {});
    if (location.protocol === "https:" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/review/sw.js", { scope: "/", updateViaCache:"none" })
        .then(() => navigator.serviceWorker.ready)
        .then(async (ready) => {
          ready.active?.postMessage("doctor-ui-ready");
          if (!user.pushKey || !supported() || (ios && !asApp())) return;
          const existing = await ready.pushManager.getSubscription();
          if (version !== epoch) return;
          registration = ready;
          subscriptionFound = Boolean(existing);
          render();
        })
        .catch((error) => { if (version === epoch) showError(error); });
    }
    $("mobileAddress").value = new URL("/doctor/mobile-settings", location.href).href;
    $("mobileSetupMode").textContent = `${user.name} · ${asApp() ? "홈 화면 앱" : "웹 브라우저"}`;
    page.hidden = false;
    render();
    refresh().catch(showError);
    clearInterval(poll);
    poll = setInterval(() => {
      if (!document.hidden && !working) refresh().catch(showError);
    }, 2500);
  }, () => {
    epoch++;
    working = false;
    account = null;
    registration = null;
    subscriptionFound = false;
    testFocused = false;
    state = {};
    clearMessages();
    clearInterval(poll);
    phone.value = "";
    page.hidden = true;
  });
})();
