"use strict";

/* ==========================================================================
   Тренажер к сессии — Налоги РК + ИЦБ (Static GitHub Pages Ready)
   All paths are strictly relative ("./data/...").
   ========================================================================== */

const GEMINI_STORAGE_KEY = "session_prep_gemini_key";
const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const state = {
  taxesBank: null,
  cheatsheet: null,
  icbBank: null,
  loadError: null,

  // Active header tab: "test" | "cheatsheet"
  activeTab: "test",
  // Selected discipline on start screen: "taxes" | "icb"
  selectedSubject: "taxes",
  // Sub-view inside "test" tab: "start" | "exam" | "results" | "icb_cases_catalog" | "icb_theory_catalog"
  testView: "start",
  navExpandedMobile: false,

  // Taxes config
  taxesConfig: {
    questionCount: 30,
    durationMinutes: 40,
    selectedTopics: [],
    mode: "exam", // "exam" | "training"
    shuffleOptions: true,
  },

  // ICB config
  icbConfig: {
    icbTab: "simulator", // "simulator" | "sections"
    durationMinutes: 60,
    mode: "exam", // "exam" | "training"
    shuffleOptions: true,
    sectionDrillMode: "training", // default for section drills
  },

  // Search/expand states for Шпаргалка & ICB catalogs
  cheatSearch: "",
  cheatExpandAll: false,
  catalogSearch: "",
  catalogExpandAll: false,

  // Active exam/training session
  session: null,
  timerIntervalId: null,
};

