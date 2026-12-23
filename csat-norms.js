/*!
 * CSAT 10-year norm table (2017~2026학년도 수능) — prototype reference data
 * ------------------------------------------------------------------------
 * 출처(웹 검증, 2026-12-23):
 *  - 국어·수학 표준점수 최고점 2017~2026: kicegg.com/blog-csat-top-scores.html
 *      (국어 139·134·150·140·144·149·134·150·139·147 / 수학가 130·130·133·134·137,
 *       2022~ 통합 147·145·148·140·139)
 *  - 1등급 컷(2022~2027 확정 평균) 및 사탐·과탐 평균: daeyip.com/csat/grade-cut
 *  - 영어 1등급 비율(절대평가, 2018~2026): 한국경제 2025-12-04 · 연합뉴스 2026-11-19
 *  - 2026학년도 과목별 1등급 컷: 능문 neungmun.com/exam/suneung/2026 · 평가원 채점 결과
 *  - 2025학년도(2024 시행) 및 2019~2021 국어·수학 최고점: 연합뉴스 표
 *
 * 확인하지 못한 값(추정/범위 표기):
 *  - 2017~2021학년도 사탐·과탐 과목별 1등급 컷은 통합 이전 체계 자료로 비교 가능한 확정치를
 *    확보하지 못해, 2022~2027학년도 확정값 평균을 사용한다.
 *  - 수학 최고점 평균은 2017~2021 가형과 2022~2026 통합을 이어 붙인 값이며, 통합 이후만 보면 143.8.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CsatNorms = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var YEARS = [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];

  var KOREAN_TOP = { 2017: 139, 2018: 134, 2019: 150, 2020: 140, 2021: 144, 2022: 149, 2023: 134, 2024: 150, 2025: 139, 2026: 147 };
  var MATH_TOP = { 2017: 130, 2018: 130, 2019: 133, 2020: 134, 2021: 137, 2022: 147, 2023: 145, 2024: 148, 2025: 140, 2026: 139 };
  var MATH_TOP_INTEGRATED = { 2022: 147, 2023: 145, 2024: 148, 2025: 140, 2026: 139 };

  // 2022~2027학년도 확정 1등급 컷 표준점수 (국어·수학·사탐 평균·과탐 평균)
  var GRADE1_CUT = {
    korean: { 2022: 131, 2023: 126, 2024: 133, 2025: 131, 2026: 133, 2027: 130 },
    math: { 2022: 137, 2023: 133, 2024: 133, 2025: 131, 2026: 128, 2027: 127 },
    social: { 2022: 65.1, 2023: 66.3, 2024: 65.2, 2025: 66.4, 2026: 66.6, 2027: 65.8 },
    science: { 2022: 66.0, 2023: 66.1, 2024: 68.1, 2025: 67.1, 2026: 66.5, 2027: 66.6 }
  };
  // 2026학년도 과목별 1등급 컷 (표준점수)
  var GRADE1_CUT_2026 = {
    life_ethics: 66, ethics_thought: 66, korean_geo: 68, world_geo: 68, east_asian: 65, world_hist: 68, economy: 68, politics: 65, social_culture: 65,
    physics1: 66, chem1: 67, bio1: 67, earth1: 65
  };
  // 영어 절대평가 1등급 비율(%) 2018~2026 (9개년)
  var ENGLISH_G1 = { 2018: 10.03, 2019: 5.30, 2020: 7.43, 2021: 12.66, 2022: 6.25, 2023: 7.83, 2024: 4.71, 2025: 6.22, 2026: 3.11 };

  function mean(o) {
    var k = Object.keys(o); var s = 0;
    for (var i = 0; i < k.length; i++) s += Number(o[k[i]]);
    return s / k.length;
  }
  function minMax(o) {
    var k = Object.keys(o); var mn = Infinity, mx = -Infinity;
    for (var i = 0; i < k.length; i++) { var v = Number(o[k[i]]); if (v < mn) mn = v; if (v > mx) mx = v; }
    return [mn, mx];
  }

  var koTop = mean(KOREAN_TOP), koTopMM = minMax(KOREAN_TOP);
  var maTop = mean(MATH_TOP), maTopMM = minMax(MATH_TOP);
  var maTopI = mean(MATH_TOP_INTEGRATED);
  var koCut = mean(GRADE1_CUT.korean), maCut = mean(GRADE1_CUT.math);
  var soCut = mean(GRADE1_CUT.social), scCut = mean(GRADE1_CUT.science);
  var enG1 = mean(ENGLISH_G1);

  // z = (표준점수 − 100) / 20 (국어·수학), (표준점수 − 50) / 10 (탐구)
  function zKICE(score) { return (score - 100) / 20; }
  function zTam(score) { return (score - 50) / 10; }
  // 영어 1등급 비율 → 정규분포 분위수 (상위 p% 경계 z)
  function invNormApprox(p) { // p = cumulative probability, Acklam approximation
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var q, r;
    if (p < 0.02425) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p <= 0.97575) { q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
    q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  var enG1Z = invNormApprox(1 - enG1 / 100); // top 7.06% → z ≈ 1.47

  var NORMS = {
    years: YEARS,
    periodLabel: '2017~2026학년도 수능 10개년',
    updatedAt: '2026-12-23',
    korean: {
      label: '국어', relative: true,
      topScoreMean: round1(koTop), topScoreMin: koTopMM[0], topScoreMax: koTopMM[1],
      grade1CutMean: round1(koCut), grade1Z: round2(zKICE(koCut)), topZ: round2(zKICE(koTop)),
      grade1CutYears: '2022~2027 확정 6개년 평균'
    },
    math: {
      label: '수학', relative: true,
      topScoreMean: round1(maTop), topScoreMeanIntegrated: round1(maTopI), topScoreMin: maTopMM[0], topScoreMax: maTopMM[1],
      grade1CutMean: round1(maCut), grade1Z: round2(zKICE(maCut)), topZ: round2(zKICE(maTop)),
      grade1CutYears: '2022~2027 확정 6개년 평균'
    },
    english: {
      label: '영어', relative: false, absolute: true,
      grade1RatioMean: round2(enG1), grade1Z: round2(enG1Z),
      grade1RatioYears: '절대평가 시행 2018~2026학년도 9개년 평균', absoluteCut: 90
    },
    science: {
      label: '과탐', relative: true,
      grade1CutMean: round1(scCut), grade1Z: round2(zTam(scCut)), topZ: 1.90,
      grade1CutYears: '2022~2027 확정 6개년 평균(과목 평균)'
    },
    social: {
      label: '사탐', relative: true,
      grade1CutMean: round1(soCut), grade1Z: round2(zTam(soCut)), topZ: 1.90,
      grade1CutYears: '2022~2027 확정 6개년 평균(과목 평균)'
    },
    raw: {
      koreanTop: KOREAN_TOP, mathTop: MATH_TOP, mathTopIntegrated: MATH_TOP_INTEGRATED,
      grade1Cut: GRADE1_CUT, grade1Cut2026: GRADE1_CUT_2026, englishGrade1Ratio: ENGLISH_G1
    },
    sources: [
      '국어·수학 표준점수 최고점 2014~2026: kicegg.com/blog-csat-top-scores.html',
      '1등급 컷(2022~2027 확정)·사탐·과탐 평균: daeyip.com/csat/grade-cut',
      '영어 1등급 비율: 한국경제 2025-12-04, 연합뉴스 2026-11-19',
      '2026학년도 과목별 1등급 컷: 한국교육과정평가원 채점 결과 · neungmun.com/exam/suneung/2026'
    ],
    caveats: [
      '수학 최고점 평균(138.3)은 2017~2021 가형과 2022~2026 통합을 이은 값이며, 통합 이후 5개년만 보면 143.8입니다.',
      '2017~2021학년도 탐구 과목별 1등급 컷은 통합 이전 체계로 확정치를 확보하지 못해 2022~2027 확정 평균을 사용했습니다.',
      '영어는 절대평가라 표준점수가 없어 1등급 비율(평균 7.06%, 상위 약 7.1% 경계 z≈1.47)을 기준으로 환산했습니다.'
    ]
  };

  function round1(v) { return Math.round(v * 10) / 10; }
  function round2(v) { return Math.round(v * 100) / 100; }

  return NORMS;
});
