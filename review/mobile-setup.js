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
  const supported = () => location.protocol === "https:" && window.isSecureContext &&
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  let account = null;
  let state = {};
  let epoch = 0;
  let working = false;
  let poll;
  let registration;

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
    $("mobilePhoneStatus").textContent = state.phoneLast4 ? `등록된 번호 · 끝 ${state.phoneLast4}` : "등록 대기";
    $("mobileDeviceStatus").textContent = state.thisDevice ? "이 기기에 연결됨"
      : state.linked ? "다른 기기에 연결됨" : "연결 대기";
    const statuses = {
      sending: "테스트 알림을 보내는 중입니다.",
      sent: "발송 요청이 접수됐습니다. 휴대폰에서 알림을 열어주세요.",
      confirmed: state.confirmedAt ? `수신 확인 완료 · ${formatTime(state.confirmedAt)}` : "",
      failed: "발송에 실패했습니다. 네트워크와 기기 알림 설정을 확인해주세요.",
      expired: "테스트 알림 시간이 만료됐습니다. 다시 보내주세요."
    };
    $("mobileTestStatus").textContent = statuses[state.testStatus] || "테스트 대기";
    $("mobilePhoneHelp").textContent = "기기를 구분할 수 있도록 번호 끝 4자리만 보관합니다. 번호를 다시 등록하면 기기를 다시 연결해야 합니다.";
    $("mobileDeviceHelp").textContent = !state.https ? "휴대폰 연결은 병원 HTTPS 주소에서 사용할 수 있습니다."
      : !state.pushConfigured ? "병원 서버에 Web Push 발송 설정이 필요합니다."
      : !supported() ? "휴대폰에서 이 주소를 열어주세요. iPhone은 홈 화면에 추가한 앱에서 알림을 켜주세요."
      : "휴대폰에서 이 주소를 열고 같은 원장 계정에 로그인해주세요. iPhone은 홈 화면에 추가한 앱에서 알림을 켜주세요.";
    $("mobilePhoneForm").querySelector('button[type="submit"]').disabled = working;
    enable.disabled = working || !state.phoneLast4 || !state.https || !state.pushConfigured || !registration;
    send.disabled = working || !state.linked || state.testStatus === "sending";
    confirm.disabled = working;
    confirm.hidden = !state.canConfirm;
  }

  async function refresh() {
    const version = epoch;
    const value = await request(`/api/mobile-setup${testQuery}`);
    if (version !== epoch || working) return;
    state = value;
    if (value.mobileUrl) $("mobileAddress").value = value.mobileUrl;
    render();
  }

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
      if (state.phoneLast4 && !window.confirm("번호를 다시 등록하면 기존 기기 연결이 해제됩니다. 계속할까요?")) return state;
      const result = await request("/api/mobile-setup/phone", { phone: phone.value });
      phone.value = "";
      return result;
    });
  });
  enable.addEventListener("click", () => action(async () => {
    if (!account?.pushKey || !registration) throw new Error("휴대폰 HTTPS 접속과 알림 지원을 확인해주세요.");
    if (Notification.permission === "denied") throw new Error("이 앱의 알림 권한을 허용한 뒤 다시 눌러주세요.");
    const base64 = account.pushKey.replace(/-/g, "+").replace(/_/g, "/");
    const applicationServerKey = Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    await request("/api/push", { ...subscription.toJSON(), bindMobile: true });
    return request("/api/mobile-setup");
  }));
  send.addEventListener("click", () => action(() => request("/api/mobile-setup/test", {})));
  confirm.addEventListener("click", () => action(() => request("/api/mobile-setup/confirm", { testId })));

  mountAccount("doctor", (user) => {
    const version = ++epoch;
    account = user;
    if (user.pushKey && supported()) {
      navigator.serviceWorker.register("/review/sw.js", { scope: "/" })
        .then(() => navigator.serviceWorker.ready)
        .then((ready) => {
          if (version !== epoch) return;
          registration = ready;
          render();
        })
        .catch((error) => { if (version === epoch) showError(error); });
    }
    $("mobileAddress").value = new URL("/doctor/mobile-settings", location.href).href;
    $("mobileSetupMode").textContent = `${user.name} 계정 · 번호 등록 → 원장 휴대폰 연결 → 테스트 수신 확인`;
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
    state = {};
    clearMessages();
    clearInterval(poll);
    phone.value = "";
    page.hidden = true;
  });
})();
