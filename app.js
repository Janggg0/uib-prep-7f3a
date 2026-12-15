"use strict";

/* ==========================================================================
   Налоги РК — Статический тренажер + Шпаргалка (GitHub Pages Ready)
   All paths are strictly relative ("./data/...").
   ========================================================================== */

const GEMINI_STORAGE_KEY = "session_prep_gemini_key";
const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const state = {
  bank: null,
  cheatsheet: null,
  loadError: null,

  // Active top tab: "test" | "cheatsheet"
  activeTab: "test",
  // Sub-view inside "test" tab: "start" | "exam" | "results"
  testView: "start",
  navExpandedMobile: false,

  // Session setup config
  config: {
    questionCount: 30,
    durationMinutes: 40,
    selectedTopics: [],
    mode: "exam", // "exam" | "training"
    shuffleOptions: true,
  },

  // Cheatsheet UI state
  cheatSearch: "",
  cheatExpandAll: false,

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
    // Ignore storage errors in restricted environments
  }
}

function updateAiStatusIndicator() {
  const hasKey = Boolean(getApiKey());
  const dot = document.getElementById("aiStatusDot");
  const statusText = document.getElementById("aiKeyStatusText");
  if (dot) dot.classList.toggle("active", hasKey);
  if (statusText) {
    statusText.textContent = hasKey
      ? `Ключ сохранен в браузере. Активирована кнопка «Объясни через ИИ» (${GEMINI_MODEL}).`
      : "Ключ не задан. Тестирование и шпаргалка полностью работают без ключа.";
  }
}

// --------------------------------------------------------------------------
// Data Loading (strictly relative ./data/*.json paths)
// --------------------------------------------------------------------------

async function loadData() {
  try {
    const [taxesRes, cheatRes] = await Promise.all([
      fetch("./data/taxes.json", { cache: "no-cache" }),
      fetch("./data/cheatsheet.json", { cache: "no-cache" }),
    ]);

    if (!taxesRes.ok) throw new Error(`Не удалось загрузить ./data/taxes.json (HTTP ${taxesRes.status})`);
    if (!cheatRes.ok) throw new Error(`Не удалось загрузить ./data/cheatsheet.json (HTTP ${cheatRes.status})`);

    const taxesRaw = await taxesRes.json();
    const cheatRaw = await cheatRes.json();

    const mcqQuestions = (taxesRaw.questions || []).filter((q) => q.type === "mcq");
    const topics = [];
    for (const q of mcqQuestions) {
      if (q.topic && !topics.includes(q.topic)) topics.push(q.topic);
    }

    state.bank = {
      title: taxesRaw.title || "Налогообложение РК (Налоги)",
      shortTitle: taxesRaw.short_title || "Налоги",
      aiPersona: taxesRaw.ai_persona || "опытный преподаватель по курсу «Налоги и налогообложение РК»",
      questions: mcqQuestions,
      topics,
      warningCount: mcqQuestions.filter((q) => Boolean(q.warning)).length,
    };
    state.cheatsheet = cheatRaw;
    state.loadError = null;
  } catch (err) {
    console.error("Failed to load data:", err);
    state.loadError = err.message || String(err);
  }
  render();
}

// --------------------------------------------------------------------------
// Exam Session Builder
// --------------------------------------------------------------------------

function prepareQuestionItem(q, shuffleOptions) {
  return {
    id: q.id,
    topic: q.topic || "Общие вопросы",
    question: q.question,
    options: shuffleOptions ? shuffleArray(q.options) : [...q.options],
    correctAnswer: q.correct_answer,
    warning: q.warning || null,
    note: q.note || null,
    raw: q,
  };
}

