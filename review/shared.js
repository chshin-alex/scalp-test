((scope) => {
  "use strict";

  const stages = ["2", "2+", "3", "3+", "4"];
  const defaultChartNote = "두피의 지루피부염 및 아토피성 피부염으로 인한 피부 장벽 기능 저하 및 손상 부위 보호를 위해 창상피복재(점착성투명창상피복재) 적용이 의학적으로 필요함.";
  const chartLimit = 4000;

  // The same normalization runs before analysis and again before persistence.
  function parsePatient(input) {
    if (input === undefined || input === null) return { patient: null };
    if (typeof input !== "object" || Array.isArray(input) ||
        Object.keys(input).some(k => k !== "name" && k !== "phone") ||
        typeof input.name !== "string" || typeof input.phone !== "string") {
      return { field: "name", error: "환자 이름과 전화번호를 함께 입력해 주세요." };
    }
    const name = input.name.normalize("NFC").trim().replace(/ +/g, " ");
    const raw = input.phone.normalize("NFKC").trim();
    if (!name && !raw) return { patient: null };
    if (input.name.length > 80 || !/^[\p{L}][\p{L}\p{M} .·'’\-]*$/u.test(name)) {
      return { field: "name", error: "환자 이름을 확인해 주세요. 이름은 80자까지 입력할 수 있습니다." };
    }
    // Keep leading zeros, convert +82 to the domestic form, retain other country codes.
    let phone = raw.replace(/[ ().-]/g, "");
    if (phone.startsWith("+82")) phone = "0" + phone.slice(3).replace(/^0/, "");
    const valid = phone.startsWith("010") ? /^010\d{8}$/.test(phone)
      : /^(?:0[1-9]\d{7,9}|\+[1-9]\d{7,14})$/.test(phone);
    if (input.phone.length > 32 || !valid) {
      return { field: "phone", error: "전화번호를 확인해 주세요. 휴대폰 번호는 010을 포함해 11자리로 입력해 주세요." };
    }
    return { patient: { name, phone } };
  }

  function patientPreview(patient) {
    if (!patient) return "";
    const letters = Array.from(patient.name.replace(/ /g, ""));
    const masked = letters.length === 1 ? "*" : letters[0] + "*" + (letters.length > 2 ? letters.at(-1) : "");
    return masked + " · " + patient.phone.slice(-4);
  }

  function includesDefaultChartClaim(text) {
    return text.includes(defaultChartNote) || /진료의가\s*직접\s*도포하였음/.test(text);
  }
  const progressionStages = [...stages, "4+"];

  function progressionDuration(transitions) {
    return `${transitions * 2}~${transitions * 4}개월`;
  }

  function getProgression(stage) {
    const index = progressionStages.indexOf(stage);
    const next = progressionStages[index + 1];
    if (index === -1 || !next) return null;

    const remaining = progressionStages.length - index - 2;
    return {
      next,
      nextDuration: progressionDuration(1),
      finalDuration: remaining > 0 ? progressionDuration(remaining) : null
    };
  }
  const metrics = [
    { key: "sensitivity", label: "민감성(붉음)", icon: "R" },
    { key: "scale", label: "각질", icon: "S" },
    { key: "oil", label: "유분", icon: "O" }
  ];
  const maxPhotosPerMetric = 3;

  // Each list references the original gallery order. The first index is the representative.
  function parsePhotoGroups(input, photoCount) {
    if (!Number.isInteger(photoCount) || photoCount < metrics.length || photoCount > metrics.length * maxPhotosPerMetric ||
        !input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== metrics.length) return null;
    const groups = {};
    const seen = new Set();
    for (const { key } of metrics) {
      const indices = input[key];
      if (!Object.hasOwn(input, key) || !Array.isArray(indices) ||
          indices.length < 1 || indices.length > maxPhotosPerMetric) return null;
      for (const index of indices) {
        if (!Number.isInteger(index) || index < 0 || index >= photoCount || seen.has(index)) return null;
        seen.add(index);
      }
      groups[key] = indices.slice();
    }
    return seen.size === photoCount ? groups : null;
  }

  const bands = [
    { label: "심각", min: 0, max: 30, preset: 15 },
    { label: "중간", min: 31, max: 69, preset: 50 },
    { label: "정상", min: 70, max: 100, preset: 85 }
  ];

  const review = {
    stages, metrics, bands, getProgression, chartLimit, defaultChartNote, includesDefaultChartClaim,
    parsePatient, patientPreview, maxPhotosPerMetric, parsePhotoGroups,
    bandFor: (score) => bands.find(({ min, max }) => score >= min && score <= max),
    completeScores: (scores) => Boolean(scores && metrics.every(({ key }) =>
      Number.isInteger(scores[key]) && scores[key] >= 0 && scores[key] <= 100))
  };
  if (typeof module !== "undefined" && module.exports) module.exports = review;
  else scope.ScalpReview = review;
})(globalThis);
