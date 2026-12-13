"use strict";

/* ==========================================================================
   Тренажер к сессии — Static Mobile-First Exam App (GitHub Pages Ready)
   All asset/data paths are strictly relative ("./data/...").
   ========================================================================== */

const GEMINI_STORAGE_KEY = "session_prep_gemini_key";
const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const state = {
  subjects: {},
  loadError: null,
  view: "start", // "start" | "exam" | "results"
  navExpandedMobile: false,

  // Start screen config
  selectedSubjectId: "taxes",
  config: {
    taxesQuestionCount: 30,
    taxesDurationMinutes: 40,
    taxesSelectedTopics: [],
    finModeType: "mixed", // "mixed" | "mcq_only"
    finDurationMinutes: 90,
    finMcqOnlyCount: 35,
    mode: "exam", // "exam" | "training"
    shuffleOptions: true,
  },

  // Active exam session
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
    if (clean) {
      localStorage.setItem(GEMINI_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(GEMINI_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode restrictions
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
      : "Ключ не задан. Тесты и самопроверка полностью работают без ключа.";
  }
}

// --------------------------------------------------------------------------
// Data Loading (strictly relative ./data/*.json paths)
// --------------------------------------------------------------------------

async function loadAllSubjects() {
  try {
    const [taxesRes, finRes] = await Promise.all([
      fetch("./data/taxes.json", { cache: "no-cache" }),
      fetch("./data/fin_accounting.json", { cache: "no-cache" }),
    ]);

    if (!taxesRes.ok) throw new Error(`Не удалось загрузить ./data/taxes.json (HTTP ${taxesRes.status})`);
    if (!finRes.ok) throw new Error(`Не удалось загрузить ./data/fin_accounting.json (HTTP ${finRes.status})`);

    const taxesRaw = await taxesRes.json();
    const finRaw = await finRes.json();

    // Normalize taxes bank
    const taxesMcq = (taxesRaw.questions || []).filter((q) => q.type === "mcq");
    const taxesTopics = [];
    for (const q of taxesMcq) {
      if (q.topic && !taxesTopics.includes(q.topic)) taxesTopics.push(q.topic);
    }

    state.subjects.taxes = {
      id: "taxes",
      title: taxesRaw.title || "Налогообложение РК (Налоги)",
      shortTitle: taxesRaw.short_title || "Налоги",
      description: "Тестирование по базе вопросов «Налогообложение РК».",
      examFormat: "mcq",
      aiPersona: taxesRaw.ai_persona || "преподаватель по курсу «Налоги и налогообложение РК»",
      mcqQuestions: taxesMcq,
      topics: taxesTopics,
      openExtraCount: (taxesRaw.questions || []).filter((q) => q.type !== "mcq").length,
    };

    // Normalize financial accounting bank
    const finMcq = finRaw.mcq_questions || [];
    const finTopics = [];
    for (const q of finMcq) {
      if (q.topic && !finTopics.includes(q.topic)) finTopics.push(q.topic);
    }

    state.subjects.fin_accounting = {
      id: "fin_accounting",
      title: finRaw.title || "Финансовый учет",
      shortTitle: finRaw.short_title || "Финансовый учет",
      description:
        finRaw.description ||
        "Смешанный экзамен: 35 тестов (60 б.) + 2 теории (20 б.) + 2 задачи (20 б.).",
      examFormat: "mixed",
      blueprint: finRaw.exam_blueprint || {
        mcq_count: 35,
        mcq_total_points: 60,
        theory_count: 2,
        theory_points_each: 10,
        task_count: 2,
        task_points_each: 10,
      },
      aiPersona: finRaw.ai_persona || "преподаватель по курсу «Финансовый учет и МСФО (РК)»",
      referenceAccounts: finRaw.reference_accounts || [],
      mcqQuestions: finMcq,
      theoryQuestions: finRaw.theory_questions || [],
      calculationTasks: finRaw.calculation_tasks || [],
      topics: finTopics,
    };

    state.loadError = null;
  } catch (err) {
    console.error("Failed to load subjects:", err);
    state.loadError = err.message || String(err);
  }
  render();
}

// --------------------------------------------------------------------------
// Exam Session Builder
// --------------------------------------------------------------------------

function prepareMcqItem(q, shuffleOptions) {
  const canShuffle = shuffleOptions && q.allow_shuffle !== false;
  const displayOptions = canShuffle ? shuffleArray(q.options) : [...q.options];
  return {
    kind: "mcq",
    id: q.id,
    topic: q.topic || "Тест",
    question: q.question,
    options: displayOptions,
    correctAnswer: q.correct_answer,
    note: q.note || null,
    raw: q,
  };
}

function selectCalculationTasks(tasks, count) {
  if (tasks.length <= count) return shuffleArray(tasks);
  // Stratified selection: 1 Fixed Assets + 1 Payroll when count === 2
  const byCategory = new Map();
  for (const t of tasks) {
    const cat = t.category || "Общие";
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(t);
  }
  const categories = [...byCategory.keys()];
  if (count === 2 && categories.length >= 2) {
    const picked = [];
    for (const cat of shuffleArray(categories).slice(0, 2)) {
      const list = byCategory.get(cat);
      picked.push(list[Math.floor(Math.random() * list.length)]);
    }
    return picked;
  }
  return sampleArray(tasks, count);
}

function startSession() {
  const subject = state.subjects[state.selectedSubjectId];
  if (!subject) return;

  const cfg = state.config;
  let items = [];
  let isMixed = false;
  let durationMinutes = 40;
  let mcqMaxPoints = null;

  if (subject.id === "taxes") {
    let pool = subject.mcqQuestions;
    if (cfg.taxesSelectedTopics.length > 0) {
      const allowed = new Set(cfg.taxesSelectedTopics);
      pool = pool.filter((q) => allowed.has(q.topic));
    }
    const count = Math.max(1, Math.min(cfg.taxesQuestionCount, pool.length));
    items = sampleArray(pool, count).map((q) => prepareMcqItem(q, cfg.shuffleOptions));
    durationMinutes = Math.max(0, Number(cfg.taxesDurationMinutes) || 0);
  } else {
    // Financial accounting
    if (cfg.finModeType === "mixed") {
      isMixed = true;
      const bp = subject.blueprint;
      const mcqs = sampleArray(subject.mcqQuestions, bp.mcq_count).map((q) =>
        prepareMcqItem(q, cfg.shuffleOptions)
      );
      const theories = sampleArray(subject.theoryQuestions, bp.theory_count).map((th) => ({
        kind: "theory",
        id: th.id,
        title: th.title,
        topic: th.topic,
        prompt: th.prompt,
        maxPoints: th.max_points || 10,
        rubricSections: th.rubric_sections || [],
        fullReference: th.full_reference || "",
        raw: th,
      }));
      const tasks = selectCalculationTasks(subject.calculationTasks, bp.task_count).map((tk) => ({
        kind: "calculation",
        id: tk.id,
        title: tk.title,
        category: tk.category || "",
        topic: tk.topic,
        prompt: tk.prompt,
        maxPoints: tk.max_points || 10,
        rubricSections: tk.rubric_sections || [],
        fullReference: tk.full_reference || "",
        journalEntries: tk.journal_entries || [],
        raw: tk,
      }));

      items = [...mcqs, ...theories, ...tasks];
      mcqMaxPoints = bp.mcq_total_points || 60;
      durationMinutes = Math.max(0, Number(cfg.finDurationMinutes) || 0);
    } else {
      const count = Math.max(1, Math.min(cfg.finMcqOnlyCount, subject.mcqQuestions.length));
      items = sampleArray(subject.mcqQuestions, count).map((q) =>
        prepareMcqItem(q, cfg.shuffleOptions)
      );
      durationMinutes = Math.max(0, Number(cfg.finDurationMinutes) || 0);
    }
  }

  initSessionState({
    subjectId: subject.id,
    subjectTitle: subject.title,
    subjectShortTitle: subject.shortTitle,
    aiPersona: subject.aiPersona,
    referenceAccounts: subject.referenceAccounts || [],
    mode: cfg.mode,
    shuffleOptions: cfg.shuffleOptions,
    isMixed,
    isRetryMistakes: false,
    mcqMaxPoints,
    durationSeconds: durationMinutes * 60,
    items,
  });
}

function startMistakesRetrySession() {
  const prev = state.session;
  if (!prev) return;
  const evalRes = evaluateSession(prev);
  if (evalRes.mcqMistakes.length === 0) return;

  const failedItems = shuffleArray(evalRes.mcqMistakes).map((m) =>
    prepareMcqItem(m.item.raw, prev.shuffleOptions)
  );
  const durationSec = prev.durationSeconds > 0 ? Math.max(120, failedItems.length * 80) : 0;

  initSessionState({
    subjectId: prev.subjectId,
    subjectTitle: prev.subjectTitle,
    subjectShortTitle: prev.subjectShortTitle,
    aiPersona: prev.aiPersona,
    referenceAccounts: prev.referenceAccounts,
    mode: prev.mode,
    shuffleOptions: prev.shuffleOptions,
    isMixed: false,
    isRetryMistakes: true,
    mcqMaxPoints: null,
    durationSeconds: durationSec,
    items: failedItems,
  });
}

function initSessionState(opts) {
  stopTimer();

  const theoryChecks = {};
  const taskScores = {};
  for (const item of opts.items) {
    if (item.kind === "theory") {
      theoryChecks[item.id] = item.rubricSections.map(() => false);
    } else if (item.kind === "calculation") {
      taskScores[item.id] = 0;
    }
  }

  state.session = {
    ...opts,
    startedAt: Date.now(),
    finishedAt: null,
    timedOut: false,
    currentIndex: 0,
    answers: {}, // id -> string
    visitedIds: new Set(opts.items.length ? [opts.items[0].id] : []),
    checkedIds: new Set(), // training mode checked items
    revealedIds: new Set(), // training mode peeked open reference
    theoryChecks, // theoryId -> boolean[]
    taskScores, // taskId -> number (0..10)
    aiResults: {}, // itemId -> { text, loading, error }
  };

  state.navExpandedMobile = false;
  state.view = "exam";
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
    if (!s || state.view !== "exam" || s.finishedAt) {
      stopTimer();
      return;
    }
    if (s.durationSeconds > 0 && getRemainingSeconds(s) <= 0) {
      finishSession(true);
      return;
    }
    updateTimerDomOnly();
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
// Exam Evaluation & Live Score Calculation
// --------------------------------------------------------------------------

function isItemAnswered(session, item) {
  const ans = session.answers[item.id];
  return typeof ans === "string" && ans.trim().length > 0;
}

function getItemNavStatus(session, idx) {
  const item = session.items[idx];
  if (idx === session.currentIndex) return "current";
  if (session.mode === "training" && item.kind === "mcq" && session.checkedIds.has(item.id)) {
    return session.answers[item.id] === item.correctAnswer ? "correct" : "wrong";
  }
  if (isItemAnswered(session, item)) return "answered";
  if (session.visitedIds.has(item.id)) return "skipped";
  return "unseen";
}

function evaluateSession(session) {
  const mcqItems = [];
  const theoryItems = [];
  const taskItems = [];

  session.items.forEach((item, idx) => {
    const entry = { number: idx + 1, item };
    if (item.kind === "mcq") mcqItems.push(entry);
    else if (item.kind === "theory") theoryItems.push(entry);
    else if (item.kind === "calculation") taskItems.push(entry);
  });

  let mcqCorrect = 0;
  let mcqWrong = 0;
  let mcqUnanswered = 0;
  const mcqOutcomes = [];
  const mcqMistakes = [];

  for (const entry of mcqItems) {
    const userAns = session.answers[entry.item.id] || null;
    const isCorrect = userAns === entry.item.correctAnswer;
    if (!userAns) mcqUnanswered++;
    else if (isCorrect) mcqCorrect++;
    else mcqWrong++;

    const out = {
      ...entry,
      userAnswer: userAns,
      correctAnswer: entry.item.correctAnswer,
      isCorrect,
    };
    mcqOutcomes.push(out);
    if (!isCorrect) mcqMistakes.push(out);
  }

  const mcqTotal = mcqItems.length;
  const mcqPercent = mcqTotal > 0 ? (mcqCorrect / mcqTotal) * 100 : 0;

  if (!session.isMixed) {
    return {
      isMixed: false,
      mcqTotal,
      mcqCorrect,
      mcqWrong,
      mcqUnanswered,
      mcqPercent,
      mcqOutcomes,
      mcqMistakes,
      elapsedSeconds: getElapsedSeconds(session),
    };
  }

  // Mixed Financial Accounting exam (60 + 20 + 20 = 100 pts)
  const mcqMax = session.mcqMaxPoints || 60;
  const mcqPoints = mcqTotal > 0 ? (mcqCorrect / mcqTotal) * mcqMax : 0;

  let theoryMax = 0;
  let theoryPoints = 0;
  for (const entry of theoryItems) {
    theoryMax += entry.item.maxPoints;
    const checks = session.theoryChecks[entry.item.id] || [];
    entry.item.rubricSections.forEach((sec, sIdx) => {
      if (checks[sIdx]) theoryPoints += Number(sec.points) || 0;
    });
  }

  let taskMax = 0;
  let taskPoints = 0;
  for (const entry of taskItems) {
    taskMax += entry.item.maxPoints;
    taskPoints += Number(session.taskScores[entry.item.id]) || 0;
  }

  const totalMax = mcqMax + theoryMax + taskMax;
  const totalPoints = mcqPoints + theoryPoints + taskPoints;

  return {
    isMixed: true,
    mcqTotal,
    mcqCorrect,
    mcqWrong,
    mcqUnanswered,
    mcqPercent,
    mcqPoints,
    mcqMax,
    theoryItems,
    theoryPoints,
    theoryMax,
    taskItems,
    taskPoints,
    taskMax,
    totalPoints,
    totalMax,
    mcqOutcomes,
    mcqMistakes,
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
  state.view = "results";
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// --------------------------------------------------------------------------
// Gemini API Direct Client Fetch (Optional, user's own localStorage key)
// --------------------------------------------------------------------------

async function callGemini({ prompt, responseMimeType = null }) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("Сначала укажите Gemini API Key в настройках «ИИ (Gemini)» в правом верхнем углу.");
  }

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (responseMimeType) {
    body.generationConfig = { responseMimeType };
  }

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
      // ignore json parse error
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

  const userAns = s.answers[itemId] || "Не выбран (пропущен)";
  const prompt =
    `Ты — ${s.aiPersona}. Дисциплина: «${s.subjectTitle}», тема: «${item.topic}».\n` +
    `Студент ошибся в тесте.\n\n` +
    `Вопрос: ${item.question}\n` +
    `Ответ студента: ${userAns}\n` +
    `Правильный ответ: ${item.correctAnswer}\n\n` +
    `Кратко, строго по сути в 2–3 предложениях объясни правило, почему правильный ответ именно такой. ` +
    `Без приветствий и лишних вводных фраз.`;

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

  if (item.kind === "theory") {
    const sectionsSpec = item.rubricSections
      .map((sec, idx) => `${idx + 1}) ${sec.title} (макс. ${sec.points} б.) — Эталон: ${sec.reference}`)
      .join("\n");

    const prompt =
      `Ты — ${s.aiPersona}. Оцени письменный ответ студента по теории (максимум ${item.maxPoints} баллов).\n\n` +
      `Задание: ${item.prompt}\n\n` +
      `Критерии и эталон по разделам:\n${sectionsSpec}\n\n` +
      `Ответ студента:\n${studentAns}\n\n` +
      `Верни СТРОГО JSON:\n` +
      `{\n` +
      `  "section_passed": [true/false для каждого из ${item.rubricSections.length} разделов по порядку],\n` +
      `  "score": число от 0 до ${item.maxPoints},\n` +
      `  "feedback": "краткий разбор в 2–4 предложениях: что раскрыто верно и что упущено"\n` +
      `}`;

    try {
      const rawText = await callGemini({ prompt, responseMimeType: "application/json" });
      const parsed = JSON.parse(rawText);
      if (Array.isArray(parsed.section_passed) && parsed.section_passed.length === item.rubricSections.length) {
        s.theoryChecks[itemId] = parsed.section_passed.map(Boolean);
      }
      const computedScore = item.rubricSections.reduce(
        (acc, sec, i) => acc + (s.theoryChecks[itemId][i] ? Number(sec.points) : 0),
        0
      );
      s.aiResults[itemId] = {
        loading: false,
        text: `Оценка ИИ: ${formatScore(parsed.score ?? computedScore)} / ${item.maxPoints} б. (чекбоксы обновлены автоматически, вы можете скорректировать их вручную).\n${parsed.feedback || ""}`,
        error: "",
      };
    } catch (err) {
      s.aiResults[itemId] = { loading: false, text: "", error: err.message || String(err) };
    }
  } else {
    // Calculation task
    const entriesText = item.journalEntries.length
      ? "\nЭталонные проводки:\n" +
        item.journalEntries.map((e) => `${e.num}. ${e.operation} | Дт ${e.debit} Кт ${e.credit} | ${e.amount}`).join("\n")
      : "";

    const prompt =
      `Ты — ${s.aiPersona}. Оцени решение расчетной задачи студента (максимум ${item.maxPoints} баллов).\n\n` +
      `Условие:\n${item.prompt}\n\n` +
      `Эталонное решение:\n${item.fullReference}${entriesText}\n\n` +
      `Ответ студента:\n${studentAns}\n\n` +
      `Верни СТРОГО JSON:\n` +
      `{\n` +
      `  "score": число от 0 до ${item.maxPoints} с шагом 0.5,\n` +
      `  "feedback": "краткий разбор в 2–4 предложениях: верны ли формулы, суммы и проводки"\n` +
      `}`;

    try {
      const rawText = await callGemini({ prompt, responseMimeType: "application/json" });
      const parsed = JSON.parse(rawText);
      const suggested = Math.max(0, Math.min(item.maxPoints, Math.round((Number(parsed.score) || 0) * 2) / 2));
      s.taskScores[itemId] = suggested;
      s.aiResults[itemId] = {
        loading: false,
        text: `Оценка ИИ: ${formatScore(suggested)} / ${item.maxPoints} б. (ползунок обновлен автоматически, при желании скорректируйте вручную).\n${parsed.feedback || ""}`,
        error: "",
      };
    } catch (err) {
      s.aiResults[itemId] = { loading: false, text: "", error: err.message || String(err) };
    }
  }

  render();
}

// --------------------------------------------------------------------------
// Rendering: Start Screen
// --------------------------------------------------------------------------

function renderStartScreen() {
  const taxes = state.subjects.taxes;
  const fin = state.subjects.fin_accounting;
  const selectedId = state.selectedSubjectId;
  const cfg = state.config;

  let settingsHtml = "";

  if (selectedId === "taxes") {
    const selectedSet = new Set(cfg.taxesSelectedTopics);
    const availableCount =
      selectedSet.size > 0
        ? taxes.mcqQuestions.filter((q) => selectedSet.has(q.topic)).length
        : taxes.mcqQuestions.length;
    const effectiveQCount = Math.min(cfg.taxesQuestionCount, Math.max(1, availableCount));

    const topicsCheckboxes = taxes.topics
      .map((t, idx) => {
        const cnt = taxes.mcqQuestions.filter((q) => q.topic === t).length;
        const checked = selectedSet.has(t) ? "checked" : "";
        return `
          <label class="topic-check">
            <input type="checkbox" data-tax-topic-idx="${idx}" ${checked} />
            <span>${escapeHtml(t)} <span style="color:#64748B;">(${cnt})</span></span>
          </label>
        `;
      })
      .join("");

    settingsHtml = `
      <details class="details-box" ${selectedSet.size > 0 ? "open" : ""}>
        <summary>
          <span>Фильтр по темам (${selectedSet.size > 0 ? `выбрано: ${selectedSet.size}` : "все 10 тем"})</span>
          <span style="font-size:0.78rem;color:#64748B;">${availableCount} вопр.</span>
        </summary>
        <div class="topics-list">${topicsCheckboxes}</div>
      </details>

      <div class="form-grid">
        <div class="field-group">
          <label class="field-label" for="taxesCountInput">Количество вопросов (из ${availableCount})</label>
          <input
            type="number"
            id="taxesCountInput"
            class="number-input"
            min="1"
            max="${Math.max(1, availableCount)}"
            value="${effectiveQCount}"
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="taxesTimerInput">Таймер, минут (0 — без таймера)</label>
          <input
            type="number"
            id="taxesTimerInput"
            class="number-input"
            min="0"
            max="180"
            step="5"
            value="${cfg.taxesDurationMinutes}"
          />
        </div>
      </div>
    `;
  } else {
    const bp = fin.blueprint;
    const isMixed = cfg.finModeType === "mixed";
    settingsHtml = `
      <div class="field-group" style="margin-bottom:0.85rem;">
        <span class="field-label">Формат попытки</span>
        <div class="segmented">
          <button type="button" class="segment-btn ${isMixed ? "active" : ""}" data-fin-format="mixed">
            Смешанный экзамен (100 б.)
          </button>
          <button type="button" class="segment-btn ${!isMixed ? "active" : ""}" data-fin-format="mcq_only">
            Только тесты (${fin.mcqQuestions.length} в базе)
          </button>
        </div>
      </div>

      ${
        isMixed
          ? `
        <div class="blueprint-box">
          <div class="blueprint-title">Структура экзамена по Финансовому учету (100 баллов)</div>
          <div class="blueprint-grid">
            <div class="blueprint-item">
              <span>${bp.mcq_count} случайных тестов</span>
              <span class="blueprint-pts">${bp.mcq_total_points} б.</span>
            </div>
            <div class="blueprint-item">
              <span>${bp.theory_count} теоретических (4 раздела)</span>
              <span class="blueprint-pts">${bp.theory_count * bp.theory_points_each} б.</span>
            </div>
            <div class="blueprint-item">
              <span>${bp.task_count} расчетные задачи (ОС + ЗП)</span>
              <span class="blueprint-pts">${bp.task_count * bp.task_points_each} б.</span>
            </div>
          </div>
        </div>
      `
          : ""
      }

      <div class="form-grid">
        ${
          !isMixed
            ? `
          <div class="field-group">
            <label class="field-label" for="finMcqCountInput">Количество тестов (из ${fin.mcqQuestions.length})</label>
            <input
              type="number"
              id="finMcqCountInput"
              class="number-input"
              min="1"
              max="${fin.mcqQuestions.length}"
              value="${Math.min(cfg.finMcqOnlyCount, fin.mcqQuestions.length)}"
            />
          </div>
        `
            : ""
        }
        <div class="field-group">
          <label class="field-label" for="finTimerInput">Таймер, минут (0 — без таймера)</label>
          <input
            type="number"
            id="finTimerInput"
            class="number-input"
            min="0"
            max="240"
            step="5"
            value="${cfg.finDurationMinutes}"
          />
        </div>
      </div>
    `;
  }

  return `
    <h1 class="page-title">Подготовка к сессии</h1>
    <p class="page-subtitle">Выберите дисциплину, настройте параметры и начните тестирование.</p>

    <div class="card">
      <div class="field-label" style="margin-bottom:0.55rem;">1. Выберите дисциплину</div>
      <div class="subject-grid">
        <button type="button" class="subject-card ${selectedId === "taxes" ? "selected" : ""}" data-select-subject="taxes">
          <div class="subject-card-head">
            <span class="subject-card-title">${escapeHtml(taxes.shortTitle)}</span>
            <span class="badge badge-navy">Тесты</span>
          </div>
          <div class="subject-card-desc">${escapeHtml(taxes.title)}</div>
          <div class="subject-card-meta">${taxes.mcqQuestions.length} тестов · ${taxes.topics.length} тем</div>
        </button>

        <button type="button" class="subject-card ${selectedId === "fin_accounting" ? "selected" : ""}" data-select-subject="fin_accounting">
          <div class="subject-card-head">
            <span class="subject-card-title">${escapeHtml(fin.shortTitle)}</span>
            <span class="badge badge-amber">Смешанный</span>
          </div>
          <div class="subject-card-desc">Тесты + 2 теории + 2 расчетные задачи (100 б.)</div>
          <div class="subject-card-meta">${fin.mcqQuestions.length} тестов · ${fin.theoryQuestions.length} теории · ${fin.calculationTasks.length} задачи</div>
        </button>
      </div>

      <div class="field-label" style="margin-bottom:0.55rem;">2. Настройки сессии</div>
      ${settingsHtml}

      <div class="form-grid">
        <div class="field-group">
          <span class="field-label">Режим прохождения</span>
          <div class="segmented">
            <button type="button" class="segment-btn ${cfg.mode === "exam" ? "active" : ""}" data-mode="exam">
              Экзамен
            </button>
            <button type="button" class="segment-btn ${cfg.mode === "training" ? "active" : ""}" data-mode="training">
              Тренировка
            </button>
          </div>
          <p class="field-hint">
            ${
              cfg.mode === "exam"
                ? "Итоги, разбор ошибок и эталоны показываются только после завершения."
                : "Проверка теста и эталон доступны сразу после ответа на вопрос."
            }
          </p>
        </div>

        <div class="field-group">
          <span class="field-label">Варианты ответов</span>
          <label class="toggle-row">
            <span>Перемешивать варианты</span>
            <input type="checkbox" id="shuffleToggle" ${cfg.shuffleOptions ? "checked" : ""} />
          </label>
          <p class="field-hint">Вопросы с отсылками («Только A и B») сохраняют исходный порядок.</p>
        </div>
      </div>

      <button type="button" class="btn btn-primary btn-block" id="startExamBtn">
        ${cfg.mode === "exam" ? "Начать экзамен" : "Начать тренировку"}
      </button>
    </div>
  `;
}

// --------------------------------------------------------------------------
// Rendering: Exam Screen
// --------------------------------------------------------------------------

function renderNavGridHtml(session) {
  const makeBtn = (idx) => {
    const status = getItemNavStatus(session, idx);
    return `<button type="button" class="nav-btn status-${status}" data-goto-idx="${idx}">${idx + 1}</button>`;
  };

  let gridHtml = "";
  if (session.isMixed) {
    const mcqIdxs = [];
    const theoryIdxs = [];
    const taskIdxs = [];
    session.items.forEach((it, idx) => {
      if (it.kind === "mcq") mcqIdxs.push(idx);
      else if (it.kind === "theory") theoryIdxs.push(idx);
      else taskIdxs.push(idx);
    });

    gridHtml = `
      <div class="nav-section-label">Тесты (${mcqIdxs.length})</div>
      <div class="nav-grid">${mcqIdxs.map(makeBtn).join("")}</div>
      <div class="nav-section-label">Теория (${theoryIdxs.length}) · Задачи (${taskIdxs.length})</div>
      <div class="nav-grid">${[...theoryIdxs, ...taskIdxs].map(makeBtn).join("")}</div>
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
      <div id="navGridBody" class="${state.navExpandedMobile ? "" : "nav-collapsible"}">
        ${gridHtml}
        ${legend}
      </div>
    </div>
  `;
}

function renderJournalEntriesTable(entries) {
  if (!entries || !entries.length) return "";
  const rows = entries
    .map(
      (e) => `
      <tr>
        <td class="num-col">${escapeHtml(e.num)}</td>
        <td>${escapeHtml(e.operation)}</td>
        <td class="num-col">${escapeHtml(e.debit)}</td>
        <td class="num-col">${escapeHtml(e.credit)}</td>
        <td class="num-col">${escapeHtml(e.amount)}</td>
      </tr>
    `
    )
    .join("");

  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>№</th>
            <th>Содержание операции</th>
            <th>Дебет</th>
            <th>Кредит</th>
            <th>Сумма (тг)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function renderExamScreen() {
  const s = state.session;
  const idx = s.currentIndex;
  const item = s.items[idx];
  const answeredCount = s.items.filter((it) => isItemAnswered(s, it)).length;

  // Timer pill initial render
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

  let cardBodyHtml = "";
  let middleActionBtnHtml = "";

  if (item.kind === "mcq") {
    const saved = s.answers[item.id] || null;
    const isChecked = s.mode === "training" && s.checkedIds.has(item.id);
    const aiState = s.aiResults[item.id];

    const optionsHtml = item.options
      .map((opt, oIdx) => {
        const isSel = saved === opt;
        let cls = "option-label";
        if (isChecked) {
          cls += " disabled";
          if (opt === item.correctAnswer) cls += " opt-correct";
          else if (isSel) cls += " opt-wrong";
        } else if (isSel) {
          cls += " selected";
        }
        return `
          <label class="${cls}">
            <input
              type="radio"
              name="mcq_opt_${escapeHtml(item.id)}"
              value="${oIdx}"
              data-mcq-option-idx="${oIdx}"
              ${isSel ? "checked" : ""}
              ${isChecked ? "disabled" : ""}
            />
            <span>${escapeHtml(opt)}</span>
          </label>
        `;
      })
      .join("");

    let trainingFeedbackHtml = "";
    if (isChecked) {
      const isRight = saved === item.correctAnswer;
      trainingFeedbackHtml = isRight
        ? `<div class="alert alert-success"><strong>Верно!</strong> Правильный ответ: ${escapeHtml(item.correctAnswer)}</div>`
        : `<div class="alert alert-error"><strong>Неверно.</strong> Правильный ответ: ${escapeHtml(item.correctAnswer)}</div>`;

      if (item.note) {
        trainingFeedbackHtml += `<div class="note-box">${escapeHtml(item.note)}</div>`;
      }

      if (!isRight) {
        if (aiState?.loading) {
          trainingFeedbackHtml += `<div class="ai-box">ИИ анализирует правило...</div>`;
        } else if (aiState?.error) {
          trainingFeedbackHtml += `<div class="alert alert-error">${escapeHtml(aiState.error)}</div>`;
        } else if (aiState?.text) {
          trainingFeedbackHtml += `<div class="ai-box"><strong>Объяснение ИИ (${GEMINI_MODEL}):</strong><br/>${escapeHtml(aiState.text)}</div>`;
        } else {
          trainingFeedbackHtml += `
            <div class="card-footer-actions">
              <button type="button" class="btn btn-ai btn-sm" data-ai-mcq="${escapeHtml(item.id)}">
                Объясни через ИИ
              </button>
            </div>
          `;
        }
      }
    }

    cardBodyHtml = `
      <div class="question-header">
        <span class="question-num">Вопрос ${idx + 1} из ${s.items.length}</span>
        <span class="question-topic">${escapeHtml(item.topic)}</span>
      </div>
      <div class="question-text">${escapeHtml(item.question)}</div>
      <div class="options-list">${optionsHtml}</div>
      ${trainingFeedbackHtml}
    `;

    if (s.mode === "training") {
      middleActionBtnHtml = `
        <button type="button" class="btn btn-secondary" id="checkTrainingBtn" ${!saved || isChecked ? "disabled" : ""}>
          Проверить ответ
        </button>
      `;
    } else {
      middleActionBtnHtml = `
        <button type="button" class="btn btn-secondary" id="clearMcqBtn" ${!saved ? "disabled" : ""}>
          Сбросить выбор
        </button>
      `;
    }
  } else {
    // Theory or Calculation task
    const savedText = s.answers[item.id] || "";
    const isTheory = item.kind === "theory";
    const typeLabel = isTheory ? `Теория · ${item.maxPoints} баллов` : `Расчетная задача · ${item.maxPoints} баллов`;
    const showAccountsBtn =
      !isTheory && s.referenceAccounts.length > 0 && item.category.toLowerCase().includes("заработ");
    const isRevealed = s.mode === "training" && s.revealedIds.has(item.id);

    const rubricPreviewHtml =
      item.rubricSections.length > 0
        ? `
        <div class="task-sublist">
          ${item.rubricSections
            .map(
              (sec) => `
              <div class="task-sublist-item">
                <span>${escapeHtml(sec.title)}</span>
                <span class="badge badge-navy">${formatScore(sec.points)} б.</span>
              </div>
            `
            )
            .join("")}
        </div>
      `
        : "";

    let trainingPeekHtml = "";
    if (isRevealed) {
      trainingPeekHtml = `
        <div class="compare-pane ref-pane" style="margin-top:0.85rem;">
          <div class="compare-pane-title">Эталонное решение</div>
          <div class="student-answer-text">${escapeHtml(item.fullReference)}</div>
          ${renderJournalEntriesTable(item.journalEntries)}
        </div>
      `;
    }

    cardBodyHtml = `
      <div class="question-header">
        <span class="question-num">Задание ${idx + 1} из ${s.items.length}</span>
        <span class="badge badge-amber">${typeLabel}</span>
      </div>
      <h3 style="font-size:1rem;margin-bottom:0.5rem;">${escapeHtml(item.title)}</h3>
      <div class="question-text" style="font-weight:500;font-size:0.96rem;">${escapeHtml(item.prompt)}</div>
      ${rubricPreviewHtml}

      <div class="textarea-toolbar">
        <label class="field-label" for="openAnswerTextarea">
          ${isTheory ? "Ваш развернутый ответ:" : "Ваши расчеты и бухгалтерские проводки:"}
        </label>
        ${
          showAccountsBtn
            ? `<button type="button" class="btn btn-ghost btn-sm" id="openAccountsBtn">Справочник счетов</button>`
            : ""
        }
      </div>
      <textarea
        id="openAnswerTextarea"
        class="answer-textarea"
        placeholder="${
          isTheory
            ? "Раскройте каждый из 4 разделов кратко и структурированно..."
            : "Укажите стандарт/формулы, расчеты и проводки (Дт ... Кт ... Сумма)..."
        }"
      >${escapeHtml(savedText)}</textarea>
      <p class="field-hint">Текст автоматически сохраняется при переключении между заданиями.</p>
      ${trainingPeekHtml}
    `;

    if (s.mode === "training") {
      middleActionBtnHtml = `
        <button type="button" class="btn btn-secondary" id="toggleRevealBtn">
          ${isRevealed ? "Скрыть эталон" : "Показать эталон"}
        </button>
      `;
    } else {
      middleActionBtnHtml = `
        <button type="button" class="btn btn-secondary" id="clearOpenBtn" ${!savedText.trim() ? "disabled" : ""}>
          Очистить поле
        </button>
      `;
    }
  }

  return `
    <div class="exam-topbar">
      <div class="exam-topbar-info">
        <div class="exam-topbar-title">
          <span>${escapeHtml(s.subjectShortTitle)}</span>
          <span class="badge">${modeBadge}</span>
          ${retryBadge}
        </div>
        <div class="exam-topbar-meta">
          Выполнено: <strong>${answeredCount}</strong> из <strong>${s.items.length}</strong>
        </div>
      </div>
      <div class="${timerCls}" id="liveTimerPill">${timerInner}</div>
    </div>

    ${renderNavGridHtml(s)}

    <div class="card">
      ${cardBodyHtml}
    </div>

    <div class="exam-actions">
      <button type="button" class="btn btn-secondary" id="prevBtn" ${idx === 0 ? "disabled" : ""}>
        ← Назад
      </button>
      ${middleActionBtnHtml}
      <button type="button" class="btn btn-secondary" id="nextBtn" ${idx >= s.items.length - 1 ? "disabled" : ""}>
        Далее →
      </button>
      <button type="button" class="btn btn-primary btn-finish" id="finishExamBtn">
        Завершить экзамен
      </button>
    </div>
  `;
}

// --------------------------------------------------------------------------
// Rendering: Results & Self-Check Screen
// --------------------------------------------------------------------------

function renderAiFeedbackBlock(aiState, buttonAttr, buttonLabel) {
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
      ${
        !hasKey
          ? `<span class="field-hint" style="margin:0;">Требуется ваш Gemini API Key (кнопка «ИИ» сверху)</span>`
          : ""
      }
    </div>
  `;
  return html;
}

function renderResultsScreen() {
  const s = state.session;
  const res = evaluateSession(s);

  const timeoutBanner = s.timedOut
    ? `<div class="alert alert-warn" style="margin-top:0;margin-bottom:0.85rem;">Время экзамена истекло — попытка была завершена автоматически.</div>`
    : "";

  let dashboardHtml = "";
  if (res.isMixed) {
    const pct = res.totalMax > 0 ? Math.min(100, (res.totalPoints / res.totalMax) * 100) : 0;
    dashboardHtml = `
      <div class="metrics-grid">
        <div class="metric-card metric-primary">
          <div class="metric-label">Итоговый балл</div>
          <div class="metric-value" id="liveTotalScore">${formatScore(res.totalPoints)} / ${formatScore(res.totalMax)}</div>
          <div class="metric-sub">Пересчитывается автоматически</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Тесты (${res.mcqCorrect}/${res.mcqTotal})</div>
          <div class="metric-value">${formatScore(res.mcqPoints)} / ${res.mcqMax}</div>
          <div class="metric-sub">${res.mcqPercent.toFixed(1)}% верных</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Теория (самопроверка)</div>
          <div class="metric-value" id="liveTheoryScore">${formatScore(res.theoryPoints)} / ${res.theoryMax}</div>
          <div class="metric-sub">Чекбоксы ниже</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Задачи (самопроверка)</div>
          <div class="metric-value" id="liveTaskScore">${formatScore(res.taskPoints)} / ${res.taskMax}</div>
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

  // Self-check sections for Financial Accounting (Theory & Calculation tasks)
  let openReviewHtml = "";
  if (res.isMixed) {
    // 1. Theory self-check
    const theoryCards = res.theoryItems
      .map(({ number, item }) => {
        const studentAns = (s.answers[item.id] || "").trim();
        const checks = s.theoryChecks[item.id] || [];
        const earned = item.rubricSections.reduce(
          (acc, sec, i) => acc + (checks[i] ? Number(sec.points) : 0),
          0
        );

        const rubricHtml = item.rubricSections
          .map((sec, sIdx) => {
            const isChecked = Boolean(checks[sIdx]);
            return `
              <div class="rubric-item ${isChecked ? "checked" : ""}" data-rubric-wrap="${escapeHtml(item.id)}_${sIdx}">
                <label class="rubric-check-label">
                  <input
                    type="checkbox"
                    data-theory-check="${escapeHtml(item.id)}"
                    data-section-idx="${sIdx}"
                    ${isChecked ? "checked" : ""}
                  />
                  <span class="rubric-head">
                    <span>${escapeHtml(sec.title)}</span>
                    <span class="badge ${isChecked ? "badge-green" : "badge-navy"}">+${formatScore(sec.points)} б.</span>
                  </span>
                </label>
                <div class="rubric-ref"><strong>Эталон:</strong> ${escapeHtml(sec.reference)}</div>
              </div>
            `;
          })
          .join("");

        return `
          <div class="card">
            <div class="question-header">
              <span class="question-num">Задание #${number} · ${escapeHtml(item.title)}</span>
              <span class="badge badge-navy" id="theoryBadge_${escapeHtml(item.id)}">${formatScore(earned)} / ${item.maxPoints} б.</span>
            </div>

            <div class="compare-pane">
              <div class="compare-pane-title">Ваш ответ</div>
              ${
                studentAns
                  ? `<div class="student-answer-text">${escapeHtml(studentAns)}</div>`
                  : `<div class="student-answer-empty">Ответ не введен</div>`
              }
            </div>

            <p class="field-hint" style="margin-top:0.65rem;">
              Отметьте разделы, которые вы раскрыли верно — итоговый балл пересчитается автоматически:
            </p>
            <div class="rubric-list">${rubricHtml}</div>

            ${renderAiFeedbackBlock(
              s.aiResults[item.id],
              `data-ai-open="${escapeHtml(item.id)}"`,
              "Проверить теорию через ИИ"
            )}
          </div>
        `;
      })
      .join("");

    // 2. Calculation tasks self-check
    const taskCards = res.taskItems
      .map(({ number, item }) => {
        const studentAns = (s.answers[item.id] || "").trim();
        const currentScore = Number(s.taskScores[item.id]) || 0;

        const rubricBreakdown =
          item.rubricSections.length > 0
            ? item.rubricSections
                .map(
                  (sec) => `
                  <div style="margin-bottom:0.55rem;">
                    <strong>${escapeHtml(sec.title)} (${formatScore(sec.points)} б.):</strong><br/>
                    <span>${escapeHtml(sec.reference)}</span>
                  </div>
                `
                )
                .join("")
            : `<div class="student-answer-text">${escapeHtml(item.fullReference)}</div>`;

        return `
          <div class="card">
            <div class="question-header">
              <span class="question-num">Задание #${number} · ${escapeHtml(item.title)}</span>
              <span class="badge badge-amber">${escapeHtml(item.category || "Задача")}</span>
            </div>

            <div class="compare-grid">
              <div class="compare-pane">
                <div class="compare-pane-title">Ваш ответ</div>
                ${
                  studentAns
                    ? `<div class="student-answer-text">${escapeHtml(studentAns)}</div>`
                    : `<div class="student-answer-empty">Решение не введено</div>`
                }
              </div>
              <div class="compare-pane ref-pane">
                <div class="compare-pane-title">Эталонное решение</div>
                <div style="font-size:0.87rem;line-height:1.48;white-space:pre-line;">${rubricBreakdown}</div>
              </div>
            </div>

            ${renderJournalEntriesTable(item.journalEntries)}

            <div class="slider-box">
              <div class="slider-head">
                <label for="slider_${escapeHtml(item.id)}">Самооценка за задачу (0–${item.maxPoints} баллов)</label>
                <span class="slider-score-pill" id="sliderVal_${escapeHtml(item.id)}">${formatScore(currentScore)} / ${item.maxPoints}</span>
              </div>
              <input
                type="range"
                id="slider_${escapeHtml(item.id)}"
                class="score-slider"
                min="0"
                max="${item.maxPoints}"
                step="0.5"
                value="${currentScore}"
                data-task-slider="${escapeHtml(item.id)}"
              />
              <div class="slider-ticks">
                <span>0</span><span>2.5</span><span>5</span><span>7.5</span><span>10</span>
              </div>
            </div>

            ${renderAiFeedbackBlock(
              s.aiResults[item.id],
              `data-ai-open="${escapeHtml(item.id)}"`,
              "Проверить задачу через ИИ"
            )}
          </div>
        `;
      })
      .join("");

    openReviewHtml = `
      <h2 class="section-heading">Самопроверка: Теоретические вопросы (${res.theoryMax} баллов)</h2>
      ${theoryCards}
      <h2 class="section-heading">Самопроверка: Расчетные задачи (${res.taskMax} баллов)</h2>
      ${taskCards}
    `;
  }

  // MCQ Mistakes section
  let mistakesHtml = "";
  if (res.mcqMistakes.length === 0) {
    mistakesHtml = `<div class="alert alert-success" style="margin-top:0;">В тестовой части ошибок нет — все ответы верные!</div>`;
  } else {
    mistakesHtml = res.mcqMistakes
      .map(({ number, item, userAnswer, correctAnswer }) => {
        const userStr = userAnswer || "Не выбран (пропущен)";
        return `
          <div class="card">
            <div class="question-header">
              <span class="question-num">Тест #${number}</span>
              <span class="question-topic">${escapeHtml(item.topic)}</span>
            </div>
            <div class="question-text" style="font-size:0.95rem;margin-bottom:0.65rem;">${escapeHtml(item.question)}</div>
            <div class="answer-row answer-wrong"><strong>Ваш ответ:</strong> ${escapeHtml(userStr)}</div>
            <div class="answer-row answer-correct"><strong>Правильный ответ:</strong> ${escapeHtml(correctAnswer)}</div>
            ${item.note ? `<div class="note-box">${escapeHtml(item.note)}</div>` : ""}
            ${renderAiFeedbackBlock(
              s.aiResults[item.id],
              `data-ai-mcq="${escapeHtml(item.id)}"`,
              "Объясни через ИИ"
            )}
          </div>
        `;
      })
      .join("");
  }

  return `
    <h1 class="page-title">Результаты: ${escapeHtml(s.subjectShortTitle)}</h1>
    <p class="page-subtitle">
      ${s.isRetryMistakes ? "Повторный прогон по ошибкам" : s.mode === "exam" ? "Режим экзамена" : "Режим тренировки"}
    </p>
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
      </div>
    </div>

    ${openReviewHtml}

    <h2 class="section-heading">Разбор ошибок по тестам (${res.mcqMistakes.length})</h2>
    ${mistakesHtml}
  `;
}

// --------------------------------------------------------------------------
// Live DOM Patching for Self-Check (No full re-render flicker while dragging slider)
// --------------------------------------------------------------------------

function updateLiveMixedScoresDom() {
  const s = state.session;
  if (!s || !s.isMixed) return;
  const res = evaluateSession(s);
  const totalEl = document.getElementById("liveTotalScore");
  const theoryEl = document.getElementById("liveTheoryScore");
  const taskEl = document.getElementById("liveTaskScore");
  const fillEl = document.getElementById("liveProgressFill");

  if (totalEl) totalEl.textContent = `${formatScore(res.totalPoints)} / ${formatScore(res.totalMax)}`;
  if (theoryEl) theoryEl.textContent = `${formatScore(res.theoryPoints)} / ${res.theoryMax}`;
  if (taskEl) taskEl.textContent = `${formatScore(res.taskPoints)} / ${res.taskMax}`;
  if (fillEl) {
    const pct = res.totalMax > 0 ? Math.min(100, (res.totalPoints / res.totalMax) * 100) : 0;
    fillEl.style.width = `${pct.toFixed(1)}%`;
  }
}

// --------------------------------------------------------------------------
// Main Render & Event Wiring
// --------------------------------------------------------------------------

function render() {
  const appEl = document.getElementById("app");
  const exitBtn = document.getElementById("headerExitBtn");
  updateAiStatusIndicator();

  if (state.loadError) {
    exitBtn.classList.add("hidden");
    appEl.innerHTML = `
      <div class="card">
        <h2>Ошибка загрузки данных</h2>
        <div class="alert alert-error">${escapeHtml(state.loadError)}</div>
        <p class="muted-text" style="margin-top:0.75rem;">
          Если вы открыли <code>index.html</code> напрямую через <code>file://</code>, браузер блокирует <code>fetch()</code> для локальных JSON-файлов. Запустите локальный сервер (например, <code>python -m http.server</code>) или откройте на GitHub Pages.
        </p>
      </div>
    `;
    return;
  }

  if (!state.subjects.taxes || !state.subjects.fin_accounting) {
    return;
  }

  exitBtn.classList.toggle("hidden", state.view === "start");

  if (state.view === "exam" && state.session) {
    appEl.innerHTML = renderExamScreen();
    attachExamListeners();
  } else if (state.view === "results" && state.session) {
    appEl.innerHTML = renderResultsScreen();
    attachResultsListeners();
  } else {
    appEl.innerHTML = renderStartScreen();
    attachStartListeners();
  }
}

function attachStartListeners() {
  const appEl = document.getElementById("app");

  appEl.querySelectorAll("[data-select-subject]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedSubjectId = btn.getAttribute("data-select-subject");
      render();
    });
  });

  appEl.querySelectorAll("[data-fin-format]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.config.finModeType = btn.getAttribute("data-fin-format");
      render();
    });
  });

  appEl.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.config.mode = btn.getAttribute("data-mode");
      render();
    });
  });

  appEl.querySelectorAll("[data-tax-topic-idx]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const idx = Number(cb.getAttribute("data-tax-topic-idx"));
      const topic = state.subjects.taxes.topics[idx];
      const set = new Set(state.config.taxesSelectedTopics);
      if (cb.checked) set.add(topic);
      else set.delete(topic);
      state.config.taxesSelectedTopics = [...set];
      render();
    });
  });

  const taxesCountEl = document.getElementById("taxesCountInput");
  if (taxesCountEl) {
    taxesCountEl.addEventListener("input", () => {
      const v = parseInt(taxesCountEl.value, 10);
      if (!Number.isNaN(v) && v >= 1) state.config.taxesQuestionCount = v;
    });
  }

  const taxesTimerEl = document.getElementById("taxesTimerInput");
  if (taxesTimerEl) {
    taxesTimerEl.addEventListener("input", () => {
      const v = parseInt(taxesTimerEl.value, 10);
      if (!Number.isNaN(v) && v >= 0) state.config.taxesDurationMinutes = v;
    });
  }

  const finMcqEl = document.getElementById("finMcqCountInput");
  if (finMcqEl) {
    finMcqEl.addEventListener("input", () => {
      const v = parseInt(finMcqEl.value, 10);
      if (!Number.isNaN(v) && v >= 1) state.config.finMcqOnlyCount = v;
    });
  }

  const finTimerEl = document.getElementById("finTimerInput");
  if (finTimerEl) {
    finTimerEl.addEventListener("input", () => {
      const v = parseInt(finTimerEl.value, 10);
      if (!Number.isNaN(v) && v >= 0) state.config.finDurationMinutes = v;
    });
  }

  const shuffleEl = document.getElementById("shuffleToggle");
  if (shuffleEl) {
    shuffleEl.addEventListener("change", () => {
      state.config.shuffleOptions = shuffleEl.checked;
    });
  }

  const startBtn = document.getElementById("startExamBtn");
  if (startBtn) {
    startBtn.addEventListener("click", startSession);
  }
}

