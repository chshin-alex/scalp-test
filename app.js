(() => {
  "use strict";

  const MAX_BYTES = 10 * 1024 * 1024;
  const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
  const ALL_STAGES = ["0", "1", "1+", "2", "2+", "3", "3+", "4", "4+"];
  const { stages: PATIENT_STAGES, metrics: metricDefinitions, bandFor, getProgression, maxPhotosPerMetric, parsePhotoGroups } = window.ScalpReview;
  const { request, roleUrl, mountAccount, encodePhoto, reportError, buildCaseList, formatTime, labels, trackLabels } = window.ReviewClient;

  const stageData = {
    "0": {
      name: "Clear",
      label: "정상 상태",
      image: "assets/stage-0.jpg",
      summary: "과도한 붉음과 보이는 각질이 거의 없는 건강한 두피 참고 상태입니다.",
      symptoms: ["뚜렷한 붉음 없음", "보이는 각질 없음", "모공 주변이 비교적 깨끗함"],
      metrics: {
        sensitivity: "과도한 붉음이 관찰되지 않는 정상 참고 상태입니다.",
        scale: "두꺼운 각질이나 모공 주변 잔각질이 거의 없습니다.",
        oil: "과도한 번들거림이나 유분성 부착물이 관찰되지 않습니다."
      }
    },
    "1": {
      name: "Almost clear",
      label: "잔각질",
      image: "assets/stage-1.jpg",
      summary: "홍반 없이 미세한 잔각질이 두피 표면에 고르게 보이는 단계입니다.",
      symptoms: ["홍반 없음", "미세 각질이 고르게 깔림", "큰 비듬 덩어리 없음"],
      metrics: {
        sensitivity: "두피 바탕색은 정상 범위이며 뚜렷한 붉은기가 관찰되지 않습니다.",
        scale: "가는 잔각질이 넓게 보이지만 큰 각질판이나 비듬 덩어리는 없습니다.",
        oil: "모공 주변에 소량 각질이 보이나 뚜렷한 유분성 부착물은 없습니다."
      }
    },
    "1+": {
      name: "Almost clear+",
      label: "모공 각질",
      image: "assets/stage-1-plus.jpg",
      summary: "홍반은 없지만 모공 둘레의 각질 조각과 얇은 각질판이 1단계보다 뚜렷한 단계입니다.",
      symptoms: ["홍반 없음", "모공 둘레 각질 고리", "작은 비듬 조각·얇은 각질판"],
      metrics: {
        sensitivity: "피부색은 정상 범위이며 붉은기는 아직 뚜렷하지 않습니다.",
        scale: "모공마다 각질이 붙기 시작하고 떨어진 작은 비듬 조각이 여러 곳에 보입니다.",
        oil: "모공 입구의 각질 고리가 선명해지지만 유분 변화는 제한적입니다."
      }
    },
    "2": {
      name: "Mild",
      label: "비듬+분홍",
      image: "assets/stage-2.jpg",
      summary: "눈에 보이는 비듬·각질이 시야에 흩어지고 두피 바탕에 옅은 분홍빛이 동반되는 단계입니다.",
      symptoms: ["옅은 분홍빛", "시야에 흩어진 흰 비듬·각질", "모공 주변 기름진 각질"],
      metrics: {
        sensitivity: "두피 바탕이 정상색에서 옅은 분홍빛으로 변하기 시작합니다.",
        scale: "큰 비듬 조각과 흰 각질이 시야 전체에 흩어져 보입니다.",
        oil: "일부 모공을 기름진 각질이 덮는 초기 유분 변화가 관찰됩니다."
      }
    },
    "2+": {
      name: "Mild+",
      label: "각질판",
      image: "assets/stage-2-plus.jpg",
      summary: "반투명 각질판이 넓어지고 분홍~붉은 바탕과 국소 홍반이 2단계보다 진해진 단계입니다.",
      symptoms: ["넓어진 반투명 각질판", "분홍~붉은 바탕", "뚜렷한 붉은 반점과 주변 각질"],
      metrics: {
        sensitivity: "2단계보다 홍반이 진하고 붉은 반점의 범위가 넓게 관찰됩니다.",
        scale: "여러 곳의 각질 조각이 이어져 반투명한 판 모양으로 보입니다.",
        oil: "각질판 가장자리와 모공 주변의 유분성 부착물이 더 뚜렷합니다."
      }
    },
    "3": {
      name: "Moderate",
      label: "홍반",
      image: "assets/stage-3.jpg",
      summary: "시야 전반에 뚜렷한 홍반이 보이고 모공 주변 부종·혈관 확장과 기름진 각질이 동반되는 단계입니다.",
      symptoms: ["시야 전반의 뚜렷한 홍반", "모공 주변 부종·혈관 확장", "붉은 바탕 위 기름진 각질"],
      metrics: {
        sensitivity: "붉은 바탕이 넓고 모공 주변이 부어 보이거나 혈관이 확장되어 보일 수 있습니다.",
        scale: "붉은 바탕 위에 각질판과 미세 각질이 함께 관찰됩니다.",
        oil: "노르스름하고 기름진 각질이 모공 입구를 덮는 상태입니다."
      }
    },
    "3+": {
      name: "Moderate+",
      label: "홍반 확대",
      image: "assets/stage-3-plus.jpg",
      summary: "진한 홍반이 넓게 퍼지고 두꺼운 각질판이 들뜨거나 시야 대부분을 덮는 단계입니다.",
      symptoms: ["넓고 진한 홍반", "시야 대부분의 각질", "모공마다 붙은 각질·들뜬 각질판"],
      metrics: {
        sensitivity: "3단계보다 진한 홍반이 넓게 퍼져 모공 사이 바탕 전체가 붉게 보입니다.",
        scale: "두꺼운 각질판이 들뜨고 흰 각질이 시야 대부분을 덮습니다.",
        oil: "기름진 각질이 여러 모공에 붙고 넓은 범위에서 관찰됩니다."
      }
    },
    "4": {
      name: "Severe",
      label: "두꺼운 각질",
      image: "assets/stage-4.jpg",
      summary: "진한 홍반 위에 두꺼운 각질판과 노란 딱지가 쌓이고 일부 점상 출혈이 동반될 수 있는 단계입니다.",
      symptoms: ["진한 홍반", "두꺼운 판 모양 각질", "노란 딱지·일부 점상 출혈"],
      metrics: {
        sensitivity: "진한 홍반이 넓게 보이고 점상 출혈 여부를 의료진이 확인해야 합니다.",
        scale: "두꺼운 각질판이 붉은 바탕 위에 쌓여 시야 대부분을 덮습니다.",
        oil: "노란 딱지와 두꺼운 각질이 엉겨 모공 주변에 붙어 있습니다."
      }
    },
    "4+": {
      name: "Severe+",
      label: "최중증",
      image: "assets/severe-comparison.jpg",
      summary: "시야 전체가 두꺼운 각질판으로 덮이고 진한 홍반·딱지·진물 소견이 함께 보이는 최중증 단계입니다.",
      symptoms: ["시야 전체를 덮는 두꺼운 각질판", "진한 홍반", "노란 진물 딱지·출혈점 가능"],
      metrics: {
        sensitivity: "바탕 전체가 진한 붉은색으로 보이며 출혈점 여부를 우선 확인해야 합니다.",
        scale: "두꺼운 각질판이 빈틈 없이 시야를 채우는 가장 심한 범위입니다.",
        oil: "노란 진물 딱지와 유분성 부착물이 두꺼운 각질판과 함께 관찰될 수 있습니다."
      }
    }
  };

  const treatmentGuidelines = {
    "0": { required: "정상 유지 관리", count: "정기 점검", enhanced: "홈케어 유지" },
    "1": { required: "두피 상태 상담", count: "의료진 확인 후 결정", enhanced: "세정·홈케어 검토" },
    "1+": { required: "두피 상태 상담", count: "의료진 확인 후 결정", enhanced: "세정·진정 관리 검토" },
    "2": { required: "프리컨디셔닝 + 아르케", count: "10–15회", enhanced: "보톡스" },
    "2+": { required: "프리컨디셔닝 + 아르케", count: "15–20회", enhanced: "보톡스 + 리쥬란" },
    "3": { required: "프리컨디셔닝 + 아르케", count: "20–25회", enhanced: "보톡스 + 줄기세포 배양액" },
    "3+": { required: "프리컨디셔닝 + 아르케", count: "25–30회", enhanced: "보톡스 + 엑소좀" },
    "4": { required: "프리컨디셔닝 + 아르케", count: "30–40회", enhanced: "보톡스 + 엑소좀" },
    "4+": { required: "의료진 우선 평가", count: "개별 치료계획 수립", enhanced: "중증 관리 프로토콜 검토" }
  };

  const state = {
    photos: [],
    patientDraft: null,
    primaryPhotoId: null,
    galleryPhotoId: null,
    suggestedStage: null,
    finalStage: null,
    review: null,
    requestId: null
  };

  const $ = (id) => document.getElementById(id);
  const views = { home: $("homeView"), upload: $("uploadView"), analysis: $("analysisView"), result: $("resultView"), cases: $("casesView") };
  const patientFields = { name: $("patientName"), phone: $("patientPhone") };
  const photoAnalysisAvailable = Boolean(window.ScalpClassifier?.referenceCount);
  const uploadGroups = new Map();
  let pasteMetric = metricDefinitions[0];
  let captureNumber = 0;
  const analyzeButton = $("analyzeButton");
  const handoffButton = $("handoffButton");
  const footerHandoffButton = $("footerHandoffButton");
  let analysisTimers = [];
  let analysisRun = 0;
  let reviewTimer;
  let pollingCaseId;
  let activeView = "home";
  let viewVersion = 0;
  let toastTimer = null;

  function showView(name) {
    activeView = name;
    viewVersion++;
    Object.entries(views).forEach(([key, node]) => node.classList.toggle("is-visible", key === name));
    const titles = { home: "두피 진단", upload: "두피 사진 등록", analysis: "두피 분석", result: "두피 진단 결과", cases: "진단 요청" };
    $("pageTitle").textContent = titles[name];
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showToast(message) {
    window.clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = window.setTimeout(() => { $("toast").hidden = true; }, 2800);
  }

  function showValidation(message) {
    $("validationMessage").textContent = message;
    $("validationMessage").hidden = !message;
  }

  function clearPatientError() {
    for (const input of Object.values(patientFields)) input.removeAttribute("aria-invalid");
    $("patientError").hidden = true;
    $("patientError").textContent = "";
  }

  function clearPatient() {
    state.patientDraft = null;
    for (const input of Object.values(patientFields)) input.value = "";
    $("patientPreview").hidden = true;
    $("patientPreview").textContent = "";
    clearPatientError();
  }

  for (const input of Object.values(patientFields)) input.addEventListener("input", clearPatientError);

  function readPatient() {
    clearPatientError();
    const result = window.ScalpReview.parsePatient({
      name: patientFields.name.value, phone: patientFields.phone.value
    });
    if (result.error) {
      const input = patientFields[result.field];
      input.setAttribute("aria-invalid", "true");
      $("patientError").textContent = result.error;
      $("patientError").hidden = false;
      input.focus();
      return false;
    }
    state.patientDraft = result.patient;
    return true;
  }

  function formatBytes(bytes) {
    return bytes ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : "센터 참고사진";
  }

  function validateFiles(fileList, metric) {
    const accepted = [];
    const errors = [];
    const remaining = maxPhotosPerMetric - photosFor(metric.key).length;
    let reachedLimit = false;
    for (const file of fileList) {
      if (accepted.length >= remaining) reachedLimit = true;
      else if (!ACCEPTED_TYPES.has(file.type)) errors.push(`${file.name}: 지원하지 않는 형식입니다.`);
      else if (!file.size) errors.push(`${file.name}: 빈 파일입니다.`);
      else if (file.size > MAX_BYTES) errors.push(`${file.name}: 10MB를 초과했습니다.`);
      else accepted.push(file);
    }
    if (reachedLimit) errors.push(`${metric.label} 사진은 최대 ${maxPhotosPerMetric}장입니다. 초과한 사진은 등록하지 않았습니다.`);
    return { accepted, errors };
  }

  function createPhotoFromFile(file, key, representative) {
    return {
      id: `photo-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: file.name,
      type: file.type,
      size: file.size,
      url: URL.createObjectURL(file),
      ownedUrl: true,
      category: key,
      representative
    };
  }

  function photosFor(key) {
    return state.photos.filter(photo => photo.category === key);
  }

  // The first index in each group identifies the representative without changing gallery order.
  function draftGroups() {
    const groups = {};
    for (const { key } of metricDefinitions) {
      const indices = [];
      state.photos.forEach((photo, index) => {
        if (photo.category !== key) return;
        if (photo.representative) indices.unshift(index);
        else indices.push(index);
      });
      groups[key] = indices;
    }
    return parsePhotoGroups(groups, state.photos.length);
  }

  function addPhotos(fileList, metric, fromClipboard = false) {
    if (!fileList?.length) return 0;
    const { accepted, errors } = validateFiles(fileList, metric);
    const first = !photosFor(metric.key).length;
    accepted.forEach((file, index) => {
      const photo = createPhotoFromFile(file, metric.key, first && index === 0);
      if (fromClipboard) photo.name = "캡처 " + (++captureNumber) + "." + file.type.split("/")[1];
      state.photos.push(photo);
    });
    if (!state.primaryPhotoId && state.photos[0]) state.primaryPhotoId = state.photos[0].id;
    const { error } = uploadGroups.get(metric.key);
    error.textContent = errors.join(" ");
    error.hidden = !errors.length;
    showValidation("");
    renderUploadPhotos();
    return accepted.length;
  }

  function selectPasteTarget(metric) {
    pasteMetric = metric;
    for (const [key, { group, paste }] of uploadGroups) {
      const selected = key === metric.key;
      group.classList.toggle("is-paste-target", selected);
      paste.setAttribute("aria-pressed", String(selected));
      paste.querySelector("span").textContent = selected ? "✓ 여기에 붙여넣기" : "붙여넣기 대상 선택";
    }
  }

  function pasteScreenshots(event) {
    if (event.defaultPrevented || activeView !== "upload" || $("counselorWorkspace").hidden || state.review) return;
    const editable = "input, textarea, select, [contenteditable]";
    if (event.target?.closest?.(editable) || document.activeElement?.closest(editable)) return;
    // Read image files only from this paste gesture. Never poll the system clipboard.
    const data = event.clipboardData;
    if (!data) return;
    let photos = Array.from(data.files || []).filter(file => file.type.startsWith("image/"));
    if (!photos.length) {
      photos = Array.from(data.items || [])
        .filter(item => item.kind === "file" && item.type.startsWith("image/"))
        .map(item => item.getAsFile()).filter(Boolean);
    }
    if (!photos.length) return;
    event.preventDefault();
    const added = addPhotos(photos, pasteMetric, true);
    if (added) showToast(pasteMetric.label + "에 사진 " + added + "장을 추가했습니다.");
    else showToast(uploadGroups.get(pasteMetric.key).error.textContent);
  }

  function mountUploadGroup(metric) {
    const { key, label, icon } = metric;
    const group = $("photoGroupTemplate").content.firstElementChild.cloneNode(true);
    group.dataset.category = key;
    group.querySelector("h3").id = "group-" + key;
    group.setAttribute("aria-labelledby", "group-" + key);
    group.querySelector(".group-icon").textContent = icon;
    group.querySelector(".group-name").textContent = label;
    const input = group.querySelector("input");
    const button = group.querySelector(".upload-zone");
    const paste = group.querySelector(".paste-zone");
    paste.setAttribute("aria-label", label + " 붙여넣기 대상 선택");
    paste.querySelector("kbd").textContent = $("pasteShortcut").textContent;
    group.addEventListener("focusin", () => selectPasteTarget(metric));
    group.addEventListener("click", () => selectPasteTarget(metric));
    input.id = "photoInput-" + key;
    input.setAttribute("aria-label", label + " 사진 파일");
    button.setAttribute("aria-label", label + " 사진 선택");
    button.addEventListener("click", () => input.click());
    input.addEventListener("change", () => { addPhotos(input.files, metric); input.value = ""; });
    for (const name of ["dragenter", "dragover"]) group.addEventListener(name, event => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      group.classList.add("is-dragover");
    });
    group.addEventListener("dragleave", event => {
      if (!group.contains(event.relatedTarget)) group.classList.remove("is-dragover");
    });
    group.addEventListener("drop", event => {
      event.preventDefault();
      group.classList.remove("is-dragover");
      selectPasteTarget(metric);
      addPhotos(event.dataTransfer?.files, metric);
    });
    uploadGroups.set(key, {
      group, paste, button, grid: group.querySelector(".photo-grid"), count: group.querySelector(".group-count"),
      error: group.querySelector(".group-error")
    });
    $("photoGrid").appendChild(group);
  }

  function createActionButton(label, handler, className = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    if (className) button.className = className;
    button.addEventListener("click", handler);
    return button;
  }

  function renderPhotoCard(metric, photo, index, groupPhotos) {
    const card = document.createElement("article");
    card.className = "photo-card" + (photo.representative ? " is-primary" : "");
    const image = document.createElement("img");
    image.src = photo.url;
    image.alt = `${metric.label} 사진 ${index + 1}`;
    const body = document.createElement("div");
    body.className = "photo-card-body";
    const title = document.createElement("div");
    title.className = "photo-card-title";
    const name = document.createElement("b");
    name.textContent = name.title = photo.name;
    title.appendChild(name);
    if (photo.representative) {
      const tag = document.createElement("span");
      tag.className = "primary-tag";
      tag.textContent = "대표";
      title.appendChild(tag);
    }
    const meta = document.createElement("p");
    meta.className = "photo-meta";
    meta.textContent = `${photo.type.replace("image/", "").toUpperCase()} · ${formatBytes(photo.size)}`;
    const actions = document.createElement("div");
    actions.className = "photo-card-actions";
    if (!photo.representative) actions.appendChild(createActionButton("대표 지정", () => {
      for (const entry of groupPhotos) entry.representative = entry === photo;
      renderUploadPhotos();
    }));
    for (const offset of [-1, 1]) {
      const neighbor = groupPhotos[index + offset];
      if (!neighbor) continue;
      const direction = offset < 0 ? "앞으로" : "뒤로";
      const move = createActionButton(offset < 0 ? "↑" : "↓", () => {
        const from = state.photos.indexOf(photo), to = state.photos.indexOf(neighbor);
        [state.photos[from], state.photos[to]] = [neighbor, photo];
        renderUploadPhotos();
      });
      move.title = direction;
      move.setAttribute("aria-label", direction);
      actions.appendChild(move);
    }
    actions.appendChild(createActionButton("삭제", () => removePhoto(photo.id), "is-danger"));
    body.append(title, meta, actions);
    card.append(image, body);
    return card;
  }

  function renderUploadPhotos() {
    const missing = [];
    const primary = $("primaryPhoto");
    primary.replaceChildren();
    for (const metric of metricDefinitions) {
      const { grid, button, count } = uploadGroups.get(metric.key);
      const entries = photosFor(metric.key);
      if (!entries.length) missing.push(metric.label);
      count.textContent = `${entries.length} / ${maxPhotosPerMetric}장`;
      count.classList.toggle("has-photos", entries.length > 0);
      button.disabled = entries.length >= maxPhotosPerMetric;
      button.querySelector("b").textContent = button.disabled ? "3장 등록 완료" : entries.length ? "사진 추가" : "사진 선택";
      button.classList.toggle("compact", entries.length > 0);
      grid.replaceChildren(...entries.map((photo, index) => renderPhotoCard(metric, photo, index, entries)));
      for (const [index, photo] of entries.entries()) {
        primary.add(new Option(`${metric.label} ${index + 1} · ${photo.name}`, photo.id));
      }
    }
    primary.value = state.primaryPhotoId || "";
    $("primaryChoice").hidden = !state.photos.length;
    $("uploadCount").textContent = String(state.photos.length);
    analyzeButton.disabled = !photoAnalysisAvailable || !draftGroups();
    $("uploadHelper").textContent = !photoAnalysisAvailable
      ? "사진 분석 모델을 불러오지 못했습니다."
      : missing.length === metricDefinitions.length ? "세 항목에 사진을 한 장씩 등록해 주세요."
      : missing.length ? `${missing.join(" · ")} 사진을 등록해 주세요.`
      : `세 항목 등록 완료 · 총 ${state.photos.length}장을 분석합니다.`;
  }

  function removePhoto(id) {
    const photo = state.photos.find((item) => item.id === id);
    if (!photo || !window.confirm("이 사진을 진단 세션에서 삭제할까요?")) return;
    if (photo.ownedUrl) URL.revokeObjectURL(photo.url);
    state.photos = state.photos.filter((item) => item.id !== id);
    const first = photosFor(photo.category)[0];
    if (photo.representative && first) first.representative = true;
    const { error } = uploadGroups.get(photo.category);
    error.hidden = true;
    error.textContent = "";
    showValidation("");
    if (state.primaryPhotoId === id) state.primaryPhotoId = state.photos[0]?.id || null;
    renderUploadPhotos();
  }

  function clearPhotos() {
    clearPatient();
    captureNumber = 0;
    selectPasteTarget(metricDefinitions[0]);
    window.clearTimeout(toastTimer);
    $("toast").hidden = true;
    $("toast").textContent = "";
    showValidation("");
    for (const { error } of uploadGroups.values()) {
      error.hidden = true;
      error.textContent = "";
    }
    state.photos.forEach((photo) => { if (photo.ownedUrl) URL.revokeObjectURL(photo.url); });
    $("analysisPhotos").replaceChildren();
    $("metricGrid").replaceChildren();
    $("patientGallery").replaceChildren();
    $("thumbnailStrip").replaceChildren();
    $("treatmentPatientImage").replaceChildren();
    $("progressionGrid").replaceChildren();
    $("stageReferenceGrid").replaceChildren();
    $("printButton").disabled = true;
    state.photos = [];
    state.primaryPhotoId = null;
    state.galleryPhotoId = null;

    resetDirectorReview();
    renderUploadPhotos();
  }

  function getPrimaryPhoto() {
    return state.photos.find((photo) => photo.id === state.primaryPhotoId) || state.photos[0] || null;
  }

  function renderPatientGallery() {
    if (!state.galleryPhotoId || !state.photos.some((photo) => photo.id === state.galleryPhotoId)) state.galleryPhotoId = state.primaryPhotoId || state.photos[0]?.id || null;
    const active = state.photos.find((photo) => photo.id === state.galleryPhotoId);
    $("patientGallery").replaceChildren();
    $("thumbnailStrip").replaceChildren();
    if (active) {
      const image = document.createElement("img");
      image.src = active.url;
      image.alt = "선택한 환자 두피 사진";
      $("patientGallery").appendChild(image);
    }
    state.photos.forEach((photo, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `thumbnail-button${photo.id === state.galleryPhotoId ? " is-active" : ""}`;
      button.setAttribute("aria-label", `환자 사진 ${index + 1} 보기`);
      const thumb = document.createElement("img");
      thumb.src = photo.url;
      thumb.alt = "";
      button.appendChild(thumb);
      button.addEventListener("click", () => { state.galleryPhotoId = photo.id; renderPatientGallery(); });
      $("thumbnailStrip").appendChild(button);
    });
    $("galleryPhotoCount").textContent = `${state.photos.length}장`;
  }

  function renderList(id, items) {
    const list = $(id);
    list.replaceChildren();
    items.forEach((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      list.appendChild(item);
    });
  }

  function renderStageReference() {
    const container = $("stageReferenceGrid");
    container.replaceChildren();
    ALL_STAGES.forEach((stageKey) => {
      const data = stageData[stageKey];
      const tile = document.createElement("article");
      if (stageKey === state.finalStage) tile.setAttribute("aria-current", "step");
      tile.className = `stage-tile${stageKey === state.finalStage ? " is-current" : ""}`;
      const imageWrap = document.createElement("div");
      imageWrap.className = "stage-tile-image";
      const image = document.createElement("img");
      image.src = `assets/reference-${stageKey.replace("+", "-plus")}.jpg`;
      image.alt = `${stageKey}단계 ${data.label} 기준 사진`;
      imageWrap.appendChild(image);
      const text = document.createElement("div");
      const title = document.createElement("b");
      title.textContent = `${stageKey}단계 · ${data.name}`;
      const caption = document.createElement("small");
      caption.textContent = data.label;
      text.append(title, caption);
      tile.append(imageWrap, text);
      container.appendChild(tile);
    });
  }

  function renderMetricCards() {
    const grid = $("metricGrid");
    const data = stageData[state.finalStage];
    const groups = state.review ? state.review.photoGroups : draftGroups();
    grid.replaceChildren();
    metricDefinitions.forEach((metric, index) => {
      const result = state.review?.result;
      const score = result?.scores[metric.key];
      // Only older cases without category data use the original positional fallback.
      const photo = groups ? state.photos[groups[metric.key][0]]
        : state.photos[result?.photoIndices[metric.key] ?? index] || getPrimaryPhoto();
      const card = document.createElement("article");
      card.className = "metric-card";
      card.dataset.metric = metric.key;
      const head = document.createElement("div");
      head.className = "metric-card-head";
      const icon = document.createElement("span");
      icon.textContent = metric.icon;
      const title = document.createElement("div");
      const heading = document.createElement("h4");
      heading.textContent = metric.label;
      title.append(heading);
      head.append(icon, title);
      const imageWrap = document.createElement("div");
      imageWrap.className = "metric-image";
      if (photo) {
        const image = document.createElement("img");
        image.src = photo.url;
        image.alt = metric.label + (groups ? " 대표 사진" : " 검토 사진");
        imageWrap.appendChild(image);
      }
      const description = document.createElement("p");
      description.textContent = data.metrics[metric.key];
      card.append(head, imageWrap);
      if (score !== undefined) card.append(buildScoreDisplay(metric.label, score));
      card.append(description);
      grid.appendChild(card);
    });
  }

  function buildScoreDisplay(label, score) {
    const container = document.createElement("div");
    container.className = "metric-score-display";
    const value = document.createElement("div");
    value.className = "metric-score-row";
    const number = document.createElement("strong");
    number.textContent = String(score);
    const denominator = document.createElement("span");
    denominator.textContent = `/ 100 · ${bandFor(score).label}`;
    value.append(number, denominator);

    const gauge = document.createElement("div");
    gauge.className = "metric-gauge";
    gauge.setAttribute("role", "img");
    gauge.setAttribute("aria-label", `${label} ${score}/100, ${bandFor(score).label}`);
    const track = document.createElement("div");
    track.className = "metric-gauge-track clinical-track";
    const marker = document.createElement("span");
    marker.className = "metric-gauge-marker clinical-marker";
    marker.style.left = `${score}%`;
    track.append(marker);
    gauge.append(track, trackLabels());
    container.append(value, gauge);
    return container;
  }

  function buildProgressionCard(kind, stageKey, photoUrl, title, description) {
    const card = document.createElement("article");
    card.className = `progression-card ${kind}`;
    card.dataset.progressionCard = kind;
    const image = document.createElement("img");
    image.src = photoUrl;
    image.alt = `${stageKey}단계 ${title} 이미지`;
    const badge = document.createElement("span");
    badge.className = "progression-badge";
    badge.textContent = title;
    const heading = document.createElement("h4");
    heading.textContent = `${stageKey}단계`;
    const body = document.createElement("p");
    body.textContent = description;
    card.append(image, badge, heading, body);
    return card;
  }

  function buildProgressionArrow(durationText) {
    const arrow = document.createElement("div");
    arrow.className = "progression-arrow";
    const icon = document.createElement("span");
    icon.textContent = "→";
    icon.setAttribute("aria-hidden", "true");
    const duration = document.createElement("small");
    duration.textContent = durationText;
    arrow.append(icon, duration);
    return arrow;
  }

  function renderProgression() {
    const grid = $("progressionGrid");
    const primary = getPrimaryPhoto();
    const current = state.finalStage;
    const progression = getProgression(current);
    grid.replaceChildren();
    grid.append(buildProgressionCard("current", current, primary?.url || stageData[current].image, "현재 상태", stageData[current].label));
    grid.classList.toggle("is-final-step", !progression?.finalDuration);
    if (!progression) return;

    const { next, nextDuration, finalDuration } = progression;
    const last = stageData["4+"];
    grid.append(buildProgressionArrow(nextDuration));
    if (finalDuration) {
      grid.append(
        buildProgressionCard("next", next, stageData[next].image, "다음 단계 예시", stageData[next].summary),
        buildProgressionArrow(finalDuration)
      );
    }
    const label = finalDuration ? "최악 상태 예시" : "다음 단계 · 최악 상태 예시";
    grid.append(buildProgressionCard("worst", "4+", last.image, label, last.summary));
  }

  function renderTreatmentPlan() {
    const guideline = treatmentGuidelines[state.finalStage];
    const primary = getPrimaryPhoto();
    $("treatmentPatientImage").replaceChildren();
    if (primary) {
      const image = document.createElement("img");
      image.src = primary.url;
      image.alt = "현재 환자 대표 두피 사진";
      $("treatmentPatientImage").appendChild(image);
    }
    $("treatmentStage").textContent = `${state.finalStage}단계`;
    const confirmed = Boolean(state.review?.result);
    $("treatmentStageCaption").textContent = confirmed ? "원장님 확정 단계" : "사진 분석 제안 단계";
    $("treatmentPatientSummary").textContent = stageData[state.finalStage].summary;
    $("treatmentHeading").textContent = confirmed ? "권고 치료안" : "치료 상담";
    $("requiredTreatmentTitle").textContent = confirmed ? guideline.required : "원장님 진단 확정 후 표시";
    $("requiredTreatmentCount").textContent = confirmed ? guideline.count : "";
    $("enhancedTreatmentTitle").textContent = confirmed ? guideline.enhanced : "원장님 진단 확정 후 표시";
    $("treatmentStatus").textContent = confirmed ? "원장님 진단 기준" : "원장 확인 전";
  }

  function updateHandoffButtons() {
    const { handedOff, result } = state.review || {};
    handoffButton.hidden = footerHandoffButton.hidden = Boolean(handedOff);
    handoffButton.disabled = footerHandoffButton.disabled = !result || Boolean(handedOff);
    $("printButton").disabled = !result;
    $("handoffNote").textContent = handedOff ? "상담실 인계가 저장되었습니다." : "원장님이 확인한 결과로 상담을 진행합니다.";
  }

  function updateDiagnosisUI() {
    const data = stageData[state.finalStage];
    $("displayStage").textContent = `${state.finalStage}단계`;
    $("displayStageName").textContent = data.name;
    $("stageSummary").textContent = data.summary;
    renderList("symptomList", data.symptoms);
    const status = $("reviewStatus");
    const confirmed = Boolean(state.review?.result);
    status.textContent = labels[state.review?.status] || "사진 분석 완료";
    status.className = `status-badge ${confirmed ? "is-confirmed" : "is-pending"}`;
    $("stageCaption").textContent = confirmed ? "원장님 확정 단계" : "사진 분석 제안 단계";
    const grouped = !state.review || state.review.photoGroups;
    $("metricsCaption").textContent = grouped
      ? (confirmed ? "항목별 대표 사진과 원장님이 확정한 점수" : "항목별 대표 사진과 제안 단계에 따른 설명")
      : (confirmed ? "원장님이 사진을 검토해 확정한 점수" : "등록 사진과 제안 단계의 항목별 설명");
    document.querySelectorAll("img[data-reference]").forEach(img => {
      if (!img.hasAttribute("src")) img.src = img.dataset.reference;
    });
    renderStageReference();
    renderMetricCards();
    renderProgression();
    renderTreatmentPlan();
    updateHandoffButtons();
  }

  function prepareResult(assessment) {
    if (!PATIENT_STAGES.includes(assessment.stage)) {
      throw new Error("허용된 환자 결과 단계를 확인할 수 없습니다.");
    }
    state.suggestedStage = assessment.stage;
    $("backUploadButton").hidden = false;
    state.finalStage = state.suggestedStage;
    resetDirectorReview();
    renderDirectorPanel();
    $("analysisDate").textContent = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    renderPatientGallery();
    updateDiagnosisUI();
  }

  function clearAnalysisTimers() {
    analysisTimers.forEach((timer) => window.clearTimeout(timer));
    analysisTimers = [];
    analysisRun += 1;
  }

  function setAnalysisStep(activeIndex) {
    document.querySelectorAll("[data-analysis-step]").forEach((node, index) => {
      node.classList.toggle("is-done", index < activeIndex);
      node.classList.toggle("is-active", index === activeIndex);
    });
  }

  function renderAnalysisPhotos(photos) {
    const previews = photos.map((photo, index) => {
      const preview = document.createElement("img");
      preview.src = photo.url;
      preview.alt = `분석 중인 두피 사진 ${index + 1}`;
      return preview;
    });
    $("analysisPhotos").replaceChildren(...previews);
  }

  function startAnalysis() {
    if (activeView !== "upload" || !draftGroups()) return;
    if (!readPatient()) return;
    if (!photoAnalysisAvailable) {
      showValidation("사진 분석 모델을 불러오지 못했습니다. 서버 파일을 확인한 뒤 다시 열어주세요.");
      showView("upload");
      return;
    }
    clearAnalysisTimers();
    const run = analysisRun;
    const photos = [...state.photos];

    analyzeButton.disabled = true;
    renderAnalysisPhotos(photos);
    setAnalysisStep(0);
    showView("analysis");
    analysisTimers.push(window.setTimeout(() => setAnalysisStep(1), 260));
    analysisTimers.push(window.setTimeout(() => setAnalysisStep(2), 620));
    analysisTimers.push(window.setTimeout(async () => {
      try {
        const assessment = await window.ScalpClassifier.analyzePhotos(photos);
        if (run !== analysisRun) return;
        prepareResult(assessment);
        showView("result");
      } catch {
        if (run !== analysisRun) return;
        showView("upload");
        showValidation("사진을 읽지 못했습니다. 등록한 사진을 확인한 뒤 다시 시도해주세요.");
      } finally {
        if (run === analysisRun) analyzeButton.disabled = !draftGroups();
      }
    }, 980));
  }

  function resetDirectorReview() {
    clearInterval(reviewTimer);
    reviewTimer = undefined;
    state.review = null;
    state.requestId = null;
    $("directorStartButton").disabled = false;
    $("notifyAgain").disabled = false;
    $("directorError").hidden = true;
    $("directorOpinion").textContent = "";
    $("directorSignedBy").textContent = "";
  }

  function renderDirectorPanel() {
    const item = state.review;
    const preview = item ? item.patientPreview : window.ScalpReview.patientPreview(state.patientDraft);
    $("patientPreview").hidden = !preview;
    $("patientPreview").textContent = preview ? "환자 " + preview : "";
    const result = item?.result;
    $("ticket").textContent = item ? "접수번호 " + item.ticket : "서버 저장 전";
    const status = item?.status;
    const pushText = {
      queued: "모바일 알림을 보내는 중입니다.",
      sent: "푸시 서비스에서 발송 요청을 접수했습니다. 원장님 열람을 기다리는 중입니다.",
      unavailable: "등록된 모바일 알림 기기가 없습니다. 원장님 진단 목록에서도 요청을 열 수 있습니다.",
      failed: "모바일 알림 전송에 실패했습니다. 담당 원장님 화면에서도 요청을 확인할 수 있습니다."
    };
    $("directorIntro").textContent = status === "requested"
      ? `확인 요청 중 · ${item.assignedName}. ${pushText[item.pushStatus] || ""}`
      : status === "reviewing" ? (item.pushOpenedAt
        ? `${item.assignedName}이 푸시 알림에서 요청을 열었습니다. · ${formatTime(item.pushOpenedAt)}`
        : `${item.assignedName}이 요청을 열었습니다.${item.openedAt ? " · " + formatTime(item.openedAt) : ""}`)
      : status === "complete" ? (item.pushOpenedAt ? "푸시 알림 열람 · " + formatTime(item.pushOpenedAt) + " / " : "") + "확정된 단계와 차트 소견을 상담에 사용합니다."
      : state.patientDraft
        ? "환자 정보와 사진을 병원 서버에 저장합니다. 요청 전 이름과 전화번호를 확인해 주세요."
        : "사진을 서버에 저장한 뒤 담당 원장님에게 확인을 요청합니다.";
    $("directorStartButton").hidden = Boolean(item);
    $("doctorAssignment").hidden = Boolean(item);
    $("notifyAgain").hidden = status !== "requested" || !["failed", "unavailable"].includes(item.pushStatus);
    $("directorProgress").hidden = status !== "reviewing";
    $("directorOutput").hidden = !result;
    if (result) {
      $("directorOpinionTitle").textContent = `${result.stage}단계 · 원장님 소견`;
      $("directorSignedBy").textContent = `${result.doctorName} · ${formatTime(result.confirmedAt)} 확정`;
      $("directorOpinion").textContent = result.chart;
    }
  }

  function showMetricSection() {
    const heading = $("metricsHeading");
    heading.focus({ preventScroll: true });
    $("scalp-metrics").scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
    });
  }

  function applyReview(item, moveToMetrics = false) {
    const newlyConfirmed = Boolean(item.result && !state.review?.result);
    state.review = item;
    state.finalStage = item.result?.stage || item.suggestedStage;
    $("directorError").hidden = true;
    renderDirectorPanel();
    updateDiagnosisUI();
    if (item.result) clearInterval(reviewTimer);
    if (newlyConfirmed && moveToMetrics) showMetricSection();
  }

  function watchReview() {
    clearInterval(reviewTimer);
    if (state.review.result) return;
    reviewTimer = setInterval(async () => {
      const id = state.review?.id;
      if (activeView !== "result" || !id || state.review.result || pollingCaseId === id) return;
      pollingCaseId = id;
      try {
        const item = await request(`/api/cases/${id}`);
        if (activeView !== "result" || id !== state.review?.id || state.review.result) return;
        if (item.status !== state.review.status || item.pushStatus !== state.review.pushStatus || item.pushOpenedAt !== state.review.pushOpenedAt) {
          applyReview(item, true);
        } else {
          $("directorError").hidden = true;
        }
      } catch (error) {
        if (id === state.review?.id) reportError(error, $("directorError"));
      } finally {
        if (pollingCaseId === id) pollingCaseId = undefined;
      }
    }, 1500);
  }

  async function startDirectorReview() {
    if (state.review || activeView !== "result" || $("directorStartButton").disabled) return;
    const photoGroups = draftGroups();
    if (!photoGroups) return;
    const start = $("directorStartButton");
    const assignedDoctor = $("assignedDoctor").value;
    start.disabled = true;
    const version = viewVersion;
    state.requestId ||= crypto.randomUUID();
    const id = state.requestId;
    const suggestedStage = state.suggestedStage;
    const primaryIndex = state.photos.findIndex((photo) => photo.id === getPrimaryPhoto().id);

    try {
      start.textContent = "전송 중…";
      const photos = [];
      for (const photo of state.photos) photos.push(await encodePhoto(photo));
      if (version !== viewVersion) return;
      const item = await request("/api/cases", {
        id, photos, photoGroups, suggestedStage, primaryIndex, source:"file-v2", assignedDoctor,
        ...(state.patientDraft ? { patient: state.patientDraft } : {})
      });
      if (version !== viewVersion) return;
      clearPatient();
      $("backUploadButton").hidden = true;
      applyReview(item);
      watchReview();
    } catch (error) {
      if (version === viewVersion) reportError(error, $("directorError"));
    } finally {
      start.textContent = "서버 저장 및 원장님 요청";
      if (version === viewVersion) start.disabled = false;
    }
  }

  async function notifyAgain() {
    const button = $("notifyAgain");
    const id = state.review?.id;
    if (!id) return;
    button.disabled = true;
    try {
      const response = await request(`/api/cases/${id}/notify`, {});
      if (id === state.review?.id && state.review.status === "requested") applyReview(response);
    } catch (error) {
      if (id === state.review?.id) reportError(error, $("directorError"));
    } finally {
      button.disabled = false;
    }
  }

  async function handoff() {
    const id = state.review?.id;
    if (!state.review?.result || state.review.handedOff) return;
    if (!window.confirm("이 진단 결과의 상담 인계를 기록할까요?")) return;
    handoffButton.disabled = footerHandoffButton.disabled = true;
    try {
      const result = await request(`/api/cases/${id}/handoff`, {});
      if (id !== state.review?.id) return;
      applyReview(result);
      showToast("상담 인계가 완료되었습니다.");
    } catch (error) {
      if (id !== state.review?.id) return;
      reportError(error, $("directorError"));
      updateHandoffButtons();
    }
  }

  async function openSavedCase(id) {
    const version = ++viewVersion;
    try {
      const item = await request(`/api/cases/${id}`);
      if (version !== viewVersion || activeView !== "cases") return;
      clearPhotos();

      state.photos = Array.from({ length: item.photoCount }, (_, index) => ({
        id: String(index),
        url: roleUrl(`/api/cases/${item.id}/photos/${index}`).href
      }));
      state.primaryPhotoId = String(item.primaryIndex);
      state.suggestedStage = item.suggestedStage;

      $("analysisDate").textContent = formatTime(item.createdAt);
      $("backUploadButton").hidden = true;
      renderPatientGallery();
      applyReview(item);
      showView("result");
      watchReview();
    } catch (error) {
      if (version === viewVersion) reportError(error, $("casesError"));
    }
  }

  async function showCaseList() {
    if (!discardDraft()) return;
    showView("cases");
    const version = viewVersion;
    $("casesError").hidden = true;
    try {
      const cases = await request("/api/cases");
      if (version !== viewVersion) return;
      buildCaseList($("counselorCases"), cases, openSavedCase);
    } catch (error) {
      if (version === viewVersion) reportError(error, $("casesError"));
    }
  }

  function discardDraft() {
    const pending = !state.review && (state.photos.length > 0 || Object.values(patientFields).some(input => input.value.trim()));
    if (pending && !window.confirm("저장하지 않은 환자 정보와 선택한 사진을 지울까요? 촬영 원본은 유지됩니다.")) return false;
    clearAnalysisTimers();
    clearPhotos();
    return true;
  }

  function editUpload() {
    clearAnalysisTimers();
    state.patientDraft = null;
    state.galleryPhotoId = null;
    resetDirectorReview();
    renderUploadPhotos();
    showView("upload");
  }

  for (const id of ["diagnosisStartButton", "heroStartButton"]) {
    $(id).addEventListener("click", () => { if (discardDraft()) showView("upload"); });
  }
  if (/Mac|iPhone|iPad/.test(navigator.platform)) {
    $("captureShortcut").textContent = "⌃ + ⇧ + ⌘ + 4";
    $("pasteShortcut").textContent = "⌘ + V";
  }
  metricDefinitions.forEach(mountUploadGroup);
  selectPasteTarget(pasteMetric);
  document.addEventListener("paste", pasteScreenshots);
  $("primaryPhoto").addEventListener("change", event => {
    state.primaryPhotoId = event.target.value;
    state.galleryPhotoId = null;
  });
  // Prevent a drop between categories from replacing the page with a local file.
  for (const name of ["dragover", "drop"]) window.addEventListener(name, event => {
    if (activeView === "upload" && event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });

  for (const id of ["backHomeButton", "cancelUploadButton"]) {
    $(id).addEventListener("click", () => { if (discardDraft()) showView("home"); });
  }
  $("backUploadButton").addEventListener("click", editUpload);
  analyzeButton.addEventListener("click", startAnalysis);
  $("directorStartButton").addEventListener("click", startDirectorReview);
  $("notifyAgain").addEventListener("click", notifyAgain);
  $("caseListButton").addEventListener("click", showCaseList);
  $("refreshRequests").addEventListener("click", showCaseList);
  handoffButton.addEventListener("click", handoff);
  footerHandoffButton.addEventListener("click", handoff);
  // Only render printable content during the trusted confirmed-result action.
  function resultPage(record) {
    const result = record.result;
    const sheet = document.createElement("section");
    sheet.id = "confirmedReport";
    const node = (parent, tag, value, type) => {
      const item = document.createElement(tag);
      if (value) item.textContent = value;
      if (type) item.className = type;
      parent.append(item);
      return item;
    };
    function page(title) {
      const part = node(sheet, "article", "", "report-part");
      const header = node(part, "header");
      node(header, "b", "LESHINE   /   르샤인 두피센터");
      node(header, "span", "접수번호 " + record.ticket + "   ·   " + formatTime(result.confirmedAt));
      node(part, "h1", title);
      return part;
    }
    const main = page("두피 진단 결과");
    const data = stageData[result.stage];
    node(main, "h2", result.stage + "단계   " + data.name + "   ·   " + result.doctorName + " 확정");
    node(main, "p", data.summary);
    const pictures = node(main, "div", "", "report-photos");
    function photoURL(index) {
      return roleUrl("/api/cases/" + record.id + "/photos/" + index).href;
    }
    for (let i = 0; i < record.photoCount; i++) {
      const figure = node(pictures, "figure");
      const img = node(figure, "img");
      img.src = photoURL(i);
      img.alt = "촬영 사진 " + (i+1);
      const category = metricDefinitions.find(({ key }) => record.photoGroups?.[key].includes(i));
      const caption = category
        ? `사진 ${i+1} · ${category.label}${record.photoGroups[category.key][0] === i ? " 대표" : ""}`
        : img.alt + (record.primaryIndex === i ? " · 대표" : "");
      node(figure, "figcaption", caption);
    }
    const group = node(main, "div", "", "report-scores");
    for (const metric of metricDefinitions) {
      const score = result.scores[metric.key];
      const cell = node(group, "div");
      node(cell,"b", metric.label + "   " + score + " / 100");
      node(cell,"span", bandFor(score).label + " · 사진 " + (result.photoIndices[metric.key]+1));
      node(cell,"p",data.metrics[metric.key]);
    }
    node(main, "h2", "원장님 소견");
    node(main, "p", result.chart, "report-chart");
    const plan = treatmentGuidelines[result.stage];
    const treatment = node(main, "div", "", "report-plan");
    node(treatment, "h2", "권고 치료");
    node(treatment, "p", "기본 치료    " + plan.required + "   " + plan.count);
    node(treatment, "p", "강화 치료    " + plan.enhanced);
    const reference = page("두피 단계 비교");
    const copy = target => {
      const clone = document.querySelector(target).cloneNode(true);
      clone.removeAttribute("id");
      clone.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
      return clone;
    };
    reference.append(copy("#current-result .stage-reference"));
    const progression = copy("#progression");
    progression.querySelector('[data-progression-card="current"] img').src = photoURL(record.primaryIndex);
    reference.append(progression, copy("#healthy-comparison"));
    return sheet;
  }

  function clearPrint() {
    document.body.classList.remove("print-preview");
    $("confirmedReport")?.remove();
  }
  window.addEventListener("afterprint", clearPrint);
  window.addEventListener("pagehide", clearPrint);
  $("printButton").addEventListener("click", async (event) => {
    if (!event.isTrusted || activeView !== "result" || !state.review?.result || $("counselorWorkspace").hidden) return;
    const id = state.review.id;
    const version = viewVersion;
    const stillOpen = () => version === viewVersion && state.review?.id === id && activeView === "result" && !$("counselorWorkspace").hidden;
    $("printButton").disabled = true;
    let sheet;
    try {
      const record = await request("/api/cases/" + id);
      if (!stillOpen()) return;
      if (record.id !== id || !record.result || record.status !== "complete" || record.result.stage !== state.finalStage) throw new Error("확정된 진단을 다시 열어주세요.");
      sheet = resultPage(record);
      await Promise.all(Array.from(sheet.querySelectorAll("img"), img => img.decode()));
      if (!stillOpen()) return;
      clearPrint();
      document.body.appendChild(sheet);
      document.body.classList.add("print-preview");
      window.print();
    } catch (err) {
      if (stillOpen()) reportError(err.name === "EncodingError" ? new Error("인쇄할 사진을 불러올 수 없습니다. 접속을 확인하고 다시 시도해주세요.") : err, $("directorError"));
    } finally {
      if (sheet && sheet === $("confirmedReport")) clearPrint();
      if (stillOpen()) $("printButton").disabled = false;
    }
  });

  window.addEventListener("beforeunload", () => {
    state.photos.forEach((photo) => { if (photo.ownedUrl) URL.revokeObjectURL(photo.url); });
  });

  renderUploadPhotos();


  if (location.protocol === "file:") {
    $("launchNotice").hidden = false;
  } else {
    mountAccount("counselor", (user) => {
      $("counselorWorkspace").hidden = false;

    $("photoRule").textContent = "분석은 이 PC에서 진행합니다. 원장님께 요청할 때만 정보와 사진을 병원 서버에 암호화해 저장합니다. 원본과 캡처는 PC나 클립보드에 남을 수 있습니다.";
      const select = $("assignedDoctor");
      select.replaceChildren(...user.doctors.map((doctor) => {
        const option = new Option(doctor.active ? doctor.name : `${doctor.name} (미정)`, doctor.id);
        option.disabled = !doctor.active;
        return option;
      }));
      select.value = user.defaultDoctor;
      showView("home");
    }, () => {
      viewVersion++;
      clearAnalysisTimers();
      clearPhotos();
      $("counselorCases").replaceChildren();
      document.querySelectorAll("img[data-reference]").forEach(img => img.removeAttribute("src"));
      $("counselorWorkspace").hidden = true;
    });
  }
})();
