((scope) => {
  "use strict";

  const stages = ["2", "2+", "3", "3+", "4"];
  const defaultChartNote = "두피의 지루피부염 및 아토피성 피부염으로 인한 피부 장벽 기능 저하 및 손상 부위 보호를 위해 창상피복재(점착성투명창상피복재) 적용이 의학적으로 필요함.";
  const chartLimit = 4000;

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
  const bands = [
    { label: "심각", min: 0, max: 30, preset: 15 },
    { label: "중간", min: 31, max: 69, preset: 50 },
    { label: "정상", min: 70, max: 100, preset: 85 }
  ];

  const review = {
    stages, metrics, bands, getProgression, chartLimit, defaultChartNote, includesDefaultChartClaim,
    bandFor: (score) => bands.find(({ min, max }) => score >= min && score <= max),
    completeScores: (scores) => Boolean(scores && metrics.every(({ key }) =>
      Number.isInteger(scores[key]) && scores[key] >= 0 && scores[key] <= 100))
  };
  if (typeof module !== "undefined" && module.exports) module.exports = review;
  else scope.ScalpReview = review;
})(globalThis);