// --------------------------------------------------------------------------
// Utilities
// --------------------------------------------------------------------------

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightText(text, query) {
  const safe = escapeHtml(text);
  const q = (query || "").trim();
  if (!q) return safe;
  const re = new RegExp(`(${escapeRegExp(escapeHtml(q))})`, "gi");
  return safe.replace(re, '<mark class="hl">$1</mark>');
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sampleArray(arr, count) {
  return shuffleArray(arr).slice(0, Math.min(count, arr.length));
}

function formatDuration(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatScore(val) {
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function setsEqual(arrA, arrB) {
  const a = new Set(arrA || []);
  const b = new Set(arrB || []);
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

function getApiKey() {
  try {
    return (localStorage.getItem(GEMINI_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

function setApiKey(key) {
  try {
    const clean = (key || "").trim();
    if (clean) localStorage.setItem(GEMINI_STORAGE_KEY, clean);
    else localStorage.removeItem(GEMINI_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function updateAiStatusIndicator() {
  const hasKey = Boolean(getApiKey());
  const dot = document.getElementById("aiStatusDot");
  const statusText = document.getElementById("aiKeyStatusText");
  if (dot) dot.classList.toggle("active", hasKey);
  if (statusText) {
    statusText.textContent = hasKey
      ? `Ключ сохранен в браузере. Активированы кнопки проверки и объяснений (${GEMINI_MODEL}).`
      : "Ключ не задан. Все тесты, шпаргалка, каталоги и самопроверка полностью работают без ключа.";
  }
}

// --------------------------------------------------------------------------
// Data Loading (strictly relative ./data/*.json paths)
// --------------------------------------------------------------------------

async function loadAllData() {
  try {
    const [taxesRes, cheatRes, icbRes] = await Promise.all([
      fetch("./data/taxes.json", { cache: "no-cache" }),
      fetch("./data/cheatsheet.json", { cache: "no-cache" }),
      fetch("./data/icb.json", { cache: "no-cache" }),
    ]);

    if (!taxesRes.ok) throw new Error(`Не удалось загрузить ./data/taxes.json (HTTP ${taxesRes.status})`);
    if (!cheatRes.ok) throw new Error(`Не удалось загрузить ./data/cheatsheet.json (HTTP ${cheatRes.status})`);
    if (!icbRes.ok) throw new Error(`Не удалось загрузить ./data/icb.json (HTTP ${icbRes.status})`);

    const [taxesRaw, cheatRaw, icbRaw] = await Promise.all([
      taxesRes.json(),
      cheatRes.json(),
      icbRes.json(),
    ]);

    const taxesMcq = (taxesRaw.questions || []).filter((q) => q.type === "mcq");
    const taxesTopics = [];
    for (const q of taxesMcq) {
      if (q.topic && !taxesTopics.includes(q.topic)) taxesTopics.push(q.topic);
    }

    state.taxesBank = {
      title: taxesRaw.title || "Налогообложение РК (Налоги)",
      shortTitle: "Налоги РК",
      aiPersona: taxesRaw.ai_persona || "опытный преподаватель по курсу «Налоги и налогообложение РК»",
      questions: taxesMcq,
      topics: taxesTopics,
      warningCount: taxesMcq.filter((q) => Boolean(q.warning)).length,
    };

    state.cheatsheet = cheatRaw;

    state.icbBank = {
      title: icbRaw.title || "Инвестиции в ценные бумаги (ИЦБ)",
      shortTitle: "ИЦБ",
      aiPersona: "опытный преподаватель по курсу «Инвестиции в ценные бумаги»",
      bigTheoryIntro: icbRaw.big_theory_intro || [],
      bigTheoryRubric: icbRaw.big_theory_rubric || [],
      bigTheory: icbRaw.big_theory || [],
      testTheory: icbRaw.test_theory || [],
      testCalc: icbRaw.test_calc || [],
      cases: icbRaw.cases || [],
    };

    state.loadError = null;
  } catch (err) {
    console.error("Data loading failed:", err);
    state.loadError = err.message || String(err);
  }
  render();
}

// --------------------------------------------------------------------------
// Session Builders (Taxes, ICB Simulator, ICB Section Drills, Retry Mistakes)
// --------------------------------------------------------------------------

function makeTaxesMcqItem(q, shuffleOptions) {
  return {
    kind: "mcq",
    id: q.id,
    topic: q.topic || "Налоги РК",
    question: q.question,
    options: shuffleOptions ? shuffleArray(q.options) : [...q.options],
    isMultiSelect: false,
    correctAnswers: [q.correct_answer],
    warning: q.warning || null,
    formula: null,
    calculation: null,
    explanation: null,
    raw: q,
    rawOrigin: "taxes",
  };
}

function makeIcbTheoryItem(q, shuffleOptions) {
  return {
    kind: "mcq",
    id: q.id,
    topic: q.is_multi_select ? "Теория · Несколько ответов" : "Теория ИЦБ",
    question: q.question,
    options: shuffleOptions ? shuffleArray(q.options) : [...q.options],
    isMultiSelect: Boolean(q.is_multi_select),
    correctAnswers: Array.isArray(q.correct_answers) ? q.correct_answers : [q.correct_answer],
    warning: null,
    formula: null,
    calculation: null,
    explanation: q.explanation || null,
    raw: q,
    rawOrigin: "icb_theory",
  };
}

function makeIcbCalcItem(q, shuffleOptions) {
  return {
    kind: "mcq",
    id: q.id,
    topic: "Расчетная задача ИЦБ",
    question: q.question,
    options: shuffleOptions ? shuffleArray(q.options) : [...q.options],
    isMultiSelect: false,
    correctAnswers: [q.correct_answer],
    warning: null,
    formula: q.formula || null,
    calculation: q.calculation || null,
    explanation: null,
    raw: q,
    rawOrigin: "icb_calc",
  };
}

function makeIcbBigTheoryItem(bt) {
  return {
    kind: "big_theory",
    id: bt.id,
    title: `Объемная теория · Тема #${bt.number}`,
    topic: bt.topic,
    requirements: bt.requirements,
    maxPoints: 30,
    raw: bt,
  };
}

function makeIcbCaseItem(cs) {
  return {
    kind: "case",
    id: cs.id,
    title: cs.title,
    section: cs.section || "Кейс ИЦБ",
    pages: cs.pages || "",
    condition: cs.condition,
    solutionSteps: cs.solution_steps || [],
    conclusion: cs.conclusion || "",
    maxPoints: 30,
    raw: cs,
  };
}

function startTaxesSession() {
  const bank = state.taxesBank;
  const cfg = state.taxesConfig;
  let pool = bank.questions;
  if (cfg.selectedTopics.length > 0) {
    const allowed = new Set(cfg.selectedTopics);
    pool = pool.filter((q) => allowed.has(q.topic));
  }
  const count = Math.max(1, Math.min(cfg.questionCount, pool.length));
  const items = sampleArray(pool, count).map((q) => makeTaxesMcqItem(q, cfg.shuffleOptions));

  initSession({
    subjectId: "taxes",
    subjectTitle: bank.title,
    subjectShortTitle: bank.shortTitle,
    aiPersona: bank.aiPersona,
    sessionLabel: cfg.mode === "exam" ? "Экзамен" : "Тренировка",
    mode: cfg.mode,
    shuffleOptions: cfg.shuffleOptions,
    isMixedIcb: false,
    isRetryMistakes: false,
    mcqMaxPoints: null,
    durationSeconds: Math.max(0, Number(cfg.durationMinutes) || 0) * 60,
    items,
  });
}

function startIcbSimulatorSession() {
  const bank = state.icbBank;
  const cfg = state.icbConfig;

  const pickedCalc = sampleArray(bank.testCalc, 7).map((q) => makeIcbCalcItem(q, cfg.shuffleOptions));
  const pickedTheory = sampleArray(bank.testTheory, 3).map((q) => makeIcbTheoryItem(q, cfg.shuffleOptions));
  const mixedTests = shuffleArray([...pickedCalc, ...pickedTheory]);

  const pickedBigTheory = sampleArray(bank.bigTheory, 1).map(makeIcbBigTheoryItem);
  const pickedCase = sampleArray(bank.cases, 1).map(makeIcbCaseItem);

  const items = [...mixedTests, ...pickedBigTheory, ...pickedCase];

  initSession({
    subjectId: "icb",
    subjectTitle: bank.title,
    subjectShortTitle: "ИЦБ",
    aiPersona: bank.aiPersona,
    sessionLabel: "Симулятор экзамена",
    mode: cfg.mode,
    shuffleOptions: cfg.shuffleOptions,
    isMixedIcb: true,
    isRetryMistakes: false,
    mcqMaxPoints: 40, // 10 tests × 4 pts = 40; big theory = 30; case = 30 -> 100 pts total
    durationSeconds: Math.max(0, Number(cfg.durationMinutes) || 0) * 60,
    items,
  });
}

function startIcbSectionDrill(sectionType) {
  const bank = state.icbBank;
  const cfg = state.icbConfig;
  const mode = cfg.sectionDrillMode || "training";
  let items = [];
  let label = "";

  if (sectionType === "calc") {
    items = shuffleArray(bank.testCalc).map((q) => makeIcbCalcItem(q, cfg.shuffleOptions));
    label = "Все расчетные тесты (23)";
  } else {
    items = shuffleArray(bank.testTheory).map((q) => makeIcbTheoryItem(q, cfg.shuffleOptions));
    label = "Все теоретические тесты (31)";
  }

  initSession({
    subjectId: "icb",
    subjectTitle: bank.title,
    subjectShortTitle: "ИЦБ",
    aiPersona: bank.aiPersona,
    sessionLabel: label,
    mode,
    shuffleOptions: cfg.shuffleOptions,
    isMixedIcb: false,
    isRetryMistakes: false,
    mcqMaxPoints: null,
    durationSeconds: 0, // Untimed for full-bank section drill
    items,
  });
}

function startMistakesRetrySession() {
  const prev = state.session;
  if (!prev) return;
  const res = evaluateSession(prev);
  if (res.mcqMistakes.length === 0) return;

  const failedItems = shuffleArray(res.mcqMistakes).map(({ item }) => {
    if (item.rawOrigin === "icb_calc") return makeIcbCalcItem(item.raw, prev.shuffleOptions);
    if (item.rawOrigin === "icb_theory") return makeIcbTheoryItem(item.raw, prev.shuffleOptions);
    return makeTaxesMcqItem(item.raw, prev.shuffleOptions);
  });

  const durationSec = prev.durationSeconds > 0 ? Math.max(120, failedItems.length * 80) : 0;

  initSession({
    subjectId: prev.subjectId,
    subjectTitle: prev.subjectTitle,
    subjectShortTitle: prev.subjectShortTitle,
    aiPersona: prev.aiPersona,
    sessionLabel: "Работа над ошибками",
    mode: prev.mode,
    shuffleOptions: prev.shuffleOptions,
    isMixedIcb: false,
    isRetryMistakes: true,
    mcqMaxPoints: null,
    durationSeconds: durationSec,
    items: failedItems,
  });
}

function initSession(opts) {
  stopTimer();
  const openScores = {};
  for (const it of opts.items) {
    if (it.kind === "big_theory" || it.kind === "case") {
      openScores[it.id] = 0;
    }
  }

  state.session = {
    ...opts,
    startedAt: Date.now(),
    finishedAt: null,
    timedOut: false,
    currentIndex: 0,
    answers: {}, // mcq single: string; mcq multi: string[]; open: string
    visitedIds: new Set(opts.items.length ? [opts.items[0].id] : []),
    checkedIds: new Set(),
    revealedIds: new Set(),
    openScores, // open item id -> number (0..maxPoints)
    aiResults: {},
  };

  state.navExpandedMobile = false;
  state.activeTab = "test";
  state.testView = "exam";
  startTimer();
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// --------------------------------------------------------------------------
// Timer Management
// --------------------------------------------------------------------------

function getElapsedSeconds(session) {
  const end = session.finishedAt || Date.now();
  return Math.max(0, Math.floor((end - session.startedAt) / 1000));
}

function getRemainingSeconds(session) {
  if (session.durationSeconds <= 0) return 0;
  return Math.max(0, session.durationSeconds - getElapsedSeconds(session));
}

function startTimer() {
  stopTimer();
  state.timerIntervalId = window.setInterval(() => {
    const s = state.session;
    if (!s || s.finishedAt) {
      stopTimer();
      return;
    }
    if (s.durationSeconds > 0 && getRemainingSeconds(s) <= 0) {
      finishSession(true);
      return;
    }
    if (state.activeTab === "test" && state.testView === "exam") {
      updateTimerDomOnly();
    }
  }, 1000);
}

function stopTimer() {
  if (state.timerIntervalId !== null) {
    clearInterval(state.timerIntervalId);
    state.timerIntervalId = null;
  }
}

function updateTimerDomOnly() {
  const s = state.session;
  const pill = document.getElementById("liveTimerPill");
  if (!s || !pill) return;

  if (s.durationSeconds <= 0) {
    pill.className = "timer-pill";
    pill.innerHTML = `<span class="timer-caption">Прошло</span>${formatDuration(getElapsedSeconds(s))}`;
    return;
  }
  const rem = getRemainingSeconds(s);
  let cls = "timer-pill";
  if (rem <= 60) cls += " timer-danger";
  else if (rem <= 300) cls += " timer-warn";
  pill.className = cls;
  pill.innerHTML = `<span class="timer-caption">Осталось</span>${formatDuration(rem)}`;
}

// --------------------------------------------------------------------------
// Answer Helpers & Evaluation
// --------------------------------------------------------------------------

function isItemAnswered(session, item) {
  const ans = session.answers[item.id];
  if (item.kind === "mcq" && item.isMultiSelect) {
    return Array.isArray(ans) && ans.length > 0;
  }
  return typeof ans === "string" && ans.trim().length > 0;
}

function isMcqCorrect(session, item) {
  const ans = session.answers[item.id];
  if (item.isMultiSelect) {
    return Array.isArray(ans) && setsEqual(ans, item.correctAnswers);
  }
  return ans === item.correctAnswers[0];
}

function formatUserMcqAnswer(ans) {
  if (Array.isArray(ans)) {
    return ans.length > 0 ? ans.join(" | ") : "Не выбран (пропущен)";
  }
  return ans ? String(ans) : "Не выбран (пропущен)";
}

function formatCorrectMcqAnswer(item) {
  return item.correctAnswers.join(" | ");
}

function getItemNavStatus(session, idx) {
  const item = session.items[idx];
  if (idx === session.currentIndex) return "current";
  if (session.mode === "training" && item.kind === "mcq" && session.checkedIds.has(item.id)) {
    return isMcqCorrect(session, item) ? "correct" : "wrong";
  }
  if (isItemAnswered(session, item)) return "answered";
  if (session.visitedIds.has(item.id)) return "skipped";
  return "unseen";
}

function evaluateSession(session) {
  const mcqOutcomes = [];
  const mcqMistakes = [];
  const openItems = [];

  let mcqCorrect = 0;
  let mcqWrong = 0;
  let mcqUnanswered = 0;

  session.items.forEach((item, idx) => {
    const number = idx + 1;
    if (item.kind === "mcq") {
      const answered = isItemAnswered(session, item);
      const correct = isMcqCorrect(session, item);
      if (!answered) mcqUnanswered++;
      else if (correct) mcqCorrect++;
      else mcqWrong++;

      const out = {
        number,
        item,
        userAnswer: session.answers[item.id] || null,
        isCorrect: correct,
      };
      mcqOutcomes.push(out);
      if (!correct) mcqMistakes.push(out);
    } else {
      openItems.push({ number, item });
    }
  });

  const mcqTotal = mcqOutcomes.length;
  const mcqPercent = mcqTotal > 0 ? (mcqCorrect / mcqTotal) * 100 : 0;
  const warnedCorrect = mcqOutcomes.filter((o) => o.isCorrect && Boolean(o.item.warning));

  if (!session.isMixedIcb) {
    return {
      isMixedIcb: false,
      mcqTotal,
      mcqCorrect,
      mcqWrong,
      mcqUnanswered,
      mcqPercent,
      mcqOutcomes,
      mcqMistakes,
      warnedCorrect,
      openItems: [],
      elapsedSeconds: getElapsedSeconds(session),
    };
  }

  // ICB Mixed Simulator scoring: 10 tests = 40 pts, 1 Big Theory = 30 pts, 1 Case = 30 pts -> 100 pts
  const mcqMax = session.mcqMaxPoints || 40;
  const mcqPoints = mcqTotal > 0 ? (mcqCorrect / mcqTotal) * mcqMax : 0;

  let theoryPoints = 0;
  let theoryMax = 0;
  let casePoints = 0;
  let caseMax = 0;

  for (const { item } of openItems) {
    const sc = Number(session.openScores[item.id]) || 0;
    if (item.kind === "big_theory") {
      theoryPoints += sc;
      theoryMax += item.maxPoints;
    } else {
      casePoints += sc;
      caseMax += item.maxPoints;
    }
  }

  const totalMax = mcqMax + theoryMax + caseMax;
  const totalPoints = mcqPoints + theoryPoints + casePoints;

  return {
    isMixedIcb: true,
    mcqTotal,
    mcqCorrect,
    mcqWrong,
    mcqUnanswered,
    mcqPercent,
    mcqPoints,
    mcqMax,
    theoryPoints,
    theoryMax,
    casePoints,
    caseMax,
    totalPoints,
    totalMax,
    mcqOutcomes,
    mcqMistakes,
    warnedCorrect,
    openItems,
    elapsedSeconds: getElapsedSeconds(session),
  };
}

function finishSession(timedOut = false) {
  const s = state.session;
  if (!s) return;
  if (!s.finishedAt) {
    s.finishedAt = Date.now();
    s.timedOut = timedOut;
  }
  stopTimer();
  closeModal("finishModal");
  state.activeTab = "test";
  state.testView = "results";
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// --------------------------------------------------------------------------
// Gemini API Direct Client Fetch (localStorage key, gemini-3.5-flash-lite)
// --------------------------------------------------------------------------

async function callGemini({ prompt, responseMimeType = null }) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("Сначала укажите Gemini API Key в кнопке «ИИ» в правом верхнем углу.");
  }

  const body = { contents: [{ parts: [{ text: prompt }] }] };
  if (responseMimeType) body.generationConfig = { responseMimeType };

  const res = await fetch(GEMINI_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) detail = errJson.error.message;
    } catch {
      // ignore
    }
    throw new Error(`Ошибка Gemini API: ${detail}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
  if (!text) throw new Error("Gemini вернул пустой ответ.");
  return text;
}

async function handleAiExplainMcq(itemId) {
  const s = state.session;
  if (!s) return;
  const item = s.items.find((it) => it.id === itemId);
  if (!item) return;

  if (!getApiKey()) {
    openModal("aiModal");
    return;
  }

  s.aiResults[itemId] = { loading: true, text: "", error: "" };
  render();

  const userAns = formatUserMcqAnswer(s.answers[itemId]);
  const corrAns = formatCorrectMcqAnswer(item);
  const extraHint = [
    item.formula ? `Формула: ${item.formula}` : "",
    item.calculation ? `Расчет: ${item.calculation}` : "",
    item.warning ? `Примечание по сверке: ${item.warning}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const prompt =
    `Ты — ${s.aiPersona}. Дисциплина: «${s.subjectTitle}», тема: «${item.topic}».\n` +
    `Студент ошибся в тестовом вопросе.\n\n` +
    `Вопрос: ${item.question}\n` +
    `Ответ студента: ${userAns}\n` +
    `Правильный ответ: ${corrAns}\n` +
    (extraHint ? `${extraHint}\n` : "") +
    `\nКратко, строго по сути в 2–3 предложениях объясни правило/формулу, почему правильный ответ именно такой. ` +
    `Без приветствий и лишней воды.`;

  try {
    const text = await callGemini({ prompt });
    s.aiResults[itemId] = { loading: false, text, error: "" };
  } catch (err) {
    s.aiResults[itemId] = { loading: false, text: "", error: err.message || String(err) };
  }
  render();
}

async function handleAiGradeOpenItem(itemId) {
  const s = state.session;
  if (!s) return;
  const item = s.items.find((it) => it.id === itemId);
  if (!item) return;

  if (!getApiKey()) {
    openModal("aiModal");
    return;
  }

  s.aiResults[itemId] = { loading: true, text: "", error: "" };
  render();

  const studentAns = (s.answers[itemId] || "").trim() || "Студент оставил поле пустым.";
  let prompt = "";

  if (item.kind === "big_theory") {
    prompt =
      `Ты — ${s.aiPersona}. Оцени развернутый ответ студента по теоретической теме (максимум ${item.maxPoints} баллов).\n\n` +
      `Тема: ${item.topic}\n` +
      `Что должен продемонстрировать студент (критерии): ${item.requirements}\n` +
      `Ответ студента:\n${studentAns}\n\n` +
      `Верни СТРОГО JSON:\n` +
      `{\n` +
      `  "score": целое число от 0 до ${item.maxPoints},\n` +
      `  "feedback": "краткий разбор в 2–4 предложениях: что раскрыто хорошо, чего не хватает по критериям"\n` +
      `}`;
  } else {
    const stepsText = item.solutionSteps.join("\n");
    prompt =
      `Ты — ${s.aiPersona}. Оцени решение кейса студента (максимум ${item.maxPoints} баллов).\n\n` +
      `Кейс: ${item.title}\n` +
      `Условие: ${item.condition}\n` +
      `Эталонное решение:\n${stepsText}\nВывод: ${item.conclusion}\n\n` +
      `Ответ студента:\n${studentAns}\n\n` +
      `Верни СТРОГО JSON:\n` +
      `{\n` +
      `  "score": целое число от 0 до ${item.maxPoints},\n` +
      `  "feedback": "краткий разбор в 2–4 предложениях: верна ли логика, расчеты и итоговая рекомендация"\n` +
      `}`;
  }

  try {
    const raw = await callGemini({ prompt, responseMimeType: "application/json" });
    const parsed = JSON.parse(raw);
    const suggested = Math.max(0, Math.min(item.maxPoints, Math.round(Number(parsed.score) || 0)));
    s.openScores[itemId] = suggested;
    s.aiResults[itemId] = {
      loading: false,
      text: `Оценка ИИ: ${suggested} / ${item.maxPoints} б. (ползунок обновлен автоматически, при желании скорректируйте вручную).\n${parsed.feedback || ""}`,
      error: "",
    };
  } catch (err) {
    s.aiResults[itemId] = { loading: false, text: "", error: err.message || String(err) };
  }
  render();
}

// --------------------------------------------------------------------------
// Shared UI Fragments
// --------------------------------------------------------------------------

function renderWarningCallout(warningText) {
  if (!warningText) return "";
  return `
    <div class="warning-callout" role="note">
      <div class="warning-callout-title">⚠️ Сверка с лекциями (возможная ошибка в базе)</div>
      <div>${escapeHtml(warningText)}</div>
    </div>
  `;
}

function renderCalcExplanationBox(item) {
  if (!item.formula && !item.calculation && !item.explanation) return "";
  if (item.formula || item.calculation) {
    return `
      <div class="calc-box">
        ${item.formula ? `<div class="calc-formula">Формула: ${escapeHtml(item.formula)}</div>` : ""}
        ${item.calculation ? `<div><strong>Расчет:</strong> ${escapeHtml(item.calculation)}</div>` : ""}
      </div>
    `;
  }
  return `
    <div class="calc-box">
      <div><strong>Пояснение:</strong> ${escapeHtml(item.explanation)}</div>
    </div>
  `;
}

function renderAiBlock(aiState, buttonAttr, buttonLabel) {
  const hasKey = Boolean(getApiKey());
  if (aiState?.loading) {
    return `<div class="ai-box">ИИ проверяет и формирует разбор (${GEMINI_MODEL})...</div>`;
  }
  let html = "";
  if (aiState?.error) {
    html += `<div class="alert alert-error">${escapeHtml(aiState.error)}</div>`;
  }
  if (aiState?.text) {
    html += `<div class="ai-box"><strong>Разбор ИИ (${GEMINI_MODEL}):</strong><br/>${escapeHtml(aiState.text)}</div>`;
  }
  html += `
    <div class="card-footer-actions">
      <button type="button" class="btn btn-ai btn-sm" ${buttonAttr}>
        ${escapeHtml(buttonLabel)}
      </button>
      ${!hasKey ? `<span class="field-hint" style="margin:0;">Укажите API-ключ в кнопке «ИИ» сверху</span>` : ""}
    </div>
  `;
  return html;
}

// --------------------------------------------------------------------------
// View 1: Start Screen (Subject Switcher: Налоги РК / ИЦБ)
// --------------------------------------------------------------------------

function renderStartScreen() {
  const taxes = state.taxesBank;
  const icb = state.icbBank;
  const sel = state.selectedSubject;

  const switcherHtml = `
    <div class="subject-grid" role="tablist" aria-label="Выбор дисциплины">
      <button
        type="button"
        role="tab"
        aria-selected="${sel === "taxes"}"
        class="subject-card ${sel === "taxes" ? "selected" : ""}"
        data-select-subject="taxes"
      >
        <div class="subject-card-head">
          <span class="subject-card-title">Налоги РК</span>
          <span class="badge badge-navy">${taxes.questions.length} тестов</span>
        </div>
        <div class="subject-card-meta">${taxes.topics.length} тем · Шпаргалка по 15 лекциям</div>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected="${sel === "icb"}"
        class="subject-card ${sel === "icb" ? "selected" : ""}"
        data-select-subject="icb"
      >
        <div class="subject-card-head">
          <span class="subject-card-title">ИЦБ</span>
          <span class="badge badge-amber">Смешанный</span>
        </div>
        <div class="subject-card-meta">${icb.testCalc.length} расч. · ${icb.testTheory.length} теор. · ${icb.cases.length} кейсов · ${icb.bigTheory.length} тем</div>
      </button>
    </div>
  `;

  if (sel === "taxes") {
    const cfg = state.taxesConfig;
    const selectedSet = new Set(cfg.selectedTopics);
    const availableCount =
      selectedSet.size > 0
        ? taxes.questions.filter((q) => selectedSet.has(q.topic)).length
        : taxes.questions.length;
    const effectiveCount = Math.min(cfg.questionCount, Math.max(1, availableCount));

    const topicsCheckboxes = taxes.topics
      .map((topic, idx) => {
        const cnt = taxes.questions.filter((q) => q.topic === topic).length;
        const checked = selectedSet.has(topic) ? "checked" : "";
        return `
          <label class="topic-check">
            <input type="checkbox" data-tax-topic-idx="${idx}" ${checked} />
            <span>${escapeHtml(topic)} <span style="color:#64748B;">(${cnt})</span></span>
          </label>
        `;
      })
      .join("");

    const warnMeta = taxes.warningCount > 0 ? ` · ${taxes.warningCount} спорных отмечено по лекциям` : "";

    return `
      <h1 class="page-title">Подготовка к сессии</h1>
      <p class="page-subtitle">Выберите дисциплину и начните тестирование или откройте конспект.</p>
      ${switcherHtml}

      <div class="card">
        <div class="bank-banner">
          <div>
            <div class="bank-banner-title">${escapeHtml(taxes.title)}</div>
            <div class="bank-banner-meta">
              В базе <strong>${taxes.questions.length}</strong> уникальных тестов · ${taxes.topics.length} тем${warnMeta}
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="goToCheatFromStartBtn">
            Открыть шпаргалку
          </button>
        </div>

        <details class="details-box" ${selectedSet.size > 0 ? "open" : ""}>
          <summary>
            <span>Фильтр по темам (${selectedSet.size > 0 ? `выбрано: ${selectedSet.size}` : "все темы"})</span>
            <span style="font-size:0.78rem;color:#64748B;">${availableCount} вопр.</span>
          </summary>
          <div class="topics-list">${topicsCheckboxes}</div>
        </details>

        <div class="form-grid">
          <div class="field-group">
            <label class="field-label" for="taxCountInput">Количество вопросов (из ${availableCount})</label>
            <input type="number" id="taxCountInput" class="number-input" min="1" max="${Math.max(1, availableCount)}" value="${effectiveCount}" />
          </div>
          <div class="field-group">
            <label class="field-label" for="taxTimerInput">Таймер, минут (0 — без ограничения)</label>
            <input type="number" id="taxTimerInput" class="number-input" min="0" max="180" step="5" value="${cfg.durationMinutes}" />
          </div>
        </div>

        <div class="form-grid">
          <div class="field-group">
            <span class="field-label">Режим прохождения</span>
            <div class="segmented">
              <button type="button" class="segment-btn ${cfg.mode === "exam" ? "active" : ""}" data-tax-mode="exam">Экзамен</button>
              <button type="button" class="segment-btn ${cfg.mode === "training" ? "active" : ""}" data-tax-mode="training">Тренировка</button>
            </div>
            <p class="field-hint">
              ${
                cfg.mode === "exam"
                  ? "Итоги, разбор ошибок и предупреждения по лекциям — в конце."
                  : "Проверка ответа и сверка с лекциями сразу после каждого вопроса."
              }
            </p>
          </div>
          <div class="field-group">
            <span class="field-label">Варианты ответов</span>
            <label class="toggle-row">
              <span>Перемешивать варианты</span>
              <input type="checkbox" id="taxShuffleToggle" ${cfg.shuffleOptions ? "checked" : ""} />
            </label>
            <p class="field-hint">Порядок фиксируется на время всей попытки.</p>
          </div>
        </div>

        <button type="button" class="btn btn-primary btn-block" id="startTaxesBtn">
          ${cfg.mode === "exam" ? "Начать экзамен по Налогам" : "Начать тренировку по Налогам"}
        </button>
      </div>
    `;
  }

  // ---- ICB Start Panel ----
  const cfg = state.icbConfig;
  const isSim = cfg.icbTab === "simulator";

  let icbBodyHtml = "";
  if (isSim) {
    icbBodyHtml = `
      <div class="blueprint-box">
        <div class="blueprint-title">Структура билета «Симулятор экзамена ИЦБ» (12 заданий · 100 баллов)</div>
        <div class="blueprint-grid">
          <div class="blueprint-item">
            <span>10 тестов (7 расч. + 3 теор.)</span>
            <span class="blueprint-pts">40 б.</span>
          </div>
          <div class="blueprint-item">
            <span>1 объемный теор. вопрос</span>
            <span class="blueprint-pts">30 б.</span>
          </div>
          <div class="blueprint-item">
            <span>1 ситуационный кейс</span>
            <span class="blueprint-pts">30 б.</span>
          </div>
        </div>
      </div>

      <div class="form-grid">
        <div class="field-group">
          <label class="field-label" for="icbTimerInput">Таймер, минут (0 — без ограничения)</label>
          <input type="number" id="icbTimerInput" class="number-input" min="0" max="180" step="5" value="${cfg.durationMinutes}" />
        </div>
        <div class="field-group">
          <span class="field-label">Варианты ответов</span>
          <label class="toggle-row">
            <span>Перемешивать варианты</span>
            <input type="checkbox" id="icbShuffleToggle" ${cfg.shuffleOptions ? "checked" : ""} />
          </label>
        </div>
      </div>

      <div class="field-group" style="margin-bottom:0.95rem;">
        <span class="field-label">Режим прохождения</span>
        <div class="segmented">
          <button type="button" class="segment-btn ${cfg.mode === "exam" ? "active" : ""}" data-icb-mode="exam">Экзамен</button>
          <button type="button" class="segment-btn ${cfg.mode === "training" ? "active" : ""}" data-icb-mode="training">Тренировка</button>
        </div>
        <p class="field-hint">
          ${
            cfg.mode === "exam"
              ? "Формулы, решения кейса и самопроверка откроются после завершения билета."
              : "Мгновенная проверка тестов с формулами и возможность подсмотреть эталон кейса/теории."
          }
        </p>
      </div>

      <button type="button" class="btn btn-primary btn-block" id="startIcbSimBtn">
        Начать симулятор экзамена ИЦБ
      </button>
    `;
  } else {
    icbBodyHtml = `
      <div class="field-group" style="margin-bottom:0.75rem;">
        <span class="field-label">Режим для тестовых прогонов</span>
        <div class="segmented">
          <button type="button" class="segment-btn ${cfg.sectionDrillMode === "training" ? "active" : ""}" data-icb-drill-mode="training">
            Тренировка (сразу формула)
          </button>
          <button type="button" class="segment-btn ${cfg.sectionDrillMode === "exam" ? "active" : ""}" data-icb-drill-mode="exam">
            Экзамен (итоги в конце)
          </button>
        </div>
      </div>

      <div class="section-tiles">
        <div class="section-tile">
          <div>
            <div class="section-tile-title">Расчетные тесты (${icb.testCalc.length})</div>
            <div class="section-tile-desc">Все задачи на облигации, НКД, модель Гордона, Фишера, EPS/P/E, YTM с формулами и расчетом из Python.</div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-icb-drill="calc">Прогнать все ${icb.testCalc.length} задач</button>
        </div>

        <div class="section-tile">
          <div>
            <div class="section-tile-title">Теоретические тесты (${icb.testTheory.length})</div>
            <div class="section-tile-desc">Все вопросы по теории ИЦБ, включая 7 вопросов с множественным выбором (чекбоксы).</div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-icb-drill="theory">Прогнать все ${icb.testTheory.length} вопросов</button>
        </div>

        <div class="section-tile">
          <div>
            <div class="section-tile-title">Каталог кейсов (${icb.cases.length})</div>
            <div class="section-tile-desc">Все 11 ситуационных задач (KASE, ММВБ, портфели, PPF, офшоры) с пошаговым решением и выводами.</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="openIcbCasesCatalogBtn">Открыть каталог кейсов</button>
        </div>

        <div class="section-tile">
          <div>
            <div class="section-tile-title">Объемные темы теории (${icb.bigTheory.length})</div>
            <div class="section-tile-desc">Полный список всех 23 письменных тем (СРС 2), требования преподавателя и таблица критериев оценки.</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="openIcbTheoryCatalogBtn">Открыть каталог тем</button>
        </div>
      </div>
    `;
  }

  return `
    <h1 class="page-title">Подготовка к сессии</h1>
    <p class="page-subtitle">Выберите дисциплину и формат подготовки.</p>
    ${switcherHtml}

    <div class="card">
      <div class="bank-banner">
        <div>
          <div class="bank-banner-title">${escapeHtml(icb.title)}</div>
          <div class="bank-banner-meta">
            Все расчеты проверены в Python · ${icb.testCalc.length} расч. тестов · ${icb.testTheory.length} теор. тестов · ${icb.cases.length} кейсов · ${icb.bigTheory.length} тем
          </div>
        </div>
      </div>

      <div class="field-group" style="margin-bottom:0.9rem;">
        <span class="field-label">Формат подготовки по ИЦБ</span>
        <div class="segmented">
          <button type="button" class="segment-btn ${isSim ? "active" : ""}" data-icb-tab="simulator">
            Симулятор экзамена
          </button>
          <button type="button" class="segment-btn ${!isSim ? "active" : ""}" data-icb-tab="sections">
            Тренировка по разделам
          </button>
        </div>
      </div>

      ${icbBodyHtml}
    </div>
  `;
}

// --------------------------------------------------------------------------
// View 2: Exam / Training Screen (Unified for Taxes + ICB)
// --------------------------------------------------------------------------

function renderNavGridHtml(session) {
  const makeBtn = (idx) => {
    const st = getItemNavStatus(session, idx);
    return `<button type="button" class="nav-btn status-${st}" data-goto-idx="${idx}">${idx + 1}</button>`;
  };

  let gridHtml = "";
  if (session.isMixedIcb) {
    const mcqIdxs = [];
    const openIdxs = [];
    session.items.forEach((it, idx) => {
      if (it.kind === "mcq") mcqIdxs.push(idx);
      else openIdxs.push(idx);
    });
    gridHtml = `
      <div class="nav-section-label">Тесты (${mcqIdxs.length}: 7 расчетных + 3 теоретических)</div>
      <div class="nav-grid">${mcqIdxs.map(makeBtn).join("")}</div>
      <div class="nav-section-label">Объемная теория (1) · Кейс (1)</div>
      <div class="nav-grid">${openIdxs.map(makeBtn).join("")}</div>
    `;
  } else {
    gridHtml = `<div class="nav-grid">${session.items.map((_, idx) => makeBtn(idx)).join("")}</div>`;
  }

  const legend =
    session.mode === "training"
      ? `
      <div class="nav-legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#1F3A5F;"></span>Текущий</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#DCFCE7;border:1px solid #15803D;"></span>Верно</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FEE2E2;border:1px solid #DC2626;"></span>Ошибка</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#E6F4EA;border:1px solid #2E7D32;"></span>Отвечен</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FEF7E0;border:1px solid #D97706;"></span>Пропущен</span>
      </div>`
      : `
      <div class="nav-legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#1F3A5F;"></span>Текущий</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#E6F4EA;border:1px solid #2E7D32;"></span>Отвечен</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FEF7E0;border:1px solid #D97706;"></span>Пропущен</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FFFFFF;border:1px solid #CBD5E1;"></span>Не открыт</span>
      </div>`;

  return `
    <div class="nav-panel">
      <div class="nav-panel-head">
        <span class="nav-panel-title">Навигация по заданиям</span>
        <button type="button" class="nav-toggle-btn" id="toggleNavBtn">
          ${state.navExpandedMobile ? "Свернуть" : "Развернуть"}
        </button>
      </div>
      <div id="navGridBody">
        ${gridHtml}
        ${legend}
      </div>
    </div>
  `;
}

function renderExamScreen() {
  const s = state.session;
  const idx = s.currentIndex;
  const item = s.items[idx];
  const answeredCount = s.items.filter((it) => isItemAnswered(s, it)).length;

  let timerCls = "timer-pill";
  let timerInner = "";
  if (s.durationSeconds <= 0) {
    timerInner = `<span class="timer-caption">Прошло</span>${formatDuration(getElapsedSeconds(s))}`;
  } else {
    const rem = getRemainingSeconds(s);
    if (rem <= 60) timerCls += " timer-danger";
    else if (rem <= 300) timerCls += " timer-warn";
    timerInner = `<span class="timer-caption">Осталось</span>${formatDuration(rem)}`;
  }

  const modeBadge = s.mode === "exam" ? "Экзамен" : "Тренировка";
  const retryBadge = s.isRetryMistakes ? `<span class="badge badge-amber">Работа над ошибками</span>` : "";

  let cardHtml = "";
  let middleBtn = "";

  if (item.kind === "mcq") {
    const isMulti = Boolean(item.isMultiSelect);
    const saved = s.answers[item.id];
    const savedSet = new Set(isMulti ? (Array.isArray(saved) ? saved : []) : saved ? [saved] : []);
    const correctSet = new Set(item.correctAnswers);
    const isChecked = s.mode === "training" && s.checkedIds.has(item.id);
    const hasAns = savedSet.size > 0;

    const optionsHtml = item.options
      .map((opt, oIdx) => {
        const isSel = savedSet.has(opt);
        let cls = "option-label";
        if (isChecked) {
          cls += " disabled";
          if (correctSet.has(opt)) cls += " opt-correct";
          else if (isSel) cls += " opt-wrong";
        } else if (isSel) {
          cls += " selected";
        }

        const inputType = isMulti ? "checkbox" : "radio";
        const attrName = isMulti ? `data-multi-idx="${oIdx}"` : `data-option-idx="${oIdx}"`;
        return `
          <label class="${cls}">
            <input
              type="${inputType}"
              name="mcq_${escapeHtml(item.id)}"
              value="${oIdx}"
              ${attrName}
              ${isSel ? "checked" : ""}
              ${isChecked ? "disabled" : ""}
            />
            <span>${escapeHtml(opt)}</span>
          </label>
        `;
      })
      .join("");

    let trainingFeedback = "";
    if (isChecked) {
      const isRight = isMcqCorrect(s, item);
      trainingFeedback = isRight
        ? `<div class="alert alert-success"><strong>Верно!</strong> Правильный ответ: ${escapeHtml(formatCorrectMcqAnswer(item))}</div>`
        : `<div class="alert alert-error"><strong>Неверно.</strong> Правильный ответ: ${escapeHtml(formatCorrectMcqAnswer(item))}</div>`;

      trainingFeedback += renderCalcExplanationBox(item);
      trainingFeedback += renderWarningCallout(item.warning);

      if (!isRight || item.warning) {
        trainingFeedback += renderAiBlock(s.aiResults[item.id], `data-ai-mcq="${escapeHtml(item.id)}"`, "Объясни через ИИ");
      }
    }

    cardHtml = `
      <div class="question-header">
        <span class="question-num">Вопрос ${idx + 1} из ${s.items.length}</span>
        <span class="question-topic">${escapeHtml(item.topic)}</span>
      </div>
      <div class="question-text">${escapeHtml(item.question)}</div>
      ${isMulti ? `<div class="multi-hint">☑ Выберите несколько вариантов ответа</div>` : ""}
      <div class="options-list">${optionsHtml}</div>
      ${trainingFeedback}
    `;

    middleBtn =
      s.mode === "training"
        ? `<button type="button" class="btn btn-secondary" id="checkTrainingBtn" ${!hasAns || isChecked ? "disabled" : ""}>Проверить ответ</button>`
        : `<button type="button" class="btn btn-secondary" id="clearMcqBtn" ${!hasAns ? "disabled" : ""}>Сбросить выбор</button>`;
  } else if (item.kind === "big_theory") {
    const savedText = s.answers[item.id] || "";
    const isRevealed = s.mode === "training" && s.revealedIds.has(item.id);

    cardHtml = `
      <div class="question-header">
        <span class="question-num">Задание ${idx + 1} из ${s.items.length}</span>
        <span class="badge badge-amber">Объемная теория · ${item.maxPoints} б.</span>
      </div>
      <h3 style="font-size:1.05rem;margin-bottom:0.45rem;">${escapeHtml(item.topic)}</h3>
      <div class="alert" style="background:var(--surface-alt);border:1px solid var(--border);margin-top:0;margin-bottom:0.85rem;">
        <strong>Что нужно раскрыть в ответе:</strong><br/>
        ${escapeHtml(item.requirements)}
      </div>
      <label class="field-label" for="openAnswerTextarea" style="margin-bottom:0.35rem;">Ваш письменный ответ:</label>
      <textarea
        id="openAnswerTextarea"
        class="answer-textarea"
        placeholder="Дайте определение, классификацию, особенности, формулы и практические примеры по теме..."
      >${escapeHtml(savedText)}</textarea>
      <p class="field-hint">Текст автоматически сохраняется при переключении между заданиями.</p>
      ${
        isRevealed
          ? `
        <div class="compare-pane ref-pane" style="margin-top:0.85rem;">
          <div class="compare-pane-title">Критерии оценки (СРС 2)</div>
          ${renderRubricTableHtml(state.icbBank.bigTheoryRubric)}
        </div>`
          : ""
      }
    `;

    middleBtn =
      s.mode === "training"
        ? `<button type="button" class="btn btn-secondary" id="toggleRevealBtn">${isRevealed ? "Скрыть критерии" : "Показать критерии"}</button>`
        : `<button type="button" class="btn btn-secondary" id="clearOpenBtn" ${!savedText.trim() ? "disabled" : ""}>Очистить поле</button>`;
  } else {
    // ICB Case
    const savedText = s.answers[item.id] || "";
    const isRevealed = s.mode === "training" && s.revealedIds.has(item.id);

    cardHtml = `
      <div class="question-header">
        <span class="question-num">Задание ${idx + 1} из ${s.items.length}</span>
        <span class="badge badge-amber">Кейс · ${item.maxPoints} б.</span>
      </div>
      <h3 style="font-size:1.02rem;margin-bottom:0.45rem;">${escapeHtml(item.title)}</h3>
      <div class="question-text" style="font-weight:500;font-size:0.95rem;">${escapeHtml(item.condition)}</div>
      <label class="field-label" for="openAnswerTextarea" style="margin-bottom:0.35rem;">Ваше решение, расчеты и рекомендации:</label>
      <textarea
        id="openAnswerTextarea"
        class="answer-textarea"
        placeholder="Распишите пошаговый анализ, расчеты доходности/риска и итоговый вывод для инвестора..."
      >${escapeHtml(savedText)}</textarea>
      <p class="field-hint">Текст автоматически сохраняется при переключении между заданиями.</p>
      ${
        isRevealed
          ? `
        <div class="compare-pane ref-pane" style="margin-top:0.85rem;">
          <div class="compare-pane-title">Эталонное пошаговое решение</div>
          <ul class="step-list">${item.solutionSteps.map((st) => `<li>${escapeHtml(st)}</li>`).join("")}</ul>
          <div class="conclusion-line"><strong>Итоговый вывод:</strong> ${escapeHtml(item.conclusion)}</div>
        </div>`
          : ""
      }
    `;

    middleBtn =
      s.mode === "training"
        ? `<button type="button" class="btn btn-secondary" id="toggleRevealBtn">${isRevealed ? "Скрыть решение" : "Показать решение"}</button>`
        : `<button type="button" class="btn btn-secondary" id="clearOpenBtn" ${!savedText.trim() ? "disabled" : ""}>Очистить поле</button>`;
  }

  return `
    <div class="exam-topbar">
      <div class="exam-topbar-info">
        <div class="exam-topbar-title">
          <span>${escapeHtml(s.subjectShortTitle)}</span>
          <span class="badge">${escapeHtml(modeBadge)}</span>
          ${retryBadge}
        </div>
        <div class="exam-topbar-meta">
          Выполнено: <strong>${answeredCount}</strong> из <strong>${s.items.length}</strong>
        </div>
      </div>
      <div class="${timerCls}" id="liveTimerPill">${timerInner}</div>
    </div>

    ${renderNavGridHtml(s)}

    <div class="card">${cardHtml}</div>

    <div class="exam-actions">
      <button type="button" class="btn btn-secondary" id="prevBtn" ${idx === 0 ? "disabled" : ""}>← Назад</button>
      ${middleBtn}
      <button type="button" class="btn btn-secondary" id="nextBtn" ${idx >= s.items.length - 1 ? "disabled" : ""}>Далее →</button>
      <button type="button" class="btn btn-primary btn-finish" id="finishExamBtn">Завершить экзамен</button>
    </div>
  `;
}

// --------------------------------------------------------------------------
// View 3: Results & Self-Check Screen
// --------------------------------------------------------------------------

function renderRubricTableHtml(rubric) {
  if (!rubric || !rubric.length) return "";
  const rows = rubric
    .map(
      (r) => `<tr><td style="white-space:nowrap;font-weight:700;">${escapeHtml(r.score_range)}</td><td>${escapeHtml(r.description)}</td></tr>`
    )
    .join("");
  return `
    <div class="table-wrap" style="margin-top:0.55rem;">
      <table class="data-table compact-table">
        <thead><tr><th>Баллы</th><th>Характеристика ответа</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function renderResultsScreen() {
  const s = state.session;
  const res = evaluateSession(s);

  const timeoutBanner = s.timedOut
    ? `<div class="alert alert-warn" style="margin-top:0;margin-bottom:0.85rem;">Время экзамена истекло — попытка была завершена автоматически.</div>`
    : "";

  let dashboardHtml = "";
  if (res.isMixedIcb) {
    const pct = res.totalMax > 0 ? Math.min(100, (res.totalPoints / res.totalMax) * 100) : 0;
    dashboardHtml = `
      <div class="metrics-grid">
        <div class="metric-card metric-primary">
          <div class="metric-label">Итоговый балл</div>
          <div class="metric-value" id="liveTotalScore">${formatScore(res.totalPoints)} / ${res.totalMax}</div>
          <div class="metric-sub">Пересчитывается сразу</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Тесты (${res.mcqCorrect}/${res.mcqTotal})</div>
          <div class="metric-value">${formatScore(res.mcqPoints)} / ${res.mcqMax}</div>
          <div class="metric-sub">${res.mcqPercent.toFixed(0)}% верных</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Объемная теория</div>
          <div class="metric-value" id="liveTheoryScore">${formatScore(res.theoryPoints)} / ${res.theoryMax}</div>
          <div class="metric-sub">Самопроверка / ИИ</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Кейс</div>
          <div class="metric-value" id="liveCaseScore">${formatScore(res.casePoints)} / ${res.caseMax}</div>
          <div class="metric-sub">Время: ${formatDuration(res.elapsedSeconds)}</div>
        </div>
      </div>
      <div class="progress-track">
        <div class="progress-fill" id="liveProgressFill" style="width:${pct.toFixed(1)}%;"></div>
      </div>
    `;
  } else {
    dashboardHtml = `
      <div class="metrics-grid">
        <div class="metric-card metric-primary">
          <div class="metric-label">Итоговый балл</div>
          <div class="metric-value">${res.mcqPercent.toFixed(1)}%</div>
          <div class="metric-sub">${res.mcqCorrect} из ${res.mcqTotal} верно</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Верных ответов</div>
          <div class="metric-value">${res.mcqCorrect} / ${res.mcqTotal}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Ошибок и пропусков</div>
          <div class="metric-value">${res.mcqMistakes.length}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Время прохождения</div>
          <div class="metric-value">${formatDuration(res.elapsedSeconds)}</div>
        </div>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${Math.min(100, res.mcqPercent).toFixed(1)}%;"></div>
      </div>
    `;
  }

  // Open items self-check (ICB Simulator: Big Theory + Case)
  let openReviewHtml = "";
  if (res.isMixedIcb && res.openItems.length > 0) {
    const cards = res.openItems
      .map(({ number, item }) => {
        const studentAns = (s.answers[item.id] || "").trim();
        const curScore = Number(s.openScores[item.id]) || 0;
        const isBigTheory = item.kind === "big_theory";

        const refBody = isBigTheory
          ? `
            <div style="font-size:0.88rem;line-height:1.5;">
              <strong>Что должен продемонстрировать студент:</strong><br/>
              ${escapeHtml(item.requirements)}
            </div>
            ${renderRubricTableHtml(state.icbBank.bigTheoryRubric)}
          `
          : `
            <ul class="step-list">${item.solutionSteps.map((st) => `<li>${escapeHtml(st)}</li>`).join("")}</ul>
            <div class="conclusion-line"><strong>Итоговый вывод:</strong> ${escapeHtml(item.conclusion)}</div>
          `;

        return `
          <div class="card">
            <div class="question-header">
              <span class="question-num">Задание #${number} · ${escapeHtml(isBigTheory ? item.topic : item.title)}</span>
              <span class="badge badge-amber">${isBigTheory ? "Объемная теория" : "Кейс"} · ${item.maxPoints} б.</span>
            </div>

            ${
              !isBigTheory
                ? `<div class="muted-text" style="margin-bottom:0.5rem;"><strong>Условие:</strong> ${escapeHtml(item.condition)}</div>`
                : ""
            }

            <div class="compare-grid">
              <div class="compare-pane">
                <div class="compare-pane-title">Ваш ответ</div>
                ${
                  studentAns
                    ? `<div class="student-answer-text">${escapeHtml(studentAns)}</div>`
                    : `<div class="student-answer-empty">Ответ не введен</div>`
                }
              </div>
              <div class="compare-pane ref-pane">
                <div class="compare-pane-title">${isBigTheory ? "Требования и критерии" : "Эталонное решение"}</div>
                ${refBody}
              </div>
            </div>

            <div class="slider-box">
              <div class="slider-head">
                <label for="slider_${escapeHtml(item.id)}">Самооценка (0–${item.maxPoints} баллов)</label>
                <span class="slider-score-pill" id="sliderVal_${escapeHtml(item.id)}">${formatScore(curScore)} / ${item.maxPoints}</span>
              </div>
              <input
                type="range"
                id="slider_${escapeHtml(item.id)}"
                class="score-slider"
                min="0"
                max="${item.maxPoints}"
                step="1"
                value="${curScore}"
                data-open-slider="${escapeHtml(item.id)}"
              />
              <div class="slider-ticks">
                <span>0</span><span>10</span><span>15</span><span>20</span><span>30</span>
              </div>
            </div>

            ${renderAiBlock(
              s.aiResults[item.id],
              `data-ai-open="${escapeHtml(item.id)}"`,
              isBigTheory ? "Проверить теорию через ИИ" : "Проверить кейс через ИИ"
            )}
          </div>
        `;
      })
      .join("");

    openReviewHtml = `
      <h2 class="section-heading">Проверка открытой части: Теория и Кейс (60 баллов)</h2>
      ${cards}
    `;
  }

  // Mistakes section
  let mistakesHtml = "";
  if (res.mcqMistakes.length === 0) {
    mistakesHtml = `<div class="alert alert-success" style="margin-top:0;">В тестовой части ошибок нет — все ответы верные!</div>`;
  } else {
    mistakesHtml = res.mcqMistakes
      .map(({ number, item, userAnswer }) => {
        const userStr = formatUserMcqAnswer(userAnswer);
        const corrStr = formatCorrectMcqAnswer(item);
        return `
          <div class="card">
            <div class="question-header">
              <span class="question-num">Тест #${number}</span>
              <span class="question-topic">${escapeHtml(item.topic)}</span>
            </div>
            <div class="question-text" style="font-size:0.95rem;margin-bottom:0.65rem;">${escapeHtml(item.question)}</div>
            <div class="answer-row answer-wrong"><strong>Ваш ответ:</strong> ${escapeHtml(userStr)}</div>
            <div class="answer-row answer-correct"><strong>Правильный ответ:</strong> ${escapeHtml(corrStr)}</div>
            ${renderCalcExplanationBox(item)}
            ${renderWarningCallout(item.warning)}
            ${renderAiBlock(s.aiResults[item.id], `data-ai-mcq="${escapeHtml(item.id)}"`, "Объясни через ИИ")}
          </div>
        `;
      })
      .join("");
  }

  // Correct calculation answers / warned correct answers (so student can review formulas even when correct!)
  const calcCorrectWithFormula = res.mcqOutcomes.filter(
    (o) => o.isCorrect && (o.item.formula || o.item.calculation)
  );
  let extraReviewHtml = "";
  if (res.warnedCorrect.length > 0) {
    extraReviewHtml += `
      <h2 class="section-heading">Спорные вопросы среди верных ответов (${res.warnedCorrect.length})</h2>
      ${res.warnedCorrect
        .map(
          ({ number, item }) => `
        <div class="card">
          <div class="question-header">
            <span class="question-num">Вопрос #${number}</span>
            <span class="question-topic">${escapeHtml(item.topic)}</span>
          </div>
          <div class="question-text" style="font-size:0.94rem;margin-bottom:0.5rem;">${escapeHtml(item.question)}</div>
          <div class="answer-row answer-correct"><strong>Ответ в базе:</strong> ${escapeHtml(formatCorrectMcqAnswer(item))}</div>
          ${renderWarningCallout(item.warning)}
        </div>`
        )
        .join("")}
    `;
  }

  if (calcCorrectWithFormula.length > 0) {
    extraReviewHtml += `
      <details class="cheat-section" style="margin-top:1rem;">
        <summary>
          <div class="cheat-summary-left">
            <span class="cheat-section-title">Формулы и расчеты по верно решенным задачам (${calcCorrectWithFormula.length})</span>
          </div>
          <span class="cheat-chevron" aria-hidden="true">▼</span>
        </summary>
        <div class="cheat-body" style="padding-top:0.75rem;">
          ${calcCorrectWithFormula
            .map(
              ({ number, item }) => `
            <div style="margin-bottom:0.85rem;padding-bottom:0.75rem;border-bottom:1px solid #EEF2F6;">
              <div style="font-weight:700;font-size:0.9rem;color:var(--navy);margin-bottom:0.3rem;">#${number}. ${escapeHtml(item.question)}</div>
              <div class="answer-row answer-correct"><strong>Ответ:</strong> ${escapeHtml(formatCorrectMcqAnswer(item))}</div>
              ${renderCalcExplanationBox(item)}
            </div>`
            )
            .join("")}
        </div>
      </details>
    `;
  }

  return `
    <h1 class="page-title">Результаты: ${escapeHtml(s.subjectShortTitle)}</h1>
    <p class="page-subtitle">${escapeHtml(s.sessionLabel)}</p>
    ${timeoutBanner}

    <div class="card">
      ${dashboardHtml}
      <div class="results-actions">
        ${
          res.mcqMistakes.length > 0
            ? `<button type="button" class="btn btn-primary" id="retryMistakesBtn">Прогнать только ошибки (${res.mcqMistakes.length})</button>`
            : ""
        }
        <button type="button" class="btn btn-secondary" id="newSessionBtn">Начать новую сессию</button>
        ${
          s.subjectId === "taxes"
            ? `<button type="button" class="btn btn-ghost" id="openCheatFromResultsBtn">Шпаргалка по налогам</button>`
            : ""
        }
      </div>
    </div>

    ${openReviewHtml}

    <h2 class="section-heading">Разбор ошибок по тестам (${res.mcqMistakes.length})</h2>
    ${mistakesHtml}
    ${extraReviewHtml}
  `;
}

function updateLiveIcbScoresDom() {
  const s = state.session;
  if (!s || !s.isMixedIcb) return;
  const res = evaluateSession(s);
  const totalEl = document.getElementById("liveTotalScore");
  const theoryEl = document.getElementById("liveTheoryScore");
  const caseEl = document.getElementById("liveCaseScore");
  const fillEl = document.getElementById("liveProgressFill");

  if (totalEl) totalEl.textContent = `${formatScore(res.totalPoints)} / ${res.totalMax}`;
  if (theoryEl) theoryEl.textContent = `${formatScore(res.theoryPoints)} / ${res.theoryMax}`;
  if (caseEl) caseEl.textContent = `${formatScore(res.casePoints)} / ${res.caseMax}`;
  if (fillEl) {
    const pct = res.totalMax > 0 ? Math.min(100, (res.totalPoints / res.totalMax) * 100) : 0;
    fillEl.style.width = `${pct.toFixed(1)}%`;
  }
}

// --------------------------------------------------------------------------
// View 4: ICB Catalogs (11 Cases & 23 Big Theory Topics)
// --------------------------------------------------------------------------

function renderIcbCasesCatalog() {
  const cases = state.icbBank.cases;
  const q = state.catalogSearch.trim();
  const qLower = q.toLowerCase();

  const filtered = cases.filter((c) => {
    if (!qLower) return true;
    const blob = [c.title, c.section, c.condition, ...(c.solution_steps || []), c.conclusion].join(" ").toLowerCase();
    return blob.includes(qLower);
  });

  const cardsHtml =
    filtered.length > 0
      ? filtered
          .map((c) => {
            const isOpen = Boolean(qLower) || state.catalogExpandAll;
            return `
              <details class="cheat-section" ${isOpen ? "open" : ""}>
                <summary>
                  <div class="cheat-summary-left">
                    <span class="badge badge-amber" style="width:fit-content;">Кейс ${c.number} · ${escapeHtml(c.section || "ИЦБ")} (${escapeHtml(c.pages)})</span>
                    <span class="cheat-section-title">${highlightText(c.title, q)}</span>
                  </div>
                  <span class="cheat-chevron" aria-hidden="true">▼</span>
                </summary>
                <div class="cheat-body" style="padding-top:0.75rem;">
                  <div class="cheat-field" style="margin-bottom:0.65rem;">
                    <div class="cheat-field-label">Условие кейса</div>
                    <div class="cheat-field-value">${highlightText(c.condition, q)}</div>
                  </div>
                  <div class="cheat-field" style="background:#F8FBF9;border-color:#CBE7D5;">
                    <div class="cheat-field-label">Пошаговое решение (проверено в Python)</div>
                    <ul class="step-list">
                      ${(c.solution_steps || []).map((st) => `<li>${highlightText(st, q)}</li>`).join("")}
                    </ul>
                    <div class="conclusion-line"><strong>Итоговый вывод:</strong> ${highlightText(c.conclusion, q)}</div>
                  </div>
                </div>
              </details>
            `;
          })
          .join("")
      : `<div class="card"><p class="muted-text" style="margin:0;">По запросу «${escapeHtml(q)}» кейсы не найдены.</p></div>`;

  return `
    <div style="margin-bottom:0.75rem;">
      <button type="button" class="btn btn-secondary btn-sm" id="backFromCatalogBtn">← Назад к ИЦБ</button>
    </div>
    <h1 class="page-title">Каталог кейсов ИЦБ (${cases.length})</h1>
    <p class="page-subtitle">Полные условия ситуационных задач, пошаговые расчеты (проверены в Python) и выводы.</p>

    <div class="cheat-search-bar">
      <input
        type="search"
        id="catalogSearchInput"
        class="search-input"
        placeholder="Поиск по кейсам: KASE, PPF, PPB, Кийосаки, пенсия, офшор..."
        value="${escapeHtml(state.catalogSearch)}"
        autocomplete="off"
      />
      ${q ? `<button type="button" class="btn btn-secondary" id="clearCatalogSearchBtn">Сброс</button>` : ""}
    </div>

    <div class="cheat-controls">
      <span>Показано кейсов: <strong>${filtered.length}</strong> из ${cases.length}</span>
      <button type="button" class="nav-toggle-btn" id="toggleExpandCatalogBtn">
        ${state.catalogExpandAll ? "Свернуть все" : "Развернуть все"}
      </button>
    </div>

    ${cardsHtml}
  `;
}

function renderIcbTheoryCatalog() {
  const topics = state.icbBank.bigTheory;
  const rubric = state.icbBank.bigTheoryRubric;
  const q = state.catalogSearch.trim();
  const qLower = q.toLowerCase();

  const filtered = topics.filter((t) => {
    if (!qLower) return true;
    return (t.topic + " " + t.requirements).toLowerCase().includes(qLower);
  });

  const cardsHtml =
    filtered.length > 0
      ? filtered
          .map((t) => {
            const isOpen = Boolean(qLower) || state.catalogExpandAll;
            return `
              <details class="cheat-section" ${isOpen ? "open" : ""}>
                <summary>
                  <div class="cheat-summary-left">
                    <span class="badge badge-navy" style="width:fit-content;">Тема #${t.number}</span>
                    <span class="cheat-section-title">${highlightText(t.topic, q)}</span>
                  </div>
                  <span class="cheat-chevron" aria-hidden="true">▼</span>
                </summary>
                <div class="cheat-body" style="padding-top:0.75rem;">
                  <div class="cheat-field">
                    <div class="cheat-field-label">Что должен продемонстрировать студент</div>
                    <div class="cheat-field-value">${highlightText(t.requirements, q)}</div>
                  </div>
                </div>
              </details>
            `;
          })
          .join("")
      : `<div class="card"><p class="muted-text" style="margin:0;">По запросу «${escapeHtml(q)}» темы не найдены.</p></div>`;

  return `
    <div style="margin-bottom:0.75rem;">
      <button type="button" class="btn btn-secondary btn-sm" id="backFromCatalogBtn">← Назад к ИЦБ</button>
    </div>
    <h1 class="page-title">Объемные теоретические темы ИЦБ (${topics.length})</h1>
    <p class="page-subtitle">СРС 2 — полный перечень тем для письменного ответа и критерии оценивания.</p>

    <div class="card">
      <h3 style="font-size:0.95rem;margin-bottom:0.3rem;">Критерии оценивания</h3>
      ${renderRubricTableHtml(rubric)}
    </div>

    <div class="cheat-search-bar">
      <input
        type="search"
        id="catalogSearchInput"
        class="search-input"
        placeholder="Поиск по темам: ETF, ПИФ, деривативы, облигация, брокер..."
        value="${escapeHtml(state.catalogSearch)}"
        autocomplete="off"
      />
      ${q ? `<button type="button" class="btn btn-secondary" id="clearCatalogSearchBtn">Сброс</button>` : ""}
    </div>

    <div class="cheat-controls">
      <span>Показано тем: <strong>${filtered.length}</strong> из ${topics.length}</span>
      <button type="button" class="nav-toggle-btn" id="toggleExpandCatalogBtn">
        ${state.catalogExpandAll ? "Свернуть все" : "Развернуть все"}
      </button>
    </div>

    ${cardsHtml}
  `;
}

// --------------------------------------------------------------------------
// View 5: Шпаргалка по Налогам РК (15 Lectures — Preserved 100%)
// --------------------------------------------------------------------------

function renderCheatSheetScreen() {
  const cs = state.cheatsheet;
  if (!cs) return "";

  const q = state.cheatSearch.trim();
  const qLower = q.toLowerCase();

  const summaryRows = (cs.quick_summary_table?.rows || []).filter(
    (row) => !qLower || row.some((cell) => String(cell).toLowerCase().includes(qLower))
  );

  let summaryHtml = "";
  if (summaryRows.length > 0) {
    const headers = cs.quick_summary_table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
    const bodyRows = summaryRows
      .map((row) => `<tr>${row.map((cell) => `<td>${highlightText(cell, q)}</td>`).join("")}</tr>`)
      .join("");

    summaryHtml = `
      <details class="cheat-section" open>
        <summary>
          <div class="cheat-summary-left">
            <span class="badge badge-navy" style="width:fit-content;">Сводная таблица</span>
            <span class="cheat-section-title">Все налоги РК: ставки, периоды и сроки (2026)</span>
          </div>
          <span class="cheat-chevron" aria-hidden="true">▼</span>
        </summary>
        <div class="cheat-body" style="padding-top:0.75rem;">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr>${headers}</tr></thead>
              <tbody>${bodyRows}</tbody>
            </table>
          </div>
        </div>
      </details>
    `;
  }

  const matchedSections = [];
  for (const sec of cs.sections || []) {
    if (!qLower) {
      matchedSections.push({ sec, fields: sec.fields || [], tableRows: sec.table?.rows || [] });
      continue;
    }
    const headerMatch =
      sec.title.toLowerCase().includes(qLower) ||
      sec.lecture.toLowerCase().includes(qLower) ||
      (sec.tags || []).some((t) => t.toLowerCase().includes(qLower));
    const matchedFields = (sec.fields || []).filter(
      (f) => f.label.toLowerCase().includes(qLower) || f.value.toLowerCase().includes(qLower)
    );
    const matchedRows = (sec.table?.rows || []).filter((row) =>
      row.some((c) => String(c).toLowerCase().includes(qLower))
    );
    if (headerMatch) {
      matchedSections.push({ sec, fields: sec.fields || [], tableRows: sec.table?.rows || [] });
    } else if (matchedFields.length > 0 || matchedRows.length > 0) {
      matchedSections.push({ sec, fields: matchedFields, tableRows: matchedRows });
    }
  }

  const sectionsHtml =
    matchedSections.length > 0
      ? matchedSections
          .map(({ sec, fields, tableRows }) => {
            const fieldsHtml = fields
              .map(
                (f) => `
                <div class="cheat-field">
                  <div class="cheat-field-label">${highlightText(f.label, q)}</div>
                  <div class="cheat-field-value">${highlightText(f.value, q)}</div>
                </div>`
              )
              .join("");

            let tableHtml = "";
            if (sec.table && tableRows.length > 0) {
              const ths = sec.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
              const trs = tableRows
                .map((row) => `<tr>${row.map((c) => `<td>${highlightText(c, q)}</td>`).join("")}</tr>`)
                .join("");
              tableHtml = `
                <div class="cheat-table-caption">${escapeHtml(sec.table.caption || "")}</div>
                <div class="table-wrap">
                  <table class="data-table compact-table">
                    <thead><tr>${ths}</tr></thead>
                    <tbody>${trs}</tbody>
                  </table>
                </div>
              `;
            }

            const isOpen = Boolean(qLower) || state.cheatExpandAll;
            return `
              <details class="cheat-section" ${isOpen ? "open" : ""}>
                <summary>
                  <div class="cheat-summary-left">
                    <span class="badge" style="width:fit-content;">${escapeHtml(sec.lecture)}</span>
                    <span class="cheat-section-title">${highlightText(sec.title, q)}</span>
                  </div>
                  <span class="cheat-chevron" aria-hidden="true">▼</span>
                </summary>
                <div class="cheat-body">
                  <div class="cheat-fields">${fieldsHtml}</div>
                  ${tableHtml}
                </div>
              </details>
            `;
          })
          .join("")
      : `<div class="card"><p class="muted-text" style="margin:0;">По запросу «${escapeHtml(q)}» ничего не найдено.</p></div>`;

  const resumeBanner =
    state.session && !state.session.finishedAt
      ? `
        <div class="alert alert-warn" style="margin-top:0;margin-bottom:0.85rem;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.5rem;">
          <span>У вас идет активная попытка (${escapeHtml(state.session.subjectShortTitle)}).</span>
          <button type="button" class="btn btn-primary btn-sm" id="returnToActiveTestBtn">Вернуться к тесту</button>
        </div>
      `
      : "";

  return `
    ${resumeBanner}
    <h1 class="page-title">${escapeHtml(cs.title)}</h1>
    <p class="page-subtitle">${escapeHtml(cs.subtitle)}</p>

    <div class="cheat-search-bar">
      <input
        type="search"
        id="cheatSearchInput"
        class="search-input"
        placeholder="Поиск по слову: ставка, срок, 16%, КФХ, авансы..."
        value="${escapeHtml(state.cheatSearch)}"
        autocomplete="off"
      />
      ${q ? `<button type="button" class="btn btn-secondary" id="clearCheatSearchBtn">Сброс</button>` : ""}
    </div>

    <div class="cheat-controls">
      <span>Найдено разделов: <strong>${matchedSections.length}</strong> из ${(cs.sections || []).length}</span>
      <button type="button" class="nav-toggle-btn" id="toggleExpandAllCheatBtn">
        ${state.cheatExpandAll ? "Свернуть все" : "Развернуть все"}
      </button>
    </div>

    ${summaryHtml}
    ${sectionsHtml}
  `;
}

// --------------------------------------------------------------------------
// Main Render & Listeners
// --------------------------------------------------------------------------

function render() {
  const appEl = document.getElementById("app");
  updateAiStatusIndicator();

  document.getElementById("tabTestBtn")?.classList.toggle("active", state.activeTab === "test");
  document.getElementById("tabCheatBtn")?.classList.toggle("active", state.activeTab === "cheatsheet");

  if (state.loadError) {
    appEl.innerHTML = `
      <div class="card">
        <h2>Ошибка загрузки данных</h2>
        <div class="alert alert-error">${escapeHtml(state.loadError)}</div>
        <p class="muted-text" style="margin-top:0.75rem;">
          Если вы открыли <code>index.html</code> через <code>file://</code>, браузер блокирует <code>fetch()</code>. Запустите локальный сервер (<code>python -m http.server</code>) или откройте на GitHub Pages.
        </p>
      </div>
    `;
    return;
  }

  if (!state.taxesBank || !state.cheatsheet || !state.icbBank) return;

  if (state.activeTab === "cheatsheet") {
    appEl.innerHTML = renderCheatSheetScreen();
    attachCheatSheetListeners();
    return;
  }

  if (state.testView === "exam" && state.session) {
    appEl.innerHTML = renderExamScreen();
    attachExamListeners();
  } else if (state.testView === "results" && state.session) {
    appEl.innerHTML = renderResultsScreen();
    attachResultsListeners();
  } else if (state.testView === "icb_cases_catalog") {
    appEl.innerHTML = renderIcbCasesCatalog();
    attachCatalogListeners();
  } else if (state.testView === "icb_theory_catalog") {
    appEl.innerHTML = renderIcbTheoryCatalog();
    attachCatalogListeners();
  } else {
    appEl.innerHTML = renderStartScreen();
    attachStartListeners();
  }
}

function attachStartListeners() {
  const appEl = document.getElementById("app");

  appEl.querySelectorAll("[data-select-subject]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedSubject = btn.getAttribute("data-select-subject");
      render();
    });
  });

  // Taxes listeners
  document.getElementById("goToCheatFromStartBtn")?.addEventListener("click", () => {
    state.activeTab = "cheatsheet";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  appEl.querySelectorAll("[data-tax-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.taxesConfig.mode = btn.getAttribute("data-tax-mode");
      render();
    });
  });

  appEl.querySelectorAll("[data-tax-topic-idx]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const idx = Number(cb.getAttribute("data-tax-topic-idx"));
      const topic = state.taxesBank.topics[idx];
      const set = new Set(state.taxesConfig.selectedTopics);
      if (cb.checked) set.add(topic);
      else set.delete(topic);
      state.taxesConfig.selectedTopics = [...set];
      render();
    });
  });

  const taxCountEl = document.getElementById("taxCountInput");
  if (taxCountEl) {
    taxCountEl.addEventListener("input", () => {
      const v = parseInt(taxCountEl.value, 10);
      if (!Number.isNaN(v) && v >= 1) state.taxesConfig.questionCount = v;
    });
  }

  const taxTimerEl = document.getElementById("taxTimerInput");
  if (taxTimerEl) {
    taxTimerEl.addEventListener("input", () => {
      const v = parseInt(taxTimerEl.value, 10);
      if (!Number.isNaN(v) && v >= 0) state.taxesConfig.durationMinutes = v;
    });
  }

  const taxShuffleEl = document.getElementById("taxShuffleToggle");
  if (taxShuffleEl) {
    taxShuffleEl.addEventListener("change", () => {
      state.taxesConfig.shuffleOptions = taxShuffleEl.checked;
    });
  }

  document.getElementById("startTaxesBtn")?.addEventListener("click", startTaxesSession);

  // ICB listeners
  appEl.querySelectorAll("[data-icb-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.icbConfig.icbTab = btn.getAttribute("data-icb-tab");
      render();
    });
  });

  appEl.querySelectorAll("[data-icb-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.icbConfig.mode = btn.getAttribute("data-icb-mode");
      render();
    });
  });

  appEl.querySelectorAll("[data-icb-drill-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.icbConfig.sectionDrillMode = btn.getAttribute("data-icb-drill-mode");
      render();
    });
  });

  const icbTimerEl = document.getElementById("icbTimerInput");
  if (icbTimerEl) {
    icbTimerEl.addEventListener("input", () => {
      const v = parseInt(icbTimerEl.value, 10);
      if (!Number.isNaN(v) && v >= 0) state.icbConfig.durationMinutes = v;
    });
  }

  const icbShuffleEl = document.getElementById("icbShuffleToggle");
  if (icbShuffleEl) {
    icbShuffleEl.addEventListener("change", () => {
      state.icbConfig.shuffleOptions = icbShuffleEl.checked;
    });
  }

  document.getElementById("startIcbSimBtn")?.addEventListener("click", startIcbSimulatorSession);

  appEl.querySelectorAll("[data-icb-drill]").forEach((btn) => {
    btn.addEventListener("click", () => startIcbSectionDrill(btn.getAttribute("data-icb-drill")));
  });

  document.getElementById("openIcbCasesCatalogBtn")?.addEventListener("click", () => {
    state.catalogSearch = "";
    state.catalogExpandAll = false;
    state.testView = "icb_cases_catalog";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.getElementById("openIcbTheoryCatalogBtn")?.addEventListener("click", () => {
    state.catalogSearch = "";
    state.catalogExpandAll = false;
    state.testView = "icb_theory_catalog";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

function attachExamListeners() {
  const appEl = document.getElementById("app");
  const s = state.session;
  const item = s.items[s.currentIndex];

  const toggleNavBtn = document.getElementById("toggleNavBtn");
  const navBody = document.getElementById("navGridBody");
  if (toggleNavBtn && navBody) {
    const isNarrow = window.innerWidth < 640;
    if (isNarrow && !state.navExpandedMobile && s.items.length > 15) {
      navBody.classList.add("hidden");
    } else if (!isNarrow) {
      toggleNavBtn.classList.add("hidden");
    }
    toggleNavBtn.addEventListener("click", () => {
      state.navExpandedMobile = !state.navExpandedMobile;
      navBody.classList.toggle("hidden", !state.navExpandedMobile);
      toggleNavBtn.textContent = state.navExpandedMobile ? "Свернуть" : "Развернуть";
    });
  }

  appEl.querySelectorAll("[data-goto-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetIdx = Number(btn.getAttribute("data-goto-idx"));
      s.currentIndex = targetIdx;
      s.visitedIds.add(s.items[targetIdx].id);
      render();
    });
  });

  // Single-select radio
  appEl.querySelectorAll("[data-option-idx]").forEach((input) => {
    input.addEventListener("change", () => {
      const optIdx = Number(input.getAttribute("data-option-idx"));
      s.answers[item.id] = item.options[optIdx];
      render();
    });
  });

  // Multi-select checkboxes
  appEl.querySelectorAll("[data-multi-idx]").forEach((input) => {
    input.addEventListener("change", () => {
      const optIdx = Number(input.getAttribute("data-multi-idx"));
      const optVal = item.options[optIdx];
      const cur = new Set(Array.isArray(s.answers[item.id]) ? s.answers[item.id] : []);
      if (input.checked) cur.add(optVal);
      else cur.delete(optVal);
      if (cur.size > 0) s.answers[item.id] = [...cur];
      else delete s.answers[item.id];
      render();
    });
  });

  // Open textarea (Big Theory / Case)
  const textarea = document.getElementById("openAnswerTextarea");
  if (textarea) {
    textarea.addEventListener("input", () => {
      s.answers[item.id] = textarea.value;
      const clearBtn = document.getElementById("clearOpenBtn");
      if (clearBtn) clearBtn.disabled = !textarea.value.trim();
    });
  }

  document.getElementById("checkTrainingBtn")?.addEventListener("click", () => {
    if (isItemAnswered(s, item)) {
      s.checkedIds.add(item.id);
      render();
    }
  });

  document.getElementById("clearMcqBtn")?.addEventListener("click", () => {
    delete s.answers[item.id];
    render();
  });

  document.getElementById("clearOpenBtn")?.addEventListener("click", () => {
    delete s.answers[item.id];
    render();
  });

  document.getElementById("toggleRevealBtn")?.addEventListener("click", () => {
    if (s.revealedIds.has(item.id)) s.revealedIds.delete(item.id);
    else s.revealedIds.add(item.id);
    render();
  });

  appEl.querySelectorAll("[data-ai-mcq]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiExplainMcq(btn.getAttribute("data-ai-mcq")));
  });

  document.getElementById("prevBtn")?.addEventListener("click", () => {
    if (s.currentIndex > 0) {
      s.currentIndex--;
      s.visitedIds.add(s.items[s.currentIndex].id);
      render();
    }
  });

  document.getElementById("nextBtn")?.addEventListener("click", () => {
    if (s.currentIndex < s.items.length - 1) {
      s.currentIndex++;
      s.visitedIds.add(s.items[s.currentIndex].id);
      render();
    }
  });

  document.getElementById("finishExamBtn")?.addEventListener("click", () => {
    const unanswered = s.items.filter((it) => !isItemAnswered(s, it)).length;
    if (unanswered > 0) {
      const msg = document.getElementById("finishModalMessage");
      if (msg) {
        msg.textContent = `У вас осталось ${unanswered} незаполненных заданий. Неотвеченные тесты будут засчитаны как ошибки. Завершить экзамен сейчас?`;
      }
      openModal("finishModal");
    } else {
      finishSession(false);
    }
  });
}

function attachResultsListeners() {
  const appEl = document.getElementById("app");
  const s = state.session;

  document.getElementById("retryMistakesBtn")?.addEventListener("click", startMistakesRetrySession);
  document.getElementById("newSessionBtn")?.addEventListener("click", goStartNew);
  document.getElementById("openCheatFromResultsBtn")?.addEventListener("click", () => {
    state.activeTab = "cheatsheet";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  appEl.querySelectorAll("[data-open-slider]").forEach((slider) => {
    slider.addEventListener("input", () => {
      const itemId = slider.getAttribute("data-open-slider");
      const val = Number(slider.value) || 0;
      s.openScores[itemId] = val;
      const item = s.items.find((it) => it.id === itemId);
      const pill = document.getElementById(`sliderVal_${itemId}`);
      if (pill && item) pill.textContent = `${formatScore(val)} / ${item.maxPoints}`;
      updateLiveIcbScoresDom();
    });
  });

  appEl.querySelectorAll("[data-ai-mcq]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiExplainMcq(btn.getAttribute("data-ai-mcq")));
  });

  appEl.querySelectorAll("[data-ai-open]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiGradeOpenItem(btn.getAttribute("data-ai-open")));
  });
}

function attachCatalogListeners() {
  document.getElementById("backFromCatalogBtn")?.addEventListener("click", () => {
    state.selectedSubject = "icb";
    state.icbConfig.icbTab = "sections";
    state.testView = "start";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  const searchEl = document.getElementById("catalogSearchInput");
  if (searchEl) {
    searchEl.addEventListener("input", () => {
      state.catalogSearch = searchEl.value;
      const pos = searchEl.selectionStart;
      render();
      const refreshed = document.getElementById("catalogSearchInput");
      if (refreshed) {
        refreshed.focus();
        if (typeof pos === "number") refreshed.setSelectionRange(pos, pos);
      }
    });
  }

  document.getElementById("clearCatalogSearchBtn")?.addEventListener("click", () => {
    state.catalogSearch = "";
    render();
    document.getElementById("catalogSearchInput")?.focus();
  });

  document.getElementById("toggleExpandCatalogBtn")?.addEventListener("click", () => {
    state.catalogExpandAll = !state.catalogExpandAll;
    render();
  });
}

function attachCheatSheetListeners() {
  const searchEl = document.getElementById("cheatSearchInput");
  if (searchEl) {
    searchEl.addEventListener("input", () => {
      state.cheatSearch = searchEl.value;
      const pos = searchEl.selectionStart;
      render();
      const refreshed = document.getElementById("cheatSearchInput");
      if (refreshed) {
        refreshed.focus();
        if (typeof pos === "number") refreshed.setSelectionRange(pos, pos);
      }
    });
  }

  document.getElementById("clearCheatSearchBtn")?.addEventListener("click", () => {
    state.cheatSearch = "";
    render();
    document.getElementById("cheatSearchInput")?.focus();
  });

  document.getElementById("toggleExpandAllCheatBtn")?.addEventListener("click", () => {
    state.cheatExpandAll = !state.cheatExpandAll;
    render();
  });

  document.getElementById("returnToActiveTestBtn")?.addEventListener("click", () => {
    state.activeTab = "test";
    render();
  });
}

// --------------------------------------------------------------------------
// Modals & Navigation
// --------------------------------------------------------------------------

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (id === "aiModal") {
    const input = document.getElementById("geminiKeyInput");
    if (input) input.value = getApiKey();
    updateAiStatusIndicator();
  }
  el.classList.remove("hidden");
}

function closeModal(id) {
  document.getElementById(id)?.classList.add("hidden");
}

function goStartNew() {
  stopTimer();
  state.session = null;
  state.activeTab = "test";
  state.testView = "start";
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// --------------------------------------------------------------------------
// Boot
// --------------------------------------------------------------------------

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("brandHomeBtn")?.addEventListener("click", () => {
    state.activeTab = "test";
    if (!state.session || state.session.finishedAt) {
      state.testView = "start";
      state.session = null;
    }
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.getElementById("tabTestBtn")?.addEventListener("click", () => {
    state.activeTab = "test";
    render();
  });

  document.getElementById("tabCheatBtn")?.addEventListener("click", () => {
    state.activeTab = "cheatsheet";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.getElementById("openAiSettingsBtn")?.addEventListener("click", () => openModal("aiModal"));

  document.getElementById("saveAiKeyBtn")?.addEventListener("click", () => {
    const input = document.getElementById("geminiKeyInput");
    setApiKey(input ? input.value : "");
    updateAiStatusIndicator();
    closeModal("aiModal");
    render();
  });

  document.getElementById("clearAiKeyBtn")?.addEventListener("click", () => {
    setApiKey("");
    const input = document.getElementById("geminiKeyInput");
    if (input) input.value = "";
    updateAiStatusIndicator();
    render();
  });

  document.getElementById("confirmFinishBtn")?.addEventListener("click", () => finishSession(false));

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
  });

  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.classList.add("hidden");
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop").forEach((b) => b.classList.add("hidden"));
    }
  });

  updateAiStatusIndicator();
  loadAllData();
});
