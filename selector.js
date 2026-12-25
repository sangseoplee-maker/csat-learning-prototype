/*!
 * 수능 5과목 적응형 출제·채점 엔진 (prototype)
 * ---------------------------------------------------------------------
 *  - 3PL IRT (5지선다 → 추측도 c = 0.20), 과목별 theta·SE 독립 EAP 추정
 *  - 응답 시간 가중치: 반감기 30일, 최근 90일 응답
 *  - 단원(unitCode) 숙련도 M_k = weighted mean(y_j − P_j(theta)), 반감기 21일
 *  - 취약 단원 Gain_k = −M_k × n_k × g (g = 표준점수 4점/문항 가정)
 *  - 과목별 추정 표준점수(100 + 20θ) · 백분위(정규분포 CDF) · 예상 등급 · 예상 전국 등수
 *  - 난이도 조절: 과목별 level 1~5 (기본 3 = 최근 10년 수능 표준점수 평균 수준)
 *      · level → 목표 난이도 b (shift: −0.9 / −0.45 / 0 / +0.45 / +0.9)
 *  - 미니테스트: 현재 theta에 맞춘 적응형(목표 정답률 ≈ 0.65)
 *  - 모의고사(풀셋/과목 단독): 과목별 난이도·출처 필터를 반영해 출제
 *  - 복습 간격 1·3·7·14·30일, 우선순위 착각 > 고질 > 일반 > 불안
 *  - 대결 Elo (첫 30판 K=32, 이후 K=16)
 *
 * Node: require('./selector.js') / Browser: window.CsatSelector
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./csat-norms.js'));
  } else {
    root.CsatSelector = factory(root.CsatNorms);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (NORMS) {
  'use strict';

  var DAY = 24 * 60 * 60 * 1000;
  var SUBJECTS = ['korean', 'english', 'math', 'science', 'social'];
  var SUBJECT_LABEL = { korean: '국어', english: '영어', math: '수학', science: '통합과학', social: '통합사회' };

  // 2028학년도 개편 세부과목 — 통합과학1·2 / 통합사회1·2 (선택과목 폐지)
  var SUBSUBJECTS = {
    science: [
      { key: 'sc1', label: '통합과학1' }, { key: 'sc2', label: '통합과학2' }
    ],
    social: [
      { key: 'is1', label: '통합사회1' }, { key: 'is2', label: '통합사회2' }
    ]
  };
  // 2028 공식 단원(16개) — 세부과목별 단원 칩
  var UNITS = {
    sc1: [
      { code: 'sc1_01', label: '과학의 기초' }, { code: 'sc1_02', label: '물질과 규칙성' }, { code: 'sc1_03', label: '시스템과 상호작용' }
    ],
    sc2: [
      { code: 'sc2_01', label: '변화와 다양성' }, { code: 'sc2_02', label: '환경과 에너지' }, { code: 'sc2_03', label: '과학과 미래 사회' }
    ],
    is1: [
      { code: 'is1_01', label: '통합적 관점' }, { code: 'is1_02', label: '인간, 사회, 환경과 행복' }, { code: 'is1_03', label: '자연환경과 인간' },
      { code: 'is1_04', label: '문화와 다양성' }, { code: 'is1_05', label: '생활공간과 사회' }
    ],
    is2: [
      { code: 'is2_01', label: '인권보장과 헌법' }, { code: 'is2_02', label: '사회정의와 불평등' }, { code: 'is2_03', label: '시장경제와 지속가능발전' },
      { code: 'is2_04', label: '세계화와 평화' }, { code: 'is2_05', label: '미래와 지속가능한 삶' }
    ]
  };
  var SUBSUBJECT_LABEL = {};
  Object.keys(SUBSUBJECTS).forEach(function (s) {
    SUBSUBJECTS[s].forEach(function (x) { SUBSUBJECT_LABEL[x.key] = x.label; });
  });
  function subSubjectOf(item) { return (item && item.subSubject) || null; }
  function subSubjectLabel(key) { return key ? (SUBSUBJECT_LABEL[key] || key) : ''; }
  function subSubjectKeys(subject) { return (SUBSUBJECTS[subject] || []).map(function (x) { return x.key; }); }

  var REVIEW_INTERVALS = [1, 3, 7, 14, 30];
  var THETA_HALFLIFE_DAYS = 30;
  var MASTERY_HALFLIFE_DAYS = 21;
  var RESPONSE_WINDOW_DAYS = 90;

  var MIN_VALID_N = 8;
  var BAND_MIN_N = 6;
  var WEAK_THRESHOLD = -0.10;
  var STRONG_THRESHOLD = 0.10;
  var Z_80 = 1.2816;
  var Z_90 = 1.645;

  var GUESSING = 0.20;       // 5지선다
  var G_PER_ITEM = 4;        // 표준점수 환산 가정(문항당 기대 이득)
  var NATIONAL_N = 500000;   // 예상 전국 등수 기준 인원(가상)
  var GRADE_CUTS = [4, 11, 23, 40, 60, 77, 89, 96, 100];  // 누적 상위 % 기준 1~9등급

  var DIFFICULTY_LEVELS = [
    { level: 1, label: '쉬움', shift: -0.9 },
    { level: 2, label: '조금 쉬움', shift: -0.45 },
    { level: 3, label: '10년 평균', shift: 0 },
    { level: 4, label: '어려움', shift: 0.45 },
    { level: 5, label: '최상', shift: 0.9 }
  ];

  var REVIEW_PRIORITY = { '착각': 0, '고질': 1, '일반': 2, '불안': 3 };

  var THETA_GRID = (function () {
    var g = [];
    for (var t = -4; t <= 4.0001; t += 0.05) g.push(Math.round(t * 1000) / 1000);
    return g;
  })();

  // ---------------------------------------------------------------- utils
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function round(v, d) { var p = Math.pow(10, d == null ? 2 : d); return Math.round(v * p) / p; }
  function nowOf(options) {
    if (options && typeof options === 'object' && typeof options.now === 'number') return options.now;
    if (typeof options === 'number') return options;
    return Date.now();
  }
  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function normalizeBank(bank) {
    if (Array.isArray(bank)) return bank;
    if (bank && Array.isArray(bank.items)) return bank.items;
    return [];
  }
  function subjectOf(item) { return (item && item.subject) || 'korean'; }
  function unitOf(item) { return (item && (item.unitCode || item.unit)) || ('subject.' + subjectOf(item)); }

  function erf(x) {
    var s = x < 0 ? -1 : 1; x = Math.abs(x);
    var t = 1 / (1 + 0.3275911 * x);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  function pnorm(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }

  // ---------------------------------------------------------------- item params
  function itemA(item) { return (typeof item.a === 'number' && item.a > 0) ? item.a : 1.0; }
  function itemC() { return GUESSING; }
  function itemB(item) {
    if (typeof item.b === 'number' && isFinite(item.b)) return item.b;
    var c = GUESSING;
    var p = 1 - clamp(Number(item.predictedWrongRate) || 0.35, 0.05, 0.95);
    if (p <= c + 0.02) p = c + 0.02;
    if (p >= 0.98) p = 0.98;
    return -Math.log((p - c) / (1 - p)) / itemA(item);
  }
  function prob3pl(theta, a, b, c) { return c + (1 - c) / (1 + Math.exp(-a * (theta - b))); }
  function probOfItem(item, theta) { return prob3pl(theta, itemA(item), itemB(item), itemC()); }
  function probFromResponse(r, theta) { return prob3pl(theta, r.a, r.b, r.c); }
  function fisherInfo(item, theta) {
    var a = itemA(item), c = GUESSING;
    var P = probOfItem(item, theta);
    if (P <= c + 1e-9 || P >= 1 - 1e-9) return 0;
    var Q = (P - c) / (1 - c);
    var dP = a * (1 - c) * Q * (1 - Q);
    return (dP * dP) / (P * (1 - P));
  }

  function levelShift(level) {
    var lv = clamp(Math.round(Number(level) || 3), 1, 5);
    for (var i = 0; i < DIFFICULTY_LEVELS.length; i++) if (DIFFICULTY_LEVELS[i].level === lv) return DIFFICULTY_LEVELS[i].shift;
    return 0;
  }
  function levelLabel(level) {
    var lv = clamp(Math.round(Number(level) || 3), 1, 5);
    for (var i = 0; i < DIFFICULTY_LEVELS.length; i++) if (DIFFICULTY_LEVELS[i].level === lv) return DIFFICULTY_LEVELS[i].label;
    return '10년 평균';
  }
  function defaultLevels() { return { korean: 3, english: 3, math: 3, science: 3, social: 3 }; }
  function normalizeLevels(levels) {
    var d = defaultLevels();
    if (levels && typeof levels === 'object') {
      for (var i = 0; i < SUBJECTS.length; i++) {
        var s = SUBJECTS[i];
        if (levels[s] != null) d[s] = clamp(Math.round(Number(levels[s]) || 3), 1, 5);
      }
    }
    return d;
  }

  // ---------------------------------------------------------------- profile
  function zeroMap(v) { return { korean: v, english: v, math: v, science: v, social: v }; }
  function createProfile(options) {
    var o = options || {};
    return {
      version: 1,
      createdAt: typeof o.now === 'number' ? o.now : null,
      priorMean: 0, priorSd: 1,
      theta: zeroMap(0), se: zeroMap(1), effN: zeroMap(0),
      responses: [], mastery: {}, reviewQueue: [], history: {}, trapHistory: [],
      streak: { correct: 0, wrong: 0 },
      stats: { totalSolved: 0, totalCorrect: 0, totalTimeSec: 0, sessions: 0 }
    };
  }

  function ensureProfile(profile) {
    var p = profile && typeof profile === 'object' ? JSON.parse(JSON.stringify(profile)) : createProfile();
    var base = createProfile();
    Object.keys(base).forEach(function (k) { if (p[k] === undefined || p[k] === null) p[k] = base[k]; });
    SUBJECTS.forEach(function (s) {
      if (typeof p.theta[s] !== 'number') p.theta[s] = 0;
      if (typeof p.se[s] !== 'number') p.se[s] = 1;
      if (typeof p.effN[s] !== 'number') p.effN[s] = 0;
    });
    if (!Array.isArray(p.responses)) p.responses = [];
    if (!Array.isArray(p.reviewQueue)) p.reviewQueue = [];
    if (!Array.isArray(p.trapHistory)) p.trapHistory = [];
    if (!p.history || typeof p.history !== 'object') p.history = {};
    if (!p.mastery || typeof p.mastery !== 'object') p.mastery = {};
    if (!p.streak) p.streak = { correct: 0, wrong: 0 };
    if (!p.stats) p.stats = { totalSolved: 0, totalCorrect: 0, totalTimeSec: 0, sessions: 0 };
    return p;
  }

  // ---------------------------------------------------------------- EAP theta
  function eapEstimate(responses, priorMean, priorSd) {
    var grid = THETA_GRID, n = grid.length;
    var logW = new Array(n), maxLog = -Infinity, i, j;
    for (i = 0; i < n; i++) {
      var th = grid[i];
      var logPrior = -0.5 * Math.pow((th - priorMean) / priorSd, 2);
      var logL = 0;
      for (j = 0; j < responses.length; j++) {
        var r = responses[j];
        var P = clamp(probFromResponse(r, th), 1e-9, 1 - 1e-9);
        logL += r.w * (r.correct ? Math.log(P) : Math.log(1 - P));
      }
      logW[i] = logL + logPrior;
      if (logW[i] > maxLog) maxLog = logW[i];
    }
    var den = 0, num = 0;
    for (var k = 0; k < n; k++) { var w = Math.exp(logW[k] - maxLog); logW[k] = w; den += w; num += w * grid[k]; }
    var mean = den > 0 ? num / den : priorMean;
    var varNum = 0;
    for (var m = 0; m < n; m++) varNum += logW[m] * Math.pow(grid[m] - mean, 2);
    var variance = den > 0 ? varNum / den : priorSd * priorSd;
    return { theta: mean, se: Math.sqrt(Math.max(variance, 1e-6)) };
  }

  function recompute(profile, now) {
    var p = profile;
    var t = typeof now === 'number' ? now : Date.now();
    var windowMs = RESPONSE_WINDOW_DAYS * DAY;
    var recent = [];
    for (var i = 0; i < p.responses.length; i++) {
      var r = p.responses[i];
      if (!r || typeof r.at !== 'number') continue;
      var age = t - r.at;
      if (age > windowMs) continue;
      var r2 = Object.assign({}, r);
      r2.subject = r.subject || 'korean';
      r2.days = age / DAY;
      r2.wTime = Math.pow(0.5, r2.days / THETA_HALFLIFE_DAYS);
      r2.w = r2.wTime;
      if (r2.groupId) r2.w *= 0.8;
      if (r2.calibrated === false) r2.w *= 0.7;
      recent.push(r2);
    }

    SUBJECTS.forEach(function (sub) {
      var rel = recent.filter(function (x) { return x.subject === sub; });
      var est = eapEstimate(rel, p.priorMean || 0, p.priorSd || 1);
      var effN = rel.reduce(function (s, x) { return s + x.w; }, 0);
      p.theta[sub] = round(est.theta, 4);
      p.se[sub] = round(est.se, 4);
      p.effN[sub] = round(effN, 3);
    });

    var groups = {};
    for (var g = 0; g < recent.length; g++) {
      var key = recent[g].unitCode || recent[g].subType || ('subject.' + recent[g].subject);
      (groups[key] = groups[key] || []).push(recent[g]);
    }
    var mastery = {};
    Object.keys(groups).forEach(function (key) {
      var rows = groups[key];
      var sub = rows[0].subject;
      var theta = p.theta[sub];
      var sumW = 0, sumWP = 0, sumWY = 0, sumW2PQ = 0, correct = 0, lastAt = 0;
      for (var j = 0; j < rows.length; j++) {
        var rr = rows[j];
        var w = Math.pow(0.5, rr.days / MASTERY_HALFLIFE_DAYS);
        if (rr.groupId) w *= 0.8;
        if (rr.calibrated === false) w *= 0.7;
        var P = clamp(probFromResponse(rr, theta), 1e-6, 1 - 1e-6);
        sumW += w; sumWP += w * P; sumWY += w * (rr.correct ? 1 : 0); sumW2PQ += w * w * P * (1 - P);
        if (rr.correct) correct += 1;
        if (rr.at > lastAt) lastAt = rr.at;
      }
      var nEff = sumW;
      var M = nEff > 0 ? (sumWY - sumWP) / nEff : 0;
      var seM = nEff > 0 ? Math.sqrt(sumW2PQ) / nEff : 0;
      var expectedAcc = nEff > 0 ? sumWP / nEff : 0.5;
      var attempts = rows.length;
      var displayAccuracy = (correct + 5 * expectedAcc) / (attempts + 5);
      var verdict = 'unknown';
      if (nEff >= MIN_VALID_N) {
        if (M <= WEAK_THRESHOLD && (M + Z_80 * seM) < 0) verdict = 'weak';
        else if (M >= STRONG_THRESHOLD && (M - Z_80 * seM) > 0) verdict = 'strong';
        else verdict = 'normal';
      }
      mastery[key] = {
        subType: key, subject: sub, M: round(M, 4), se: round(seM, 4), nEff: round(nEff, 3),
        attempts: attempts, correct: correct, expectedAcc: round(expectedAcc, 4),
        displayAccuracy: round(displayAccuracy, 4), verdict: verdict,
        label: nEff < MIN_VALID_N ? '아직 판단하기 일러요' : (nEff < 20 ? '잠정' : '확정'),
        lastAt: lastAt
      };
    });
    p.mastery = mastery;
    p.trapHistory = (p.trapHistory || []).filter(function (e) { return e && (t - e.at) <= 180 * DAY; });
    return p;
  }

  // ---------------------------------------------------------------- updateProfile
  function updateProfile(profile, item, isCorrect, timeSec, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var now = nowOf(opts);
    var p = ensureProfile(profile);
    var correct = !!isCorrect;
    var sub = subjectOf(item);
    var unitCode = unitOf(item);
    var time = Number(timeSec);
    if (!isFinite(time) || time < 0) time = 0;
    var flagged = !!opts.flagged;
    var chosenKey = opts.chosenKey || null;

    var response = {
      itemId: item.id, subject: sub, unitCode: unitCode, subType: unitCode, unit: item.unit || null,
      groupId: item.groupId || null, correct: correct, timeSec: time, at: now, flagged: flagged,
      chosenKey: chosenKey, a: itemA(item), b: itemB(item), c: itemC(),
      difficulty: clamp(Math.round(Number(item.difficulty) || 3), 1, 5),
      calibrated: false, sourceType: item.sourceType || 'original'
    };
    p.responses.push(response);
    if (p.responses.length > 4000) p.responses = p.responses.slice(p.responses.length - 4000);

    var h = p.history[item.id] || { timesSeen: 0, correctCount: 0, lastCorrect: null, lastAt: null, lastTimeSec: null };
    h.timesSeen += 1;
    if (correct) h.correctCount += 1;
    h.lastCorrect = correct; h.lastAt = now; h.lastTimeSec = time; h.lastFlagged = flagged;
    p.history[item.id] = h;

    if (correct) { p.streak.correct += 1; p.streak.wrong = 0; }
    else { p.streak.wrong += 1; p.streak.correct = 0; }

    if (!correct && chosenKey) {
      var ch = (item.choices || []).filter(function (x) { return x.key === chosenKey; })[0];
      if (ch && ch.trapType) p.trapHistory.push({ at: now, subType: unitCode, subject: sub, trapType: ch.trapType, itemId: item.id });
    }

    // spaced repetition
    var q = p.reviewQueue, qi = -1, i;
    for (i = 0; i < q.length; i++) if (q[i].itemId === item.id) { qi = i; break; }
    var rec = qi >= 0 ? q[qi] : null;

    if (!correct) {
      var chronic = !!(rec && (rec.lastResult === 'correct' || rec.stage > 0 || rec.chronic));
      var priority;
      if (chronic) priority = '고질';
      else if (flagged) priority = '일반';
      else priority = '착각';
      if (rec && rec.chronic) { chronic = true; priority = '고질'; }
      var entry = {
        itemId: item.id, subject: sub, unitCode: unitCode,
        dueAt: now + REVIEW_INTERVALS[0] * DAY, stage: 0, intervalDays: REVIEW_INTERVALS[0],
        priority: priority, chronic: chronic, flagged: flagged,
        addedAt: rec ? rec.addedAt : now, lastAt: now, lastResult: 'wrong'
      };
      if (qi >= 0) q[qi] = entry; else q.push(entry);
    } else if (rec) {
      if (rec.stage >= REVIEW_INTERVALS.length - 1) q.splice(qi, 1);
      else {
        rec.stage += 1; rec.intervalDays = REVIEW_INTERVALS[rec.stage];
        rec.dueAt = now + rec.intervalDays * DAY; rec.lastAt = now; rec.lastResult = 'correct';
      }
    } else if (flagged) {
      q.push({
        itemId: item.id, subject: sub, unitCode: unitCode, dueAt: now + 3 * DAY, stage: 0,
        intervalDays: 3, priority: '불안', chronic: false, flagged: true,
        addedAt: now, lastAt: now, lastResult: 'correct'
      });
    }

    p.stats.totalSolved = (p.stats.totalSolved || 0) + 1;
    p.stats.totalCorrect = (p.stats.totalCorrect || 0) + (correct ? 1 : 0);
    p.stats.totalTimeSec = round((p.stats.totalTimeSec || 0) + time, 1);

    recompute(p, now);
    return p;
  }

  function startSession(profile) {
    var p = ensureProfile(profile);
    p.stats.sessions = (p.stats.sessions || 0) + 1;
    return p;
  }

  // ---------------------------------------------------------------- estimation
  function gradeFromTopPercent(top) {
    for (var i = 0; i < GRADE_CUTS.length; i++) if (top <= GRADE_CUTS[i]) return i + 1;
    return 9;
  }
  function absoluteGrade(score) {
    if (score >= 90) return 1;
    if (score >= 80) return 2;
    if (score >= 70) return 3;
    if (score >= 60) return 4;
    if (score >= 50) return 5;
    if (score >= 40) return 6;
    if (score >= 30) return 7;
    if (score >= 20) return 8;
    return 9;
  }
  function expectedAccuracyFor(subject, theta, bank) {
    var list = normalizeBank(bank).filter(function (it) { return subjectOf(it) === subject; });
    if (!list.length) return null;
    var s = 0;
    for (var i = 0; i < list.length; i++) s += probOfItem(list[i], theta);
    return s / list.length;
  }

  function estimateSubject(profile, subject, bank) {
    var p = ensureProfile(profile);
    var theta = p.theta[subject], se = p.se[subject], effN = p.effN[subject];
    var std = round(clamp(100 + 20 * theta, 0, 200), 0);
    var half = Z_90 * 20 * se;
    var pct = clamp(pnorm(theta) * 100, 0, 100);
    var top = 100 - pct;
    var norm = NORMS && NORMS[subject] ? NORMS[subject] : {};
    var grade, accuracy = null, gradeBasis = '상대평가(상위 누적비율)';
    if (subject === 'english') {
      accuracy = bank ? expectedAccuracyFor('english', theta, bank) : null;
      if (accuracy != null) {
        grade = absoluteGrade(accuracy * 100);
        gradeBasis = '절대평가(예상 원점수 환산)';
      } else {
        grade = gradeFromTopPercent(top);
      }
    } else {
      grade = gradeFromTopPercent(top);
    }
    var rank = Math.max(1, Math.round(Math.min(1, Math.max(0, 1 - pnorm(theta))) * NATIONAL_N));
    if (pnorm(theta) < 1 / NATIONAL_N) rank = 1;
    return {
      subject: subject, label: SUBJECT_LABEL[subject],
      theta: round(theta, 3), se: round(se, 3), effN: round(effN, 2),
      standardScore: std,
      standardLow: round(clamp(100 + 20 * (theta - Z_90 * se), 0, 200), 0),
      standardHigh: round(clamp(100 + 20 * (theta + Z_90 * se), 0, 200), 0),
      percentile: round(pct, 1), topPercent: round(top, 1),
      grade: grade, gradeBasis: gradeBasis,
      accuracy: accuracy == null ? null : round(accuracy * 100, 1),
      rank: rank, total: NATIONAL_N,
      bandOnly: effN < BAND_MIN_N,
      grade1Z: norm.grade1Z || null
    };
  }

  function estimateAll(profile, bank) {
    var p = ensureProfile(profile);
    var subjects = {};
    SUBJECTS.forEach(function (s) { subjects[s] = estimateSubject(p, s, bank); });
    var active = SUBJECTS.filter(function (s) { return p.effN[s] > 0; });
    var theta = 0, se = 1, effN = 0;
    if (active.length) {
      theta = active.reduce(function (a, s) { return a + p.theta[s]; }, 0) / active.length;
      var varSum = active.reduce(function (a, s) { return a + p.se[s] * p.se[s]; }, 0);
      se = Math.sqrt(varSum) / active.length;
      effN = active.reduce(function (a, s) { return a + p.effN[s]; }, 0);
    }
    var pct = clamp(pnorm(theta) * 100, 0, 100);
    var top = 100 - pct;
    var overall = {
      subject: 'all', label: '전 과목 종합',
      theta: round(theta, 3), se: round(se, 3), effN: round(effN, 2),
      standardScore: round(clamp(100 + 20 * theta, 0, 200), 0),
      standardLow: round(clamp(100 + 20 * (theta - Z_90 * se), 0, 200), 0),
      standardHigh: round(clamp(100 + 20 * (theta + Z_90 * se), 0, 200), 0),
      percentile: round(pct, 1), topPercent: round(top, 1),
      grade: gradeFromTopPercent(top), gradeBasis: '전 과목 평균 기준',
      accuracy: null, rank: Math.max(1, Math.round((1 - pnorm(theta)) * NATIONAL_N)), total: NATIONAL_N,
      bandOnly: effN < BAND_MIN_N, activeSubjects: active.length
    };
    return { label: '추정 표준점수(비공식)', provisional: true, subjects: subjects, overall: overall, hasData: active.length > 0 };
  }

  // ---------------------------------------------------------------- weakness / gain
  function nkForUnit(unitCode, items) {
    var n = items.filter(function (it) { return unitOf(it) === unitCode; }).length;
    return n > 0 ? n : 5;
  }
  function getTagRanking(profile, bank, subject, subSubject) {
    var p = ensureProfile(profile);
    var items = normalizeBank(bank);
    var allowed = null;
    if (subSubject) {
      allowed = {};
      items.forEach(function (it) { if (subSubjectOf(it) === subSubject) allowed[unitOf(it)] = true; });
    }
    var rows = [];
    Object.keys(p.mastery).forEach(function (key) {
      var m = p.mastery[key];
      if (!m) return;
      if (subject && subject !== 'all' && m.subject !== subject) return;
      if (allowed && !allowed[key]) return;
      var nk = nkForUnit(key, items);
      var gain = -m.M * nk * G_PER_ITEM;
      var unitName = key;
      var hit = items.filter(function (it) { return unitOf(it) === key; })[0];
      if (hit && (hit.unitLabel || hit.unit)) {
        var ss = hit.subSubjectLabel || subSubjectLabel(hit.subSubject);
        var uname = hit.unitLabel || hit.unit;
        unitName = ss ? (ss + ' · ' + uname) : uname;
      }
      rows.push(Object.assign({}, m, { subType: key, unitName: unitName, nk: round(nk, 2), gain: round(gain, 1) }));
    });
    rows.sort(function (a, b) {
      var aw = a.verdict === 'weak' ? 0 : 1, bw = b.verdict === 'weak' ? 0 : 1;
      if (aw !== bw) return aw - bw;
      if (aw === 0) return b.gain - a.gain;
      return a.M - b.M;
    });
    return rows;
  }
  function getWeakTags(profile, bank, limit, subject, subSubject) {
    return getTagRanking(profile, bank, subject, subSubject).filter(function (r) { return r.verdict === 'weak'; }).slice(0, limit || 3);
  }
  function getTrapPatterns(profile, now) {
    var p = ensureProfile(profile);
    var t = typeof now === 'number' ? now : Date.now();
    var counts = {};
    (p.trapHistory || []).forEach(function (e) {
      if (!e || !e.trapType) return;
      var age = t - e.at;
      if (age > 30 * DAY) return;
      var c = counts[e.trapType] = counts[e.trapType] || { trapType: e.trapType, count30: 0, count7: 0, lastAt: e.at, items: [] };
      c.count30 += 1;
      if (age <= 7 * DAY) c.count7 += 1;
      if (e.at > c.lastAt) c.lastAt = e.at;
      if (c.items.indexOf(e.itemId) < 0) c.items.push(e.itemId);
    });
    return Object.keys(counts).map(function (k) {
      var c = counts[k]; c.repeat = c.count30 >= 3 || c.count7 >= 2; return c;
    }).sort(function (a, b) { return b.count30 - a.count30; });
  }

  // ---------------------------------------------------------------- review / selection helpers
  function reviewDueSorted(profile, now, subject, subSubject, bank) {
    var allowed = null;
    if (subSubject && bank) {
      allowed = {};
      normalizeBank(bank).forEach(function (it) { if (subSubjectOf(it) === subSubject) allowed[it.id] = true; });
    }
    return (profile.reviewQueue || [])
      .filter(function (e) { return e && e.dueAt <= now && (!subject || subject === 'all' || e.subject === subject) && (!allowed || allowed[e.itemId]); })
      .sort(function (a, b) {
        var pa = REVIEW_PRIORITY[a.priority] == null ? 9 : REVIEW_PRIORITY[a.priority];
        var pb = REVIEW_PRIORITY[b.priority] == null ? 9 : REVIEW_PRIORITY[b.priority];
        if (pa !== pb) return pa - pb;
        return a.dueAt - b.dueAt;
      });
  }
  function nextDueAt(profile, now) {
    var best = null;
    (profile.reviewQueue || []).forEach(function (e) { if (e && e.dueAt > now && (best === null || e.dueAt < best)) best = e.dueAt; });
    return best;
  }
  function seenSet(profile) {
    var set = {};
    Object.keys(profile.history || {}).forEach(function (id) { if (profile.history[id] && profile.history[id].timesSeen > 0) set[id] = true; });
    return set;
  }
  function allocateEven(total, keys) {
    var out = {}, base = Math.floor(total / keys.length), rem = total - base * keys.length, i;
    for (i = 0; i < keys.length; i++) out[keys[i]] = base + (i < rem ? 1 : 0);
    return out;
  }

  /* Pick n adaptive items from a single-subject pool (target P ≈ 0.65 for theta). */
  function pickAdaptive(pool, profile, subject, n, opts) {
    opts = opts || {};
    var theta = profile.theta[subject];
    var seen = seenSet(profile);
    var dueIds = opts.dueIds || {};
    var weakUnits = opts.weakUnits || [];
    var rng = opts.rng || Math.random;
    var picked = [], used = {}, unitCount = {};
    function add(it, reason) { picked.push({ item: it, reason: reason }); used[it.id] = true; var u = unitOf(it); unitCount[u] = (unitCount[u] || 0) + 1; }
    function unitOk(it) { return (unitCount[unitOf(it)] || 0) < Math.max(2, Math.ceil(n / 2)); }

    // 1) due review (max 1)
    for (var i = 0; i < pool.length && picked.length < n; i++) {
      if (dueIds[pool[i].id]) add(pool[i], '간격 복습');
    }
    if (picked.length > 1) picked.length = 1;
    // 2) weak units (max 2)
    for (var w = 0; w < weakUnits.length && picked.length < n; w++) {
      var cands = pool.filter(function (it) { return unitOf(it) === weakUnits[w] && !used[it.id] && !seen[it.id]; });
      cands.sort(function (a, b) { return Math.abs(probOfItem(a, theta) - 0.68) - Math.abs(probOfItem(b, theta) - 0.68); });
      var take = Math.min(2, cands.length, n - picked.length);
      for (var k = 0; k < take; k++) if (unitOk(cands[k])) add(cands[k], '약점 집중');
    }
    // 3) fill by closeness to target P = 0.65
    var rest = pool.filter(function (it) { return !used[it.id]; }).map(function (it) {
      var P = probOfItem(it, theta);
      return { it: it, seen: seen[it.id] ? 1 : 0, dist: Math.abs(P - 0.65), info: fisherInfo(it, theta), r: rng() };
    });
    rest.sort(function (a, b) {
      if (a.seen !== b.seen) return a.seen - b.seen;
      var ua = unitCount[unitOf(a.it)] || 0, ub = unitCount[unitOf(b.it)] || 0;
      if (ua !== ub) return ua - ub;
      if (Math.abs(a.dist - b.dist) > 0.04) return a.dist - b.dist;
      return b.info - a.info;
    });
    for (var j = 0; j < rest.length && picked.length < n; j++) {
      if (used[rest[j].it.id]) continue;
      add(rest[j].it, '적정 난도');
    }
    // 4) if still short, relax seen filter (recycle least recently seen)
    if (picked.length < n) {
      var hist = profile.history || {};
      var rec = pool.filter(function (it) { return !used[it.id]; }).sort(function (a, b) {
        return ((hist[a.id] && hist[a.id].lastAt) || 0) - ((hist[b.id] && hist[b.id].lastAt) || 0);
      });
      for (var r = 0; r < rec.length && picked.length < n; r++) add(rec[r], '적정 난도');
    }
    return picked;
  }

  /* selectSession(bank, profile, {mode, subject, size, unitCode, now, rng}) */
  function selectSession(bank, profile, options) {
    var opts = options || {};
    var items = normalizeBank(bank).filter(function (it) { return it && it.status === 'active'; });
    var p = ensureProfile(profile);
    var now = nowOf(opts);
    var rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    var mode = opts.mode || 'mini';
    var subject = opts.subject || 'all';
    var subSubject = opts.subSubject || null;
    var pool = subject === 'all' ? items : items.filter(function (it) { return subjectOf(it) === subject; });
    if (subSubject) pool = pool.filter(function (it) { return subSubjectOf(it) === subSubject; });
    var meta = { mode: mode, subject: subject, subSubject: subSubject, requestedSize: opts.size || 0, generatedAt: now, notes: [] };

    if (mode === 'review') {
      var due = reviewDueSorted(p, now, subject, subSubject, items);
      var byId = {}; items.forEach(function (it) { byId[it.id] = it; });
      var chosen = [];
      var limit = opts.size || 10;
      for (var i = 0; i < due.length && chosen.length < limit; i++) {
        var it = byId[due[i].itemId];
        if (it) chosen.push(Object.assign({}, it, { selectionReason: '간격 복습' }));
      }
      meta.size = chosen.length;
      meta.nextDueAt = nextDueAt(p, now);
      if (!chosen.length) meta.emptyReason = 'no_due_review';
      return { items: chosen, meta: meta };
    }

    if (mode === 'unit' || mode === 'weakTag') {
      var code = opts.unitCode || opts.subType;
      var up = pool.filter(function (it) { return unitOf(it) === code; });
      var seenU = seenSet(p);
      up = shuffle(up, rng).sort(function (a, b) {
        var sa = seenU[a.id] ? 1 : 0, sb = seenU[b.id] ? 1 : 0;
        if (sa !== sb) return sa - sb;
        return fisherInfo(b, p.theta[subjectOf(b)]) - fisherInfo(a, p.theta[subjectOf(a)]);
      }).slice(0, opts.size || 5);
      meta.unitCode = code; meta.size = up.length;
      if (!up.length) meta.emptyReason = 'no_items_for_unit';
      return { items: up.map(function (x) { return Object.assign({}, x, { selectionReason: '약점 집중' }); }), meta: meta };
    }

    if (mode === 'weak') {
      var sizeW = opts.size || 5;
      var weakTags = getWeakTags(p, pool, 2, subject === 'all' ? null : subject, subSubject);
      var dueIds = {};
      reviewDueSorted(p, now, subject, subSubject, items).slice(0, 1).forEach(function (e) { dueIds[e.itemId] = true; });
      var units = weakTags.map(function (t) { return t.subType; });
      var pickedW = pickAdaptive(pool, p, subject === 'all' ? 'korean' : subject, sizeW, { dueIds: dueIds, weakUnits: units, rng: rng });
      // when 'all', pickAdaptive used one theta; re-pick per subject for fairness
      if (subject === 'all') {
        pickedW = [];
        var allocW = allocateEven(sizeW, SUBJECTS);
        SUBJECTS.forEach(function (s) {
          var sp = items.filter(function (it) { return subjectOf(it) === s; });
          pickedW = pickedW.concat(pickAdaptive(sp, p, s, allocW[s], { rng: rng }));
        });
      }
      meta.size = pickedW.length;
      if (!weakTags.length) meta.notes.push('아직 판정된 약점 단원이 없어 실력에 맞는 문항으로 채웠어요.');
      return { items: shuffle(pickedW, rng).map(function (r) { return Object.assign({}, r.item, { selectionReason: r.reason }); }), meta: meta };
    }

    // default: mini test (adaptive)
    var size = opts.size || (subject === 'all' ? 10 : 5);
    var out = [];
    var alloc = subject === 'all' ? allocateEven(size, SUBJECTS) : (function () { var o = {}; o[subject] = size; return o; })();
    Object.keys(alloc).forEach(function (s) {
      if (!alloc[s]) return;
      var sp = items.filter(function (it) { return subjectOf(it) === s; });
      if (subSubject) sp = sp.filter(function (it) { return subSubjectOf(it) === subSubject; });
      var dueIds2 = {};
      reviewDueSorted(p, now, s, subSubject, items).forEach(function (e) { dueIds2[e.itemId] = true; });
      var weak = getWeakTags(p, sp, 1, s, subSubject).map(function (t) { return t.subType; });
      var got = pickAdaptive(sp, p, s, alloc[s], { dueIds: dueIds2, weakUnits: weak, rng: rng });
      out = out.concat(got);
    });
    meta.size = out.length;
    meta.alloc = alloc;
    return { items: out.map(function (r) { return Object.assign({}, r.item, { selectionReason: r.reason }); }), meta: meta };
  }

  /* Pick n items for a subject exam at a chosen difficulty level (target b band). */
  function pickForExam(pool, profile, subject, n, level, rng) {
    var targetB = levelShift(level);
    var theta = profile.theta[subject];
    var seen = seenSet(profile);
    var picked = [], used = {}, unitCount = {};
    var cands = pool.map(function (it) {
      return { it: it, seen: seen[it.id] ? 1 : 0, b: itemB(it), info: fisherInfo(it, theta), r: rng() };
    });
    while (picked.length < n) {
      var best = null, bestKey = Infinity;
      for (var i = 0; i < cands.length; i++) {
        var c = cands[i];
        if (used[c.it.id]) continue;
        var u = unitOf(c.it);
        var uc = unitCount[u] || 0;
        // 주 단위 분산: 같은 단원이 너무 많이 뽑히지 않게 약한 벌점
        var key = c.seen * 6 + uc * 0.55 + Math.abs(c.b - targetB) + c.r * 0.05;
        if (key < bestKey) { bestKey = key; best = c; }
      }
      if (!best) break;
      used[best.it.id] = true;
      unitCount[unitOf(best.it)] = (unitCount[unitOf(best.it)] || 0) + 1;
      picked.push({ item: best.it, reason: '모의고사 출제' });
    }
    return picked;
  }

  /* buildMockTest(bank, profile, config, rng) — 풀셋(5과목) 또는 과목 단독 */
  function buildMockTest(bank, profile, config, rng) {
    var cfg = config || {};
    var p = ensureProfile(profile);
    var R = typeof rng === 'function' ? rng : Math.random;
    var mode = cfg.mode === 'subject' ? 'subject' : 'full';
    var subject = mode === 'subject' ? (cfg.subject || 'korean') : 'all';
    var count = Math.max(1, Math.round(Number(cfg.count) || (mode === 'full' ? 30 : 6)));
    var sourceFilter = cfg.sourceFilter || 'all';
    var subSubject = mode === 'subject' ? (cfg.subSubject && cfg.subSubject !== 'all' ? cfg.subSubject : null) : null;
    var levels = normalizeLevels(cfg.levels);
    var items = normalizeBank(bank).filter(function (it) { return it && it.status === 'active'; });
    if (sourceFilter !== 'all') items = items.filter(function (it) { return (it.sourceType || 'original') === sourceFilter; });
    var pool = mode === 'subject'
      ? items.filter(function (it) { return subjectOf(it) === subject && (!subSubject || subSubjectOf(it) === subSubject); })
      : items;

    var pickedAll = [];
    var notices = [];
    if (mode === 'full') {
      var alloc = allocateEven(count, SUBJECTS);
      SUBJECTS.forEach(function (s) {
        var sp = pool.filter(function (it) { return subjectOf(it) === s; });
        var want = alloc[s];
        if (sp.length < want) { notices.push(SUBJECT_LABEL[s] + ' 문항이 ' + sp.length + '개뿐이라 ' + sp.length + '문항으로 조정했어요.'); want = sp.length; }
        if (!want) return;
        pickedAll = pickedAll.concat(pickForExam(sp, p, s, want, levels[s], R));
      });
      // 과목 순서(국어 → 영어 → 수학 → 과탐 → 사탐) 유지
      pickedAll.sort(function (a, b) { return SUBJECTS.indexOf(subjectOf(a.item)) - SUBJECTS.indexOf(subjectOf(b.item)); });
    } else {
      if (pool.length < count) { notices.push(SHORT_SUBJECT_NOTICE(subject, pool.length, subSubject)); count = pool.length; }
      pickedAll = pickForExam(pool, p, subject, count, levels[subject], R);
    }

    var subjCounts = {};
    pickedAll.forEach(function (x) { var s = subjectOf(x.item); subjCounts[s] = (subjCounts[s] || 0) + 1; });
    var timeLimitSec = pickedAll.reduce(function (a, x) { return a + (Number(x.item.timeTargetSec) || 60); }, 0);

    return {
      items: pickedAll.map(function (x) { return Object.assign({}, x.item, { selectionReason: x.reason }); }),
      meta: {
        mode: mode, subject: subject, subSubject: subSubject, requestedCount: Number(cfg.count) || count, count: pickedAll.length,
        sourceFilter: sourceFilter, levels: levels, subjectCounts: subjCounts,
        timeLimitSec: timeLimitSec, notices: notices,
        timeTargetSec: timeLimitSec
      }
    };
  }
  function SHORT_SUBJECT_NOTICE(subject, len, subSubject) {
    var name = subSubject ? subSubjectLabel(subSubject) : SUBJECT_LABEL[subject];
    return name + ' 문항이 ' + len + '개뿐이라 ' + len + '문항으로 출제해요. (프로토타입 샘플 은행)';
  }

  // ---------------------------------------------------------------- expected accuracy preview
  function expectedAccuracy(items, profile, subject) {
    var list = normalizeBank(items);
    if (!list.length) return 0;
    var p = ensureProfile(profile);
    var s = 0;
    for (var i = 0; i < list.length; i++) s += probOfItem(list[i], p.theta[subjectOf(list[i])]);
    return s / list.length;
  }

  // ---------------------------------------------------------------- battle elo
  function battleElo(rating, opponentRating, score, gamesPlayed) {
    var K = (gamesPlayed || 0) < 30 ? 32 : 16;
    var expected = 1 / (1 + Math.pow(10, (opponentRating - rating) / 400));
    var next = Math.round(rating + K * (score - expected));
    return { rating: next, delta: next - rating, K: K, expected: round(expected, 4) };
  }

  return {
    SUBJECTS: SUBJECTS, SUBJECT_LABEL: SUBJECT_LABEL, NORMS: NORMS,
    SUBSUBJECTS: SUBSUBJECTS, SUBSUBJECT_LABEL: SUBSUBJECT_LABEL, UNITS: UNITS,
    subSubjectOf: subSubjectOf, subSubjectLabel: subSubjectLabel, subSubjectKeys: subSubjectKeys,
    DIFFICULTY_LEVELS: DIFFICULTY_LEVELS, NATIONAL_N: NATIONAL_N,
    defaultLevels: defaultLevels, normalizeLevels: normalizeLevels,
    levelShift: levelShift, levelLabel: levelLabel,
    itemA: itemA, itemB: itemB, itemC: itemC, probOfItem: probOfItem, prob3pl: prob3pl, fisherInfo: fisherInfo,
    createProfile: createProfile, ensureProfile: ensureProfile, recompute: recompute,
    updateProfile: updateProfile, startSession: startSession,
    estimateSubject: estimateSubject, estimateAll: estimateAll,
    getTagRanking: getTagRanking, getWeakTags: getWeakTags, getTrapPatterns: getTrapPatterns,
    reviewDueSorted: reviewDueSorted, nextDueAt: nextDueAt,
    selectSession: selectSession, buildMockTest: buildMockTest,
    expectedAccuracy: expectedAccuracy, pnorm: pnorm, absoluteGrade: absoluteGrade,
    gradeFromTopPercent: gradeFromTopPercent, battleElo: battleElo,
    round: round, clamp: clamp
  };
});