function startSession() {
  if (!state.bank) return;
  const cfg = state.config;
  let pool = state.bank.questions;

  if (cfg.selectedTopics.length > 0) {
    const allowed = new Set(cfg.selectedTopics);
    pool = pool.filter((q) => allowed.has(q.topic));
  }

  const count = Math.max(1, Math.min(cfg.questionCount, pool.length));
  const items = sampleArray(pool, count).map((q) => prepareQuestionItem(q, cfg.shuffleOptions));
  const durationMinutes = Math.max(0, Number(cfg.durationMinutes) || 0);

  initSession({
    mode: cfg.mode,
    shuffleOptions: cfg.shuffleOptions,
    isRetryMistakes: false,
    durationSeconds: durationMinutes * 60,
    items,
  });
}

function startMistakesRetrySession() {
  const prev = state.session;
  if (!prev) return;
  const res = evaluateSession(prev);
  if (res.mistakes.length === 0) return;

  const failedItems = shuffleArray(res.mistakes).map((m) =>
    prepareQuestionItem(m.item.raw, prev.shuffleOptions)
  );
  const durationSec = prev.durationSeconds > 0 ? Math.max(120, failedItems.length * 80) : 0;

  initSession({
    mode: prev.mode,
    shuffleOptions: prev.shuffleOptions,
    isRetryMistakes: true,
    durationSeconds: durationSec,
    items: failedItems,
  });
}

