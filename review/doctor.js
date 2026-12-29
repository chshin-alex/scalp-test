(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const { request, roleUrl, mountAccount, reportError, buildCaseList, formatTime, labels, trackLabels } = window.ReviewClient;
  const { stages, metrics, bands, bandFor, completeScores, includesDefaultChartClaim } = window.ScalpReview;
  const inboxPath = "/doctor";
  const completedPath = "/doctor/completed";
  const completedList = location.pathname.replace(/\/$/, "") === completedPath;
  const listSection = $(completedList ? "completedCases" : "caseInbox");
  const listContainer = $(completedList ? "doctorCompletedCases" : "doctorCases");
  const refreshButton = $(completedList ? "refreshCompleted" : "refreshCases");
  const nextButton = $(completedList ? "moreCompleted" : "moreCases");
  const initialScores = { sensitivity: 15, scale: 20, oil: 10 };
  const caseWorkspace = $("caseWorkspace");
  const errorOutput = $("doctorError");
  const form = $("doctorReviewForm");
  const chart = $("doctorChart");
  const stageSelect = $("doctorStage");
  let user = null;
  let item = null;
  let activeRoute = null;
  let manual = null;
  let diagnosisDraft = "";
  let scores = {};
  let photoIndices = {};
  let sequence = 0;
  let inboxTimer;
  let listSignature = "";
  let listedCases = [];
  let nextCursor = null;
  let expandedList = false;
  let loadingList = false;
  let submitting = false;

  for (const stage of stages) stageSelect.add(new Option(`${stage}단계`, stage));

  function setError(message) {
    errorOutput.textContent = message;
    errorOutput.hidden = !message;
  }

  function showNotice(message = "") {
    $("doctorNotice").textContent = message;
    $("doctorNotice").hidden = !message;
  }

  async function refreshList({ more = false } = {}) {
    if (loadingList || listSection.hidden || !user) return;
    const version = sequence;
    const params = new URLSearchParams({ view: completedList ? "completed" : "pending" });
    if (more && nextCursor) params.set("before", nextCursor);
    loadingList = true;
    nextButton.disabled = true;
    try {
      const page = await request(`/api/cases?${params}`);
      if (version !== sequence || !user || listSection.hidden) return;
      const known = new Set(listedCases.map(({ id }) => id));
      listedCases = more ? [...listedCases, ...page.cases.filter(({ id }) => !known.has(id))] : page.cases;
      nextCursor = page.nextCursor;
      expandedList = more;
      nextButton.hidden = !nextCursor;
      setError("");
      const signature = JSON.stringify(listedCases);
      if (signature === listSignature) return;
      listSignature = signature;
      buildCaseList(listContainer, listedCases, openCase, {
        emptyMessage: completedList ? "완료된 진료가 없습니다." : "대기 중이거나 진료 중인 요청이 없습니다.",
        statusLabels: { ...labels, requested: "진료 전" }
      });
    } catch (error) {
      if (version === sequence) reportError(error, errorOutput);
    } finally {
      if (version === sequence) {
        loadingList = false;
        nextButton.disabled = false;
      }
    }
  }

  function showList(message = "", load = true) {
    sequence++;
    item = null;
    activeRoute = null;
    form.reset();
    form.hidden = true;
    $("doctorGallery").replaceChildren();
    $("doctorMetrics").replaceChildren();
    $("savedScores").replaceChildren();
    $("savedChart").textContent = "";
    caseWorkspace.hidden = true;
    caseWorkspace.classList.remove("is-choosing");
    $("doctorTopbar").hidden = false;
    listSection.hidden = false;
    loadingList = false;
    expandedList = false;
    nextCursor = null;
    nextButton.hidden = true;
    listContainer.replaceChildren();
    listSignature = "";
    listedCases = [];
    setError("");
    showNotice(message);
    if (user && load) refreshList();
  }

  function image(index, alt, priority = "auto") {
    const picture = document.createElement("img");
    picture.fetchPriority = priority;
    if (priority === "low") picture.loading = "lazy";
    picture.decoding = "async";
    picture.src = roleUrl(`/api/cases/${item.id}/photos/${index}`);
    picture.alt = alt;
    return picture;
  }

  function renderGallery() {
    const container = $("doctorGallery");
    const full = image(item.primaryIndex, `두피 사진 ${item.primaryIndex + 1}`, "high");
    full.className = "doctor-gallery-main";
    const caption = document.createElement("div");
    caption.className = "draft-label";
    caption.setAttribute("role", "status");
    const buttons = document.createElement("div");
    buttons.className = "doctor-photo-tabs";
    buttons.setAttribute("role", "group");
    buttons.setAttribute("aria-label", "등록한 두피 사진");
    for (let index = 0; index < item.photoCount; index++) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "thumbnail-button";
      button.append(image(index, "", "low"));
      let label = `사진 ${index + 1}`;
      if (item.photoGroups) {
        const metric = metrics.find(({ key }) => item.photoGroups[key].includes(index));
        const representative = item.photoGroups[metric.key][0] === index;
        label = `${metric.label} · ${representative ? "대표 " : ""}${label}`;
        const tag = document.createElement("small");
        tag.textContent = metric.label.split("(")[0] + (representative ? " · 대표" : "");
        button.append(tag);
        if (index === item.primaryIndex) full.alt = caption.textContent = label;
      }
      button.setAttribute("aria-label", `${label} 보기`);
      button.setAttribute("aria-pressed", String(index === item.primaryIndex));
      button.addEventListener("click", () => {
        full.src = roleUrl(`/api/cases/${item.id}/photos/${index}`);
        full.alt = item.photoGroups ? label : `두피 ${label}`;
        caption.textContent = label;
        for (const other of buttons.children) other.setAttribute("aria-pressed", String(button === other));
      });
      buttons.append(button);
    }
    container.replaceChildren(full);
    if (item.photoGroups) container.append(caption);
    container.append(buttons);
  }

  function metricCard(metric, editable, values, indices) {
    const card = document.createElement("article");
    card.className = "doctor-card doctor-metric";
    card.dataset.metric = metric.key;
    const title = document.createElement("h3");
    title.textContent = metric.label;
    const picture = image(indices[metric.key], `${metric.label} ${item.photoGroups ? "대표" : "검토"} 사진`);
    const selected = document.createElement("output");
    selected.className = "score-number";
    card.append(title, picture);
    const value = () => {
      const score = values[metric.key];
      selected.textContent = score === undefined ? "점수를 선택해주세요" : `${score} / 100 · ${bandFor(score).label}`;
    };
    if (!editable) {
      value();
      card.append(selected, trackLabels());
      return card;
    }
    if (!item.photoGroups && item.photoCount > 1) {
      const field = document.createElement("label");
      const choice = document.createElement("select");
      field.textContent = `${metric.label} 검토 사진`;
      for (let index = 0; index < item.photoCount; index++) choice.add(new Option(`사진 ${index + 1}`, String(index)));
      choice.value = String(indices[metric.key]);
      choice.addEventListener("change", () => {
        indices[metric.key] = Number(choice.value);
        picture.src = roleUrl(`/api/cases/${item.id}/photos/${choice.value}`);
      });
      field.append(choice);
      card.append(field);
    }
    const range = document.createElement("input");
    range.type = "range";
    range.className = "clinical-range";
    range.id = `score-${metric.key}`;
    range.min = "0";
    range.max = "100";
    range.step = "1";
    const initialScore = initialScores[metric.key];
    range.value = String(values[metric.key] ?? initialScore);
    range.setAttribute("aria-label", `${metric.label} 점수`);
    selected.htmlFor = range.id;
    const buttons = document.createElement("div");
    buttons.className = "band-buttons";
    for (const [index, band] of bands.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `band-button tone-${index}`;
      button.textContent = band.label;
      button.addEventListener("click", () => applyScore(band.preset));
      buttons.append(button);
    }
    function renderScore() {
      const score = values[metric.key];
      const band = bandFor(score);
      range.classList.toggle("score-unset", score === undefined);
      range.setAttribute("aria-valuetext", band ? `${score}점, ${band.label}` : `시작 위치 ${initialScore}점, 미선택`);
      Array.from(buttons.children).forEach((button, index) => {
        button.setAttribute("aria-pressed", String(band === bands[index]));
      });
      value();
    }
    function applyScore(score) {
      values[metric.key] = score;
      range.value = String(score);
      renderScore();
    }
    range.addEventListener("input", () => applyScore(Number(range.value)));
    range.addEventListener("change", () => applyScore(Number(range.value)));
    range.addEventListener("click", () => applyScore(Number(range.value)));
    renderScore();
    card.append(selected, range, trackLabels(), buttons);
    return card;
  }

  function selectRoute(route) {
    if (!item || item.result || submitting) return;
    if (activeRoute === "patient") manual = { stage: stageSelect.value, chart: chart.value };
    if (activeRoute === "diagnosis") diagnosisDraft = chart.value;
    activeRoute = route;
    caseWorkspace.classList.remove("is-choosing");
    $("caseHeading").hidden = false;
    $("caseMeta").hidden = false;
    const editable = route === "patient";
    $("doctorStageField").hidden = !editable;
    $("doctorGallery").hidden = false;
    stageSelect.value = editable ? manual.stage : item.suggestedStage;
    chart.value = editable ? manual.chart : diagnosisDraft;
    showTemplateStatus();
    $("confirmDiagnosis").disabled = false;
    $("confirmError").hidden = true;
    form.hidden = false;
    document.querySelectorAll("[data-route]").forEach((node) => {
      node.setAttribute("aria-pressed", String(node.dataset.route === route));
    });
    $("doctorMetrics").replaceChildren(...metrics.map((metric) => metricCard(metric, true, scores, photoIndices)));
    $("caseTitle").focus({ preventScroll: true });
    caseWorkspace.scrollIntoView({ block: "start" });
  }

  function showConfirmed(result) {
    caseWorkspace.classList.remove("is-choosing");
    $("caseHeading").hidden = false;
    $("caseMeta").hidden = false;
    form.hidden = true;
    $("doctorChoices").hidden = true;
    $("doctorComplete").hidden = false;
    $("caseStatus").textContent = labels.complete;
    $("caseStatus").className = "status-badge is-confirmed";
    $("savedDetails").textContent = `${result.doctorName} · ${formatTime(result.confirmedAt)} · ${result.stage}단계`;
    $("savedChart").textContent = result.chart;
    $("savedScores").replaceChildren(...metrics.map((metric) => metricCard(metric, false, result.scores, result.photoIndices)));
  }

  async function openCase(id, route, receipt = null) {
    const version = ++sequence;
    loadingList = false;
    nextButton.disabled = false;
    setError("");
    showNotice();
    try {
      const path = `/api/cases/${encodeURIComponent(id)}`;
      const response = completedList ? await request(path) : receipt
        ? await request(`${path}/open?via=push`, {receipt}) : await request(`${path}/open`, {});
      if (version !== sequence || !user) return;
      item = response;
      activeRoute = null;
      manual = { stage: item.suggestedStage, chart: item.chartDraft };
      diagnosisDraft = item.chartDraft;
      scores = {};
      photoIndices = Object.fromEntries(metrics.map(({ key }, index) => [
        key, item.photoGroups ? item.photoGroups[key][0] : (index < item.photoCount ? index : item.primaryIndex)
      ]));
      listSection.hidden = true;
      $("doctorTopbar").hidden = true;
      caseWorkspace.hidden = false;
      caseWorkspace.classList.toggle("is-choosing", !item.result);
      $("caseHeading").hidden = !item.result;
      $("caseMeta").hidden = !item.result;
      $("doctorComplete").hidden = true;
      $("doctorChoices").hidden = false;
      document.querySelectorAll("[data-route]").forEach((node) => node.setAttribute("aria-pressed", "false"));
      form.hidden = true;
      $("caseStatus").textContent = labels[item.status];
      $("caseStatus").className = "status-badge is-pending";
      $("caseMeta").textContent = `접수 ${item.ticket} · ${formatTime(item.createdAt)} 요청 · ${item.assignedName}`;
      $("suggestionLabel").textContent = `사진 분석 제안 ${item.suggestedStage}단계`;
      if (item.result) {
        showConfirmed(item.result);
        $("savedHeading").focus();
        return;
      }
      renderGallery();
      if (["diagnosis", "patient"].includes(route)) {
        selectRoute(route);
        return;
      }
      document.querySelector("[data-route=diagnosis]").focus({ preventScroll: true });
      caseWorkspace.scrollIntoView({ block: "start" });
    } catch (error) {
      if (version === sequence) reportError(error, errorOutput);
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!item || !activeRoute || submitting) return;
    const output = $("confirmError");
    output.hidden = true;
    if (!completeScores(scores)) {
      reportError(new Error("민감성·각질·유분의 점수를 각각 선택해주세요."), output);
      $("doctorMetricsSection").scrollIntoView({ block: "start", behavior: "smooth" });
      $("doctorMetrics").querySelector(".score-unset")?.focus({ preventScroll: true });
      return;
    }
    const chartConfirmed = includesDefaultChartClaim(chart.value);
    const question = chartConfirmed
      ? "차트의 진단명과 창상피복재 관련 소견이 해당 환자의 진료 내용과 일치합니까? 확인하면 소견이 상담실에 전달됩니다."
      : `${stageSelect.value}단계와 세부 점수, 소견을 상담실에 전달할까요?`;
    if (!window.confirm(question)) return;
    submitting = true;
    $("confirmDiagnosis").disabled = true;
    $("returnInbox").disabled = true;
    const id = item.id;
    const version = sequence;
    try {
      const response = await request(`/api/cases/${id}/confirm`, {
        route: activeRoute, stage: stageSelect.value, chart: chart.value, scores, photoIndices, chartConfirmed
      });
      if (version !== sequence) return;
      if (!response.result) throw new Error("진단 저장을 확인할 수 없습니다. 다시 시도해주세요.");
      showList("진단을 확정했습니다. 완료된 진료에서 다시 확인할 수 있습니다.");
      listSection.querySelector("h1").focus();
    } catch (error) {
      if (version === sequence) reportError(error, output);
    } finally {
      submitting = false;
      $("confirmDiagnosis").disabled = false;
      $("returnInbox").disabled = false;
    }
  });

  function showTemplateStatus() {
    const stage = stageSelect.value;
    const original = stage === item.suggestedStage;
    const official = original ? item.hasOfficialOpinion : item.officialStages.includes(stage);
    $("templateStatus").hidden = official;
    $("templateStatus").textContent = "기본 소견 초안 · 사진과 진료 내용에 맞게 검토해 주세요.";
  }

  stageSelect.addEventListener("change", () => {
    if (!item) return;
    const stage = stageSelect.value;
    const priorStage = manual.stage;
    if (chart.value === item.stageDrafts[priorStage] || chart.value === item.chartDraft || !chart.value.trim()) {
      chart.value = stage === item.suggestedStage ? item.chartDraft : item.stageDrafts[stage];
    }
    manual = { stage, chart: chart.value };
    showTemplateStatus();
  });
  document.querySelectorAll("[data-route]").forEach((node) => {
    node.addEventListener("click", () => selectRoute(node.dataset.route));
  });
  $("returnInbox").textContent = completedList ? "← 완료된 진료 목록" : "← 진단 요청 목록";
  $("returnInbox").addEventListener("click", () => {
    showList();
    listSection.querySelector("h1").focus();
  });
  refreshButton.addEventListener("click", () => refreshList());
  nextButton.addEventListener("click", () => refreshList({ more: true }));
  window.addEventListener("clinic-resume", () => {
    if (!user || submitting) return;
    if (!listSection.hidden && !expandedList) refreshList();
    if (!caseWorkspace.hidden && item) {
      // Don't reset a draft or re-submit a review when returning from the VPN app.
      for (const picture of caseWorkspace.querySelectorAll("img")) {
        if (picture.complete && !picture.naturalWidth && picture.getAttribute("src")) picture.src = picture.src;
      }
    }
  });

  mountAccount("doctor", async (account) => {
    user = account;
    $("doctorWorkspace").hidden = false;
    const params = new URLSearchParams(location.search);
    const id = params.get("case");
    const route = params.get("path");
    const receipt = /^#push=([\w-]{43})$/.exec(location.hash)?.[1];
    if (id || route || receipt) history.replaceState(null, "", completedList ? completedPath : inboxPath);
    const deepLink = !completedList && id && /^[a-f\d-]{36}$/.test(id);
    showList("", !deepLink);
    if (deepLink) await openCase(id, route, receipt);
    clearInterval(inboxTimer);
    inboxTimer = setInterval(() => {
      if (!completedList && !expandedList && !document.hidden) refreshList();
    }, 3000);
  }, () => {
    clearInterval(inboxTimer);
    user = null;
    showList();
    $("doctorWorkspace").hidden = true;
  });
})();