function attachExamListeners() {
  const appEl = document.getElementById("app");
  const s = state.session;
  const item = s.items[s.currentIndex];

  // Collapse nav on small mobile screens if user hasn't expanded it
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

  // Question number navigation buttons
  appEl.querySelectorAll("[data-goto-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetIdx = Number(btn.getAttribute("data-goto-idx"));
      s.currentIndex = targetIdx;
      s.visitedIds.add(s.items[targetIdx].id);
      render();
    });
  });

  // MCQ radio selection
  appEl.querySelectorAll("[data-mcq-option-idx]").forEach((input) => {
    input.addEventListener("change", () => {
      const optIdx = Number(input.getAttribute("data-mcq-option-idx"));
      s.answers[item.id] = item.options[optIdx];
      render();
    });
  });

  // Open answer textarea auto-save (no full re-render on keystroke)
  const textarea = document.getElementById("openAnswerTextarea");
  if (textarea) {
    textarea.addEventListener("input", () => {
      s.answers[item.id] = textarea.value;
      const clearBtn = document.getElementById("clearOpenBtn");
      if (clearBtn) clearBtn.disabled = !textarea.value.trim();
    });
  }

  // Training / Clear buttons
  const checkBtn = document.getElementById("checkTrainingBtn");
  if (checkBtn) {
    checkBtn.addEventListener("click", () => {
      if (s.answers[item.id]) {
        s.checkedIds.add(item.id);
        render();
      }
    });
  }

  const clearMcqBtn = document.getElementById("clearMcqBtn");
  if (clearMcqBtn) {
    clearMcqBtn.addEventListener("click", () => {
      delete s.answers[item.id];
      render();
    });
  }

  const clearOpenBtn = document.getElementById("clearOpenBtn");
  if (clearOpenBtn) {
    clearOpenBtn.addEventListener("click", () => {
      delete s.answers[item.id];
      render();
    });
  }

  const toggleRevealBtn = document.getElementById("toggleRevealBtn");
  if (toggleRevealBtn) {
    toggleRevealBtn.addEventListener("click", () => {
      if (s.revealedIds.has(item.id)) s.revealedIds.delete(item.id);
      else s.revealedIds.add(item.id);
      render();
    });
  }

  const accountsBtn = document.getElementById("openAccountsBtn");
  if (accountsBtn) {
    accountsBtn.addEventListener("click", () => openAccountsModal(s.referenceAccounts));
  }

  // AI button inside training mode
  appEl.querySelectorAll("[data-ai-mcq]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiExplainMcq(btn.getAttribute("data-ai-mcq")));
  });

  // Prev / Next / Finish
  const prevBtn = document.getElementById("prevBtn");
  if (prevBtn) {
    prevBtn.addEventListener("click", () => {
      if (s.currentIndex > 0) {
        s.currentIndex--;
        s.visitedIds.add(s.items[s.currentIndex].id);
        render();
      }
    });
  }

  const nextBtn = document.getElementById("nextBtn");
  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      if (s.currentIndex < s.items.length - 1) {
        s.currentIndex++;
        s.visitedIds.add(s.items[s.currentIndex].id);
        render();
      }
    });
  }

  const finishBtn = document.getElementById("finishExamBtn");
  if (finishBtn) {
    finishBtn.addEventListener("click", () => {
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
}

function attachResultsListeners() {
  const appEl = document.getElementById("app");
  const s = state.session;

  const retryBtn = document.getElementById("retryMistakesBtn");
  if (retryBtn) {
    retryBtn.addEventListener("click", startMistakesRetrySession);
  }

  const newBtn = document.getElementById("newSessionBtn");
  if (newBtn) {
    newBtn.addEventListener("click", goHome);
  }

  // Theory 4-section rubric checkboxes (live recalculation)
  appEl.querySelectorAll("[data-theory-check]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const itemId = cb.getAttribute("data-theory-check");
      const secIdx = Number(cb.getAttribute("data-section-idx"));
      if (!s.theoryChecks[itemId]) s.theoryChecks[itemId] = [];
      s.theoryChecks[itemId][secIdx] = cb.checked;

      const wrap = appEl.querySelector(`[data-rubric-wrap="${itemId}_${secIdx}"]`);
      if (wrap) wrap.classList.toggle("checked", cb.checked);

      const item = s.items.find((it) => it.id === itemId);
      if (item) {
        const earned = item.rubricSections.reduce(
          (acc, sec, i) => acc + (s.theoryChecks[itemId][i] ? Number(sec.points) : 0),
          0
        );
        const badge = document.getElementById(`theoryBadge_${itemId}`);
        if (badge) badge.textContent = `${formatScore(earned)} / ${item.maxPoints} б.`;
      }
      updateLiveMixedScoresDom();
    });
  });

  // Calculation task 0-10 sliders (live recalculation)
  appEl.querySelectorAll("[data-task-slider]").forEach((slider) => {
    slider.addEventListener("input", () => {
      const itemId = slider.getAttribute("data-task-slider");
      const val = Number(slider.value) || 0;
      s.taskScores[itemId] = val;
      const pill = document.getElementById(`sliderVal_${itemId}`);
      const item = s.items.find((it) => it.id === itemId);
      if (pill && item) pill.textContent = `${formatScore(val)} / ${item.maxPoints}`;
      updateLiveMixedScoresDom();
    });
  });

  // Optional Gemini AI buttons
  appEl.querySelectorAll("[data-ai-mcq]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiExplainMcq(btn.getAttribute("data-ai-mcq")));
  });

  appEl.querySelectorAll("[data-ai-open]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiGradeOpenItem(btn.getAttribute("data-ai-open")));
  });
}

// --------------------------------------------------------------------------
// Modals & Global Navigation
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
  const el = document.getElementById(id);
  if (el) el.classList.add("hidden");
}

function openAccountsModal(accounts) {
  const container = document.getElementById("accountsModalContent");
  if (!container) return;
  const rows = accounts
    .map(
      (a) => `
      <tr>
        <td class="num-col">${escapeHtml(a.code)}</td>
        <td>${escapeHtml(a.name)}</td>
      </tr>
    `
    )
    .join("");
  container.innerHTML = `
    <table class="data-table" style="min-width:320px;">
      <thead><tr><th>Код счета</th><th>Наименование</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
  openModal("accountsModal");
}

function goHome() {
  stopTimer();
  state.session = null;
  state.view = "start";
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// --------------------------------------------------------------------------
// Boot
// --------------------------------------------------------------------------

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("brandHomeBtn")?.addEventListener("click", goHome);
  document.getElementById("headerExitBtn")?.addEventListener("click", goHome);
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
  loadAllSubjects();
});