function initSession(opts) {
  stopTimer();
  state.session = {
    ...opts,
    startedAt: Date.now(),
    finishedAt: null,
    timedOut: false,
    currentIndex: 0,
    answers: {},
    visitedIds: new Set(opts.items.length ? [opts.items[0].id] : []),
    checkedIds: new Set(),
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
// Evaluation
// --------------------------------------------------------------------------

function getItemNavStatus(session, idx) {
  const item = session.items[idx];
  if (idx === session.currentIndex) return "current";
  if (session.mode === "training" && session.checkedIds.has(item.id)) {
    return session.answers[item.id] === item.correctAnswer ? "correct" : "wrong";
  }
  if (session.answers[item.id]) return "answered";
  if (session.visitedIds.has(item.id)) return "skipped";
  return "unseen";
}

function evaluateSession(session) {
  let correct = 0;
  let wrong = 0;
  let unanswered = 0;
  const outcomes = [];
  const mistakes = [];

  session.items.forEach((item, idx) => {
    const userAnswer = session.answers[item.id] || null;
    const isCorrect = userAnswer === item.correctAnswer;
    if (!userAnswer) unanswered++;
    else if (isCorrect) correct++;
    else wrong++;

    const out = {
      number: idx + 1,
      item,
      userAnswer,
      correctAnswer: item.correctAnswer,
      isCorrect,
    };
    outcomes.push(out);
    if (!isCorrect) mistakes.push(out);
  });

  const total = session.items.length;
  const percent = total > 0 ? (correct / total) * 100 : 0;
  const warnedCorrect = outcomes.filter((o) => o.isCorrect && Boolean(o.item.warning));

  return {
    total,
    correct,
    wrong,
    unanswered,
    percent,
    outcomes,
    mistakes,
    warnedCorrect,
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
// Gemini API Direct Client Fetch (Optional, user's own localStorage key)
// --------------------------------------------------------------------------

async function handleAiExplain(itemId) {
  const s = state.session;
  if (!s || !state.bank) return;
  const item = s.items.find((it) => it.id === itemId);
  if (!item) return;

  const apiKey = getApiKey();
  if (!apiKey) {
    openModal("aiModal");
    return;
  }

  s.aiResults[itemId] = { loading: true, text: "", error: "" };
  render();

  const userAns = s.answers[itemId] || "Не выбран (пропущен)";
  const warnHint = item.warning ? `\nПримечание по сверке с лекциями: ${item.warning}` : "";
  const prompt =
    `Ты — ${state.bank.aiPersona}. Дисциплина: «${state.bank.title}», тема: «${item.topic}».\n` +
    `Студент допустил ошибку в тесте.\n\n` +
    `Вопрос: ${item.question}\n` +
    `Ответ студента: ${userAns}\n` +
    `Ответ в базе: ${item.correctAnswer}${warnHint}\n\n` +
    `Кратко, строго по сути в 2–3 предложениях объясни налоговое правило по НК РК (2026), ` +
    `почему правильный ответ именно такой (если в базе опечатка по примечанию — обязательно укажи это). ` +
    `Без приветствий и вводных фраз.`;

  try {
    const res = await fetch(GEMINI_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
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
    s.aiResults[itemId] = { loading: false, text, error: "" };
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

function renderAiBlock(aiState, itemId) {
  const hasKey = Boolean(getApiKey());
  if (aiState?.loading) {
    return `<div class="ai-box">ИИ анализирует налоговое правило (${GEMINI_MODEL})...</div>`;
  }
  let html = "";
  if (aiState?.error) {
    html += `<div class="alert alert-error">${escapeHtml(aiState.error)}</div>`;
  }
  if (aiState?.text) {
    html += `<div class="ai-box"><strong>Объяснение ИИ (${GEMINI_MODEL}):</strong><br/>${escapeHtml(aiState.text)}</div>`;
  }
  html += `
    <div class="card-footer-actions">
      <button type="button" class="btn btn-ai btn-sm" data-ai-explain="${escapeHtml(itemId)}">
        Объясни через ИИ
      </button>
      ${!hasKey ? `<span class="field-hint" style="margin:0;">Укажите API-ключ в кнопке «ИИ» сверху</span>` : ""}
    </div>
  `;
  return html;
}

// --------------------------------------------------------------------------
// View 1: Start Screen (Taxes Only — Instant Launch)
// --------------------------------------------------------------------------

function renderStartScreen() {
  const bank = state.bank;
  const cfg = state.config;
  const selectedSet = new Set(cfg.selectedTopics);
  const availableCount =
    selectedSet.size > 0
      ? bank.questions.filter((q) => selectedSet.has(q.topic)).length
      : bank.questions.length;
  const effectiveCount = Math.min(cfg.questionCount, Math.max(1, availableCount));

  const topicsCheckboxes = bank.topics
    .map((topic, idx) => {
      const cnt = bank.questions.filter((q) => q.topic === topic).length;
      const checked = selectedSet.has(topic) ? "checked" : "";
      return `
        <label class="topic-check">
          <input type="checkbox" data-topic-idx="${idx}" ${checked} />
          <span>${escapeHtml(topic)} <span style="color:#64748B;">(${cnt})</span></span>
        </label>
      `;
    })
    .join("");

  const warnMeta = bank.warningCount > 0 ? ` · ${bank.warningCount} спорных отмечено по лекциям` : "";

  return `
    <h1 class="page-title">Финальный экзамен: Налоги РК</h1>
    <p class="page-subtitle">Настройте параметры попытки или откройте «Шпаргалку» по 15 лекциям в шапке.</p>

    <div class="card">
      <div class="bank-banner">
        <div>
          <div class="bank-banner-title">${escapeHtml(bank.title)}</div>
          <div class="bank-banner-meta">
            В базе <strong>${bank.questions.length}</strong> уникальных тестов · ${bank.topics.length} тем${warnMeta}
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
          <label class="field-label" for="questionCountInput">Количество вопросов (из ${availableCount})</label>
          <input
            type="number"
            id="questionCountInput"
            class="number-input"
            min="1"
            max="${Math.max(1, availableCount)}"
            value="${effectiveCount}"
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="timerMinutesInput">Таймер, минут (0 — без ограничения)</label>
          <input
            type="number"
            id="timerMinutesInput"
            class="number-input"
            min="0"
            max="180"
            step="5"
            value="${cfg.durationMinutes}"
          />
        </div>
      </div>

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
                ? "Результаты, разбор ошибок и предупреждения по лекциям — в конце."
                : "Проверка ответа и сверка с лекциями сразу после каждого вопроса."
            }
          </p>
        </div>

        <div class="field-group">
          <span class="field-label">Варианты ответов</span>
          <label class="toggle-row">
            <span>Перемешивать варианты</span>
            <input type="checkbox" id="shuffleToggle" ${cfg.shuffleOptions ? "checked" : ""} />
          </label>
          <p class="field-hint">Порядок фиксируется на время всей попытки.</p>
        </div>
      </div>

      <button type="button" class="btn btn-primary btn-block" id="startExamBtn">
        ${cfg.mode === "exam" ? "Начать экзамен" : "Начать тренировку"}
      </button>
    </div>
  `;
}

// --------------------------------------------------------------------------
// View 2: Exam Screen (Academo Style)
// --------------------------------------------------------------------------

function renderExamScreen() {
  const s = state.session;
  const idx = s.currentIndex;
  const item = s.items[idx];
  const answeredCount = Object.keys(s.answers).length;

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

  const navBtnsHtml = s.items
    .map((_, i) => {
      const st = getItemNavStatus(s, i);
      return `<button type="button" class="nav-btn status-${st}" data-goto-idx="${i}">${i + 1}</button>`;
    })
    .join("");

  const legendHtml =
    s.mode === "training"
      ? `
      <div class="nav-legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#1F3A5F;"></span>Текущий</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#DCFCE7;border:1px solid #15803D;"></span>Верно</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FEE2E2;border:1px solid #DC2626;"></span>Ошибка</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#E6F4EA;border:1px solid #2E7D32;"></span>Выбран</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FEF7E0;border:1px solid #D97706;"></span>Пропущен</span>
      </div>`
      : `
      <div class="nav-legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#1F3A5F;"></span>Текущий</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#E6F4EA;border:1px solid #2E7D32;"></span>Отвечен</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FEF7E0;border:1px solid #D97706;"></span>Пропущен</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FFFFFF;border:1px solid #CBD5E1;"></span>Не открыт</span>
      </div>`;

  const saved = s.answers[item.id] || null;
  const isChecked = s.mode === "training" && s.checkedIds.has(item.id);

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
            data-option-idx="${oIdx}"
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
      ? `<div class="alert alert-success"><strong>Верно!</strong> Ответ в базе: ${escapeHtml(item.correctAnswer)}</div>`
      : `<div class="alert alert-error"><strong>Неверно.</strong> Ответ в базе: ${escapeHtml(item.correctAnswer)}</div>`;

    trainingFeedbackHtml += renderWarningCallout(item.warning);

    if (!isRight || item.warning) {
      trainingFeedbackHtml += renderAiBlock(s.aiResults[item.id], item.id);
    }
  }

  const middleBtn =
    s.mode === "training"
      ? `<button type="button" class="btn btn-secondary" id="checkTrainingBtn" ${!saved || isChecked ? "disabled" : ""}>Проверить ответ</button>`
      : `<button type="button" class="btn btn-secondary" id="clearMcqBtn" ${!saved ? "disabled" : ""}>Сбросить выбор</button>`;

  return `
    <div class="exam-topbar">
      <div class="exam-topbar-info">
        <div class="exam-topbar-title">
          <span>Налоги РК</span>
          <span class="badge">${modeBadge}</span>
          ${retryBadge}
        </div>
        <div class="exam-topbar-meta">
          Отвечено: <strong>${answeredCount}</strong> из <strong>${s.items.length}</strong>
        </div>
      </div>
      <div class="${timerCls}" id="liveTimerPill">${timerInner}</div>
    </div>

    <div class="nav-panel">
      <div class="nav-panel-head">
        <span class="nav-panel-title">Навигация по вопросам</span>
        <button type="button" class="nav-toggle-btn" id="toggleNavBtn">
          ${state.navExpandedMobile ? "Свернуть" : "Развернуть"}
        </button>
      </div>
      <div id="navGridBody">
        <div class="nav-grid">${navBtnsHtml}</div>
        ${legendHtml}
      </div>
    </div>

    <div class="card">
      <div class="question-header">
        <span class="question-num">Вопрос ${idx + 1} из ${s.items.length}</span>
        <span class="question-topic">${escapeHtml(item.topic)}</span>
      </div>
      <div class="question-text">${escapeHtml(item.question)}</div>
      <div class="options-list">${optionsHtml}</div>
      ${trainingFeedbackHtml}
    </div>

    <div class="exam-actions">
      <button type="button" class="btn btn-secondary" id="prevBtn" ${idx === 0 ? "disabled" : ""}>← Назад</button>
      ${middleBtn}
      <button type="button" class="btn btn-secondary" id="nextBtn" ${idx >= s.items.length - 1 ? "disabled" : ""}>Далее →</button>
      <button type="button" class="btn btn-primary btn-finish" id="finishExamBtn">Завершить экзамен</button>
    </div>
  `;
}

// --------------------------------------------------------------------------
// View 3: Results & Mistakes Review Screen
// --------------------------------------------------------------------------

function renderResultsScreen() {
  const s = state.session;
  const res = evaluateSession(s);

  const timeoutBanner = s.timedOut
    ? `<div class="alert alert-warn" style="margin-top:0;margin-bottom:0.85rem;">Время экзамена истекло — попытка была завершена автоматически.</div>`
    : "";

  let mistakesHtml = "";
  if (res.mistakes.length === 0) {
    mistakesHtml = `<div class="alert alert-success" style="margin-top:0;">Ошибок нет — вы ответили правильно на все вопросы!</div>`;
  } else {
    mistakesHtml = res.mistakes
      .map(({ number, item, userAnswer, correctAnswer }) => {
        const userStr = userAnswer || "Не выбран (пропущен)";
        return `
          <div class="card">
            <div class="question-header">
              <span class="question-num">Вопрос #${number}</span>
              <span class="question-topic">${escapeHtml(item.topic)}</span>
            </div>
            <div class="question-text" style="font-size:0.95rem;margin-bottom:0.65rem;">${escapeHtml(item.question)}</div>
            <div class="answer-row answer-wrong"><strong>Ваш ответ:</strong> ${escapeHtml(userStr)}</div>
            <div class="answer-row answer-correct"><strong>Ответ в базе:</strong> ${escapeHtml(correctAnswer)}</div>
            ${renderWarningCallout(item.warning)}
            ${renderAiBlock(s.aiResults[item.id], item.id)}
          </div>
        `;
      })
      .join("");
  }

  let warnedCorrectHtml = "";
  if (res.warnedCorrect.length > 0) {
    const cards = res.warnedCorrect
      .map(
        ({ number, item, correctAnswer }) => `
        <div class="card">
          <div class="question-header">
            <span class="question-num">Вопрос #${number} (совпал с базой)</span>
            <span class="question-topic">${escapeHtml(item.topic)}</span>
          </div>
          <div class="question-text" style="font-size:0.94rem;margin-bottom:0.5rem;">${escapeHtml(item.question)}</div>
          <div class="answer-row answer-correct"><strong>Ответ в базе:</strong> ${escapeHtml(correctAnswer)}</div>
          ${renderWarningCallout(item.warning)}
        </div>
      `
      )
      .join("");
    warnedCorrectHtml = `
      <h2 class="section-heading">Спорные вопросы среди верных ответов (${res.warnedCorrect.length})</h2>
      ${cards}
    `;
  }

  return `
    <h1 class="page-title">Результаты: Налоги РК</h1>
    <p class="page-subtitle">
      ${s.isRetryMistakes ? "Повторный прогон по ошибкам" : s.mode === "exam" ? "Режим экзамена" : "Режим тренировки"}
    </p>
    ${timeoutBanner}

    <div class="card">
      <div class="metrics-grid">
        <div class="metric-card metric-primary">
          <div class="metric-label">Итоговый балл</div>
          <div class="metric-value">${res.percent.toFixed(1)}%</div>
          <div class="metric-sub">${res.correct} из ${res.total} верно</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Верных ответов</div>
          <div class="metric-value">${res.correct} / ${res.total}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Ошибок и пропусков</div>
          <div class="metric-value">${res.mistakes.length}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Время прохождения</div>
          <div class="metric-value">${formatDuration(res.elapsedSeconds)}</div>
        </div>
      </div>

      <div class="progress-track">
        <div class="progress-fill" style="width:${Math.min(100, res.percent).toFixed(1)}%;"></div>
      </div>

      <div class="results-actions">
        ${
          res.mistakes.length > 0
            ? `<button type="button" class="btn btn-primary" id="retryMistakesBtn">Прогнать только ошибки (${res.mistakes.length})</button>`
            : ""
        }
        <button type="button" class="btn btn-secondary" id="newSessionBtn">Начать новую сессию</button>
        <button type="button" class="btn btn-ghost" id="openCheatFromResultsBtn">Открыть шпаргалку</button>
      </div>
    </div>

    <h2 class="section-heading">Работа над ошибками (${res.mistakes.length})</h2>
    ${mistakesHtml}
    ${warnedCorrectHtml}
  `;
}

// --------------------------------------------------------------------------
// View 4: Шпаргалка (Cheat Sheet by 15 Lectures with Instant Search)
// --------------------------------------------------------------------------

function renderCheatSheetScreen() {
  const cs = state.cheatsheet;
  if (!cs) return "";

  const q = state.cheatSearch.trim();
  const qLower = q.toLowerCase();

  // Filter quick summary table rows
  const summaryRows = (cs.quick_summary_table?.rows || []).filter((row) =>
    !qLower || row.some((cell) => String(cell).toLowerCase().includes(qLower))
  );

  let summaryHtml = "";
  if (summaryRows.length > 0) {
    const headers = cs.quick_summary_table.headers
      .map((h) => `<th>${escapeHtml(h)}</th>`)
      .join("");
    const bodyRows = summaryRows
      .map(
        (row) =>
          `<tr>${row.map((cell) => `<td>${highlightText(cell, q)}</td>`).join("")}</tr>`
      )
      .join("");

    summaryHtml = `
      <details class="cheat-section" ${qLower || state.cheatExpandAll ? "open" : "open"}>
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

  // Filter topic sections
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
                </div>
              `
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
      : `<div class="card"><p class="muted-text" style="margin:0;">По запросу «${escapeHtml(q)}» ничего не найдено. Попробуйте другое ключевое слово (например: КПН, 16%, 31 марта, КФХ, 450 млн).</p></div>`;

  const resumeBanner =
    state.session && !state.session.finishedAt
      ? `
        <div class="alert alert-warn" style="margin-top:0;margin-bottom:0.85rem;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.5rem;">
          <span>У вас идет активная попытка тестирования.</span>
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
      ${
        q
          ? `<button type="button" class="btn btn-secondary" id="clearCheatSearchBtn">Сброс</button>`
          : ""
      }
    </div>

    <div class="cheat-controls">
      <span>Найдено разделов: <strong>${matchedSections.length}</strong> из ${(cs.sections || []).length}</span>
      <button type="button" class="nav-toggle-btn" id="toggleExpandAllCheatBtn">
        ${state.cheatExpandAll ? "Свернуть все" : "Развернуть все"}
      </button>
    </div>

    <div id="cheatResultsWrap">
      ${summaryHtml}
      ${sectionsHtml}
    </div>
  `;
}

// --------------------------------------------------------------------------
// Main Render & Event Wiring
// --------------------------------------------------------------------------

function render() {
  const appEl = document.getElementById("app");
  updateAiStatusIndicator();

  // Header tab active styles
  document.getElementById("tabTestBtn")?.classList.toggle("active", state.activeTab === "test");
  document.getElementById("tabCheatBtn")?.classList.toggle("active", state.activeTab === "cheatsheet");

  if (state.loadError) {
    appEl.innerHTML = `
      <div class="card">
        <h2>Ошибка загрузки данных</h2>
        <div class="alert alert-error">${escapeHtml(state.loadError)}</div>
        <p class="muted-text" style="margin-top:0.75rem;">
          Если вы открыли <code>index.html</code> через <code>file://</code>, браузер блокирует <code>fetch()</code> для локальных JSON-файлов. Запустите локальный сервер (<code>python -m http.server</code>) или откройте на GitHub Pages.
        </p>
      </div>
    `;
    return;
  }

  if (!state.bank || !state.cheatsheet) return;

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
  } else {
    appEl.innerHTML = renderStartScreen();
    attachStartListeners();
  }
}

function attachStartListeners() {
  const appEl = document.getElementById("app");

  document.getElementById("goToCheatFromStartBtn")?.addEventListener("click", () => {
    state.activeTab = "cheatsheet";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  appEl.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.config.mode = btn.getAttribute("data-mode");
      render();
    });
  });

  appEl.querySelectorAll("[data-topic-idx]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const idx = Number(cb.getAttribute("data-topic-idx"));
      const topic = state.bank.topics[idx];
      const set = new Set(state.config.selectedTopics);
      if (cb.checked) set.add(topic);
      else set.delete(topic);
      state.config.selectedTopics = [...set];
      render();
    });
  });

  const qCountEl = document.getElementById("questionCountInput");
  if (qCountEl) {
    qCountEl.addEventListener("input", () => {
      const v = parseInt(qCountEl.value, 10);
      if (!Number.isNaN(v) && v >= 1) state.config.questionCount = v;
    });
  }

  const timerEl = document.getElementById("timerMinutesInput");
  if (timerEl) {
    timerEl.addEventListener("input", () => {
      const v = parseInt(timerEl.value, 10);
      if (!Number.isNaN(v) && v >= 0) state.config.durationMinutes = v;
    });
  }

  const shuffleEl = document.getElementById("shuffleToggle");
  if (shuffleEl) {
    shuffleEl.addEventListener("change", () => {
      state.config.shuffleOptions = shuffleEl.checked;
    });
  }

  document.getElementById("startExamBtn")?.addEventListener("click", startSession);
}

function attachExamListeners() {
  const appEl = document.getElementById("app");
  const s = state.session;
  const item = s.items[s.currentIndex];

  // Mobile nav collapse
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

  appEl.querySelectorAll("[data-option-idx]").forEach((input) => {
    input.addEventListener("change", () => {
      const optIdx = Number(input.getAttribute("data-option-idx"));
      s.answers[item.id] = item.options[optIdx];
      render();
    });
  });

  document.getElementById("checkTrainingBtn")?.addEventListener("click", () => {
    if (s.answers[item.id]) {
      s.checkedIds.add(item.id);
      render();
    }
  });

  document.getElementById("clearMcqBtn")?.addEventListener("click", () => {
    delete s.answers[item.id];
    render();
  });

  appEl.querySelectorAll("[data-ai-explain]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiExplain(btn.getAttribute("data-ai-explain")));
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
    const unanswered = s.items.filter((it) => !s.answers[it.id]).length;
    if (unanswered > 0) {
      const msg = document.getElementById("finishModalMessage");
      if (msg) {
        msg.textContent = `У вас осталось ${unanswered} неотвеченных вопросов. Они будут засчитаны как ошибки. Завершить экзамен сейчас?`;
      }
      openModal("finishModal");
    } else {
      finishSession(false);
    }
  });
}

function attachResultsListeners() {
  const appEl = document.getElementById("app");

  document.getElementById("retryMistakesBtn")?.addEventListener("click", startMistakesRetrySession);
  document.getElementById("newSessionBtn")?.addEventListener("click", goStartNew);
  document.getElementById("openCheatFromResultsBtn")?.addEventListener("click", () => {
    state.activeTab = "cheatsheet";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  appEl.querySelectorAll("[data-ai-explain]").forEach((btn) => {
    btn.addEventListener("click", () => handleAiExplain(btn.getAttribute("data-ai-explain")));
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
  loadData();
});
