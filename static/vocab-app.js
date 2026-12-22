/* ==========================================================================
   HanziLet Pro — Upgraded Vocabulary, Grammar & SRS Engine for CN Voice Studio
   ========================================================================== */

(function () {
  "use strict";

  const BUILTIN_SETS = window.CHINESE_STUDY_DATA || [];
  const LOCAL_PROGRESS_KEY = "cn_voice_hanzilet_pro_v2";
  const DAY_MS = 24 * 3600 * 1000;

  let customSets = [];
  let ALL_SETS = [];
  let ALL_CARDS = [];
  const CARD_MAP = new Map();

  const defaultState = {
    currentSetId: "bai-01",
    currentMode: "flashcards",
    status: {},      // cardId -> 'learning' | 'mastered'
    starred: {},     // cardId -> true
    wrongCount: {},  // cardId -> number
    matchBest: {},   // setId -> seconds
    srs: {},         // cardId -> { interval: days, ease: 2.5, reps: 0, due: timestamp }
    streak: { count: 0, lastDate: "", todayReviewed: 0 },
    mixSetIds: ["bai-01", "bai-02"],
    settings: {
      theme: "dark",
      useNeuralTts: true,
      autoSpeak: true,
      useSrs: true,
      autoAdvanceMc: true,
      showPinyinFront: false,
      showHanViet: true,
      frontSide: "hanzi",
      matchPairsCount: 6,
    },
  };

  let state = loadLocalState();
  let syncProgressTimer = null;

  // Sessions
  let fcSession = { deck: [], index: 0, flipped: false, filter: "all", finished: false, roundKnown: 0, roundLearning: 0, autoTimer: null };
  let learnSession = { pool: [], progress: {}, queue: [], currentQ: null, answered: false, totalTarget: 0, autoTimer: null };
  let contextSession = { deck: [], index: 0, currentQ: null, answered: false, correctCount: 0, finished: false };
  let dictSession = { deck: [], index: 0, answered: false, wasCorrect: false, userInput: "", hintLevel: 0, correctCount: 0, finished: false };
  let matchSession = { tiles: [], selectedTileId: null, matchedPairs: 0, totalPairs: 0, startTime: 0, penaltyMs: 0, timerInterval: null, finished: false, finalTime: 0 };
  let testSession = { count: 15, includeTF: true, includeMC: true, includeWritten: true, questions: [], submitted: false };

  let listFilter = "all";
  let editingDeckId = "";
  let editorCards = [];
  let activeWriter = null;
  let activeStrokeWord = "";
  let activeStrokeChar = "";

  // ==================== HELPERS & AUDIO ====================
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function removeVnTones(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .trim();
  }

  function normalizePinyin(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[āáǎà]/g, "a")
      .replace(/[ēéěè]/g, "e")
      .replace(/[īíǐì]/g, "i")
      .replace(/[ōóǒò]/g, "o")
      .replace(/[ūúǔù]/g, "u")
      .replace(/[ǖǘǚǜü]/g, "v")
      .replace(/[1-5]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function showToast(msg) {
    const box = document.getElementById("toastContainer");
    if (!box) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function recordStudyActivity() {
    const today = todayStr();
    if (!state.streak) state.streak = { count: 0, lastDate: "", todayReviewed: 0 };
    if (state.streak.lastDate === today) {
      state.streak.todayReviewed = (state.streak.todayReviewed || 0) + 1;
    } else {
      const yesterday = new Date(Date.now() - DAY_MS);
      const yStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
      state.streak.count = state.streak.lastDate === yStr ? (state.streak.count || 0) + 1 : 1;
      state.streak.lastDate = today;
      state.streak.todayReviewed = 1;
    }
  }

  async function speakChinese(text, slow = false) {
    const clean = String(text || "").replace(/\(.*?\)/g, "").trim();
    if (!clean) return;
    const ratePct = slow ? -35 : 0;

    if (state.settings.useNeuralTts && typeof window.speakNeuralChinese === "function") {
      try {
        await window.speakNeuralChinese(clean, ratePct);
        return;
      } catch (_e) {
        // Fallback to browser TTS if offline
      }
    }
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = "zh-CN";
        u.rate = slow ? 0.6 : 0.9;
        window.speechSynthesis.speak(u);
      } catch (_e) {}
    }
  }

  // ==================== DATA & PERSISTENCE ====================
  function loadLocalState() {
    try {
      const raw = localStorage.getItem(LOCAL_PROGRESS_KEY);
      if (!raw) return JSON.parse(JSON.stringify(defaultState));
      const p = JSON.parse(raw);
      return {
        ...JSON.parse(JSON.stringify(defaultState)),
        ...p,
        settings: { ...defaultState.settings, ...(p.settings || {}) },
        streak: { ...defaultState.streak, ...(p.streak || {}) },
      };
    } catch (_e) {
      return JSON.parse(JSON.stringify(defaultState));
    }
  }

  function saveState() {
    try {
      localStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify(state));
    } catch (_e) {}
    clearTimeout(syncProgressTimer);
    syncProgressTimer = setTimeout(() => {
      fetch("/api/vocab/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state),
      }).catch(() => {});
    }, 600);
  }

  function rebuildCatalog() {
    ALL_SETS = [...customSets, ...BUILTIN_SETS];
    ALL_CARDS = [];
    CARD_MAP.clear();
    ALL_SETS.forEach((s) => {
      (s.cards || []).forEach((c) => {
        if (!c.pinyinPlain) c.pinyinPlain = normalizePinyin(c.pinyin);
        ALL_CARDS.push(c);
        CARD_MAP.set(c.id, c);
      });
    });
  }

  // ==================== SRS & MASTERY ENGINE ====================
  function getCardStatus(cardId) {
    return state.status[cardId] || "unseen";
  }

  function isCardDue(cardId) {
    const rec = state.srs?.[cardId];
    if (!rec || !rec.due) return false;
    return rec.due <= Date.now();
  }

  function gradeCardSrs(cardId, rating) {
    // rating: 1 = Quên (<10p), 2 = Khó (1d), 3 = Tốt (3d+), 4 = Dễ (7d+)
    if (!state.srs) state.srs = {};
    const prev = state.srs[cardId] || { interval: 0, ease: 2.5, reps: 0, due: 0 };
    let { interval, ease, reps } = prev;
    const now = Date.now();
    let due = now;

    if (rating === 1) {
      reps = 0;
      interval = 0;
      ease = Math.max(1.3, ease - 0.2);
      due = now + 10 * 60 * 1000; // 10 phút sau ôn lại
      state.status[cardId] = "learning";
      state.wrongCount[cardId] = (state.wrongCount[cardId] || 0) + 1;
    } else if (rating === 2) {
      reps += 1;
      interval = Math.max(1, Math.round((interval || 1) * 1.2));
      ease = Math.max(1.3, ease - 0.15);
      due = now + interval * DAY_MS;
      state.status[cardId] = interval >= 3 ? "mastered" : "learning";
    } else if (rating === 3) {
      reps += 1;
      interval = reps === 1 ? 3 : Math.max(3, Math.round((interval || 2) * ease));
      due = now + interval * DAY_MS;
      state.status[cardId] = "mastered";
    } else {
      reps += 1;
      ease = Math.min(3.2, ease + 0.15);
      interval = reps === 1 ? 7 : Math.max(7, Math.round((interval || 4) * ease * 1.3));
      due = now + interval * DAY_MS;
      state.status[cardId] = "mastered";
    }

    state.srs[cardId] = { interval, ease: Number(ease.toFixed(2)), reps, due };
    recordStudyActivity();
    saveState();
    updateTopAndSidebarStats();
  }

  function previewNextSrsLabels(cardId) {
    const prev = state.srs?.[cardId] || { interval: 0, ease: 2.5, reps: 0 };
    const hardD = Math.max(1, Math.round((prev.interval || 1) * 1.2));
    const goodD = prev.reps === 0 ? 3 : Math.max(3, Math.round((prev.interval || 2) * prev.ease));
    const easyD = prev.reps === 0 ? 7 : Math.max(7, Math.round((prev.interval || 4) * (prev.ease + 0.15) * 1.3));
    return { again: "10 phút", hard: `${hardD} ngày`, good: `${goodD} ngày`, easy: `${easyD} ngày` };
  }

  function setCardStatusSimple(cardId, newStatus) {
    if (newStatus === "mastered") {
      gradeCardSrs(cardId, 3);
    } else if (newStatus === "learning") {
      gradeCardSrs(cardId, 1);
    } else {
      delete state.status[cardId];
      delete state.srs?.[cardId];
      saveState();
      updateTopAndSidebarStats();
    }
  }

  function isStarred(cardId) {
    return Boolean(state.starred[cardId]);
  }

  function toggleStar(cardId) {
    if (state.starred[cardId]) {
      delete state.starred[cardId];
      showToast("Đã bỏ dấu sao");
    } else {
      state.starred[cardId] = true;
      showToast("⭐ Đã thêm vào từ đánh dấu sao");
    }
    saveState();
    renderSidebar();
  }

  // ==================== ACTIVE SET RESOLUTION ====================
  function getActiveSet() {
    const id = state.currentSetId;
    if (id === "smart-due") {
      const dueCards = ALL_CARDS.filter((c) => isCardDue(c.id));
      return {
        id: "smart-due",
        title: "⏰ Từ vựng đến hạn ôn hôm nay (SRS)",
        badge: "Lịch lặp lại ngắt quãng",
        category: "smart",
        summary: "Các từ đã đến chu kỳ cần nhắc lại hôm nay theo thuật toán SRS để chuyển vào trí nhớ dài hạn.",
        cards: dueCards,
        grammar: "",
      };
    }
    if (id === "smart-weak") {
      const cards = ALL_CARDS.filter((c) => getCardStatus(c.id) === "learning" || (state.wrongCount[c.id] || 0) > 0)
        .sort((a, b) => (state.wrongCount[b.id] || 0) - (state.wrongCount[a.id] || 0));
      return {
        id: "smart-weak",
        title: "🔥 Từ đang học & Hay nhầm",
        badge: "Ưu tiên ôn kỹ",
        category: "smart",
        summary: "Tự động gom và xếp các từ bạn hay trả lời sai lên đầu để xoáy sâu khắc phục.",
        cards,
        grammar: "",
      };
    }
    if (id === "smart-starred") {
      return {
        id: "smart-starred",
        title: "⭐ Từ vựng đánh dấu sao",
        badge: "Bộ thẻ riêng",
        category: "smart",
        summary: "Các từ quan trọng bạn đã gắn dấu sao trong quá trình học.",
        cards: ALL_CARDS.filter((c) => isStarred(c.id)),
        grammar: "",
      };
    }
    if (id === "smart-all") {
      return {
        id: "smart-all",
        title: `📚 Toàn bộ kho từ vựng (${ALL_CARDS.length} từ)`,
        badge: "Tổng hợp toàn bộ",
        category: "smart",
        summary: "Gộp tất cả 30 bài giáo trình, 12 bộ chuyên ngành Vision và các bộ thẻ bạn tự tạo.",
        cards: ALL_CARDS,
        grammar: "",
      };
    }
    if (id === "smart-vision") {
      const vCards = ALL_CARDS.filter((c) => String(c.setId).startsWith("vision-"));
      return {
        id: "smart-vision",
        title: "🏭 Toàn bộ Từ vựng Vision & Công xưởng",
        badge: "Chuyên ngành Vision",
        category: "smart",
        summary: `Gộp ${vCards.length} thuật ngữ nhà máy, sự cố, chất lượng, camera, lens, AI, PLC, C#.`,
        cards: vCards,
        grammar: "",
      };
    }
    if (id === "smart-mix") {
      const chosen = new Set(state.mixSetIds || []);
      const picked = ALL_SETS.filter((s) => chosen.has(s.id));
      const cards = [];
      picked.forEach((s) => cards.push(...(s.cards || [])));
      return {
        id: "smart-mix",
        title: `🎯 Bộ ôn tập trộn (${picked.length} học phần)`,
        badge: "Trộn bài",
        category: "smart",
        summary: picked.map((s) => s.title).join(", ") || "Chưa chọn bài nào.",
        cards,
        grammar: "",
      };
    }

    const found = ALL_SETS.find((s) => s.id === id) || ALL_SETS[0] || { id: "empty", title: "Trống", cards: [] };
    return {
      id: found.id,
      title: found.title,
      category: found.category || "lesson",
      badge:
        found.category === "custom"
          ? "✨ Bộ thẻ của tôi"
          : found.category === "vision"
          ? "🏭 Chuyên ngành Vision"
          : found.category === "topic"
          ? "📐 Chuyên đề Ngữ pháp"
          : "📘 Bài giảng",
      summary: found.summary || "",
      cards: found.cards || [],
      grammar: found.grammar || "",
    };
  }

  // ==================== SIDEBAR & HEADER ====================
  function renderSidebar() {
    const smartList = document.getElementById("smartSetsList");
    const lessonList = document.getElementById("lessonSetsList");
    if (!smartList || !lessonList) return;

    const filterVal = removeVnTones(document.getElementById("sidebarFilterInput")?.value || "");
    const dueCount = ALL_CARDS.filter((c) => isCardDue(c.id)).length;
    const weakCount = ALL_CARDS.filter((c) => getCardStatus(c.id) === "learning" || (state.wrongCount[c.id] || 0) > 0).length;
    const starCount = ALL_CARDS.filter((c) => isStarred(c.id)).length;
    const visionCount = ALL_CARDS.filter((c) => String(c.setId).startsWith("vision-")).length;
    const mixCount = ALL_SETS.filter((s) => (state.mixSetIds || []).includes(s.id)).reduce((a, s) => a + (s.cards?.length || 0), 0);

    const smartItems = [
      { id: "smart-due", title: "⏰ Đến hạn ôn hôm nay", count: `${dueCount} từ`, highlight: dueCount > 0 },
      { id: "smart-weak", title: "🔥 Đang học & Hay nhầm", count: `${weakCount} từ` },
      { id: "smart-starred", title: "⭐ Đánh dấu sao", count: `${starCount} từ` },
      { id: "smart-vision", title: "🏭 Chuyên ngành Vision", count: `${visionCount} từ` },
      { id: "smart-mix", title: "🎯 Bộ trộn nhiều bài", count: `${mixCount} từ` },
      { id: "smart-all", title: "📚 Tất cả từ vựng", count: `${ALL_CARDS.length} từ` },
    ];

    smartList.innerHTML = smartItems
      .map(
        (item) => `
      <div class="set-nav-item ${state.currentSetId === item.id ? "active" : ""}" data-set-id="${item.id}">
        <div class="set-nav-row">
          <span class="set-nav-title">${escapeHtml(item.title)}</span>
          <span class="set-nav-count" style="${item.highlight ? "color:var(--gold);font-weight:800" : ""}">${item.count}</span>
        </div>
      </div>`
      )
      .join("");

    const filtered = ALL_SETS.filter((s) => {
      if (!filterVal) return true;
      return removeVnTones(`${s.title} ${s.summary || ""}`).includes(filterVal);
    });

    const renderNav = (s) => {
      const total = (s.cards || []).length;
      const mastered = (s.cards || []).filter((c) => getCardStatus(c.id) === "mastered").length;
      const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;
      const countLbl = total > 0 ? `${mastered}/${total}` : s.grammar ? "Ngữ pháp" : "0";
      return `
        <div class="set-nav-item ${state.currentSetId === s.id ? "active" : ""}" data-set-id="${escapeHtml(s.id)}">
          <div class="set-nav-row">
            <span class="set-nav-title">${escapeHtml(s.title)}</span>
            <span class="set-nav-count">${countLbl}</span>
          </div>
          ${total > 0 ? `<div class="mini-progress"><div class="mini-progress-fill" style="width:${pct}%"></div></div>` : ""}
        </div>`;
    };

    const mySets = filtered.filter((s) => s.category === "custom");
    const visionSets = filtered.filter((s) => s.category === "vision");
    const courseSets = filtered.filter((s) => s.category !== "custom" && s.category !== "vision");

    let html = "";
    if (mySets.length) {
      html += `<div class="sidebar-group-label">✨ Bộ thẻ của tôi (${mySets.length})</div>` + mySets.map(renderNav).join("");
    }
    if (visionSets.length) {
      html += `<div class="sidebar-group-label">🏭 Vision & Công xưởng (${visionSets.length})</div>` + visionSets.map(renderNav).join("");
    }
    if (courseSets.length) {
      html += `<div class="sidebar-group-label">📘 30 Bài giảng & Ngữ pháp</div>` + courseSets.map(renderNav).join("");
    }
    lessonList.innerHTML = html;

    document.querySelectorAll("#vocabSidebar [data-set-id]").forEach((el) => {
      el.addEventListener("click", () => selectSet(el.getAttribute("data-set-id")));
    });
  }

  function updateTopAndSidebarStats() {
    const masteredAll = ALL_CARDS.filter((c) => getCardStatus(c.id) === "mastered").length;
    document.getElementById("globalMasteredCount").textContent = String(masteredAll);
    document.getElementById("globalTotalCount").textContent = String(ALL_CARDS.length);
    document.getElementById("wsVocabTotalPill").textContent = String(ALL_CARDS.length);
    document.getElementById("streakCount").textContent = String(state.streak?.count || 0);

    const active = getActiveSet();
    document.getElementById("currentSetBadge").textContent = active.badge;
    document.getElementById("currentSetCountBadge").textContent =
      active.cards.length > 0
        ? `${active.cards.length} thuật ngữ${active.grammar ? " • Có ngữ pháp" : ""}`
        : active.grammar
        ? "Chuyên đề ngữ pháp"
        : "Chưa có thẻ";
    document.getElementById("currentSetTitle").textContent = active.title;
    document.getElementById("currentSetSummary").textContent = active.summary || "";

    const isCustom = active.category === "custom";
    document.getElementById("btnEditCustomSet")?.classList.toggle("hidden", !isCustom);
    document.getElementById("btnDeleteCustomSet")?.classList.toggle("hidden", !isCustom);

    let m = 0, l = 0, u = 0, due = 0;
    active.cards.forEach((c) => {
      const st = getCardStatus(c.id);
      if (st === "mastered") m++;
      else if (st === "learning") l++;
      else u++;
      if (isCardDue(c.id)) due++;
    });

    document.getElementById("setMasteredNum").textContent = String(m);
    document.getElementById("setLearningNum").textContent = String(l);
    document.getElementById("setDueNum").textContent = String(due);
    document.getElementById("setUnseenNum").textContent = String(u);

    const dueBadge = document.getElementById("currentSetDueBadge");
    if (dueBadge) {
      dueBadge.classList.toggle("hidden", due === 0);
      dueBadge.textContent = `⏰ ${due} cần ôn`;
    }

    const total = active.cards.length;
    document.getElementById("setMasteredBar").style.width = `${total ? (m / total) * 100 : 0}%`;
    document.getElementById("setLearningBar").style.width = `${total ? (l / total) * 100 : 0}%`;

    renderSidebar();
  }

  function stopTimers() {
    if (fcSession.autoTimer) { clearInterval(fcSession.autoTimer); fcSession.autoTimer = null; }
    if (learnSession.autoTimer) { clearTimeout(learnSession.autoTimer); learnSession.autoTimer = null; }
    if (matchSession.timerInterval) { clearInterval(matchSession.timerInterval); matchSession.timerInterval = null; }
  }

  function selectSet(setId) {
    stopTimers();
    state.currentSetId = setId;
    const active = getActiveSet();
    if (active.cards.length === 0 && active.grammar) {
      state.currentMode = "list";
    }
    saveState();
    listFilter = "all";
    initModeSession(state.currentMode);
    renderAll();
    document.getElementById("vocabSidebar")?.classList.remove("open");
  }

  function switchMode(mode) {
    stopTimers();
    state.currentMode = mode;
    saveState();
    initModeSession(mode);
    renderModeTabs();
    renderStage();
  }

  function renderModeTabs() {
    document.querySelectorAll("#modeTabs .mode-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === state.currentMode);
    });
  }

  function renderAll() {
    updateTopAndSidebarStats();
    renderModeTabs();
    renderStage();
  }

  // ==================== CHARACTER DIFF HELPER ====================
  function buildCharDiffHtml(userInput, targetStr) {
    const u = String(userInput || "").trim();
    const t = String(targetStr || "").trim();
    if (!u) return `<span class="diff-char-err">(Bỏ trống)</span>`;
    let html = "";
    const maxLen = Math.max(u.length, t.length);
    for (let i = 0; i < maxLen; i++) {
      const uc = u[i] || "";
      const tc = t[i] || "";
      if (!uc) break;
      if (uc.toLowerCase() === tc.toLowerCase()) {
        html += `<span class="diff-char-ok">${escapeHtml(uc)}</span>`;
      } else {
        html += `<span class="diff-char-err">${escapeHtml(uc)}</span>`;
      }
    }
    return html;
  }

  function checkWrittenMatch(input, card) {
    const trimmed = String(input || "").trim();
    if (!trimmed) return false;
    if (trimmed === card.hanzi) return true;
    const normU = normalizePinyin(trimmed);
    const normC = normalizePinyin(card.pinyinPlain || card.pinyin);
    if (normU && normC && normU === normC) return true;
    if (String(card.pinyin).includes("hoặc")) {
      const variants = card.pinyin.split("hoặc").map((x) => normalizePinyin(x)).filter(Boolean);
      if (variants.includes(normU)) return true;
    }
    return false;
  }

  // ==================== SESSION INITIALIZERS ====================
  function initModeSession(mode) {
    const cards = getActiveSet().cards.slice();
    if (mode === "flashcards") {
      fcSession = { deck: cards, index: 0, flipped: false, filter: "all", finished: false, roundKnown: 0, roundLearning: 0, autoTimer: null };
    } else if (mode === "learn") {
      initLearnSession(cards);
    } else if (mode === "context") {
      initContextSession(cards);
    } else if (mode === "dictation") {
      dictSession = { deck: shuffleArray(cards), index: 0, answered: false, wasCorrect: false, userInput: "", hintLevel: 0, correctCount: 0, finished: false };
    } else if (mode === "match") {
      initMatchSession(cards);
    } else if (mode === "test") {
      initTestSession(cards);
    }
  }

  function renderStage() {
    const stage = document.getElementById("studyStage");
    const below = document.getElementById("belowDeckSection");
    if (!stage || !below) return;
    const active = getActiveSet();
    const mode = state.currentMode;

    if (active.cards.length === 0 && mode !== "list") {
      stage.innerHTML = `
        <div class="summary-screen">
          <div style="font-size:44px">📭</div>
          <h2>${escapeHtml(active.title)} hiện chưa có thẻ từ vựng</h2>
          <p class="hint-text">${
            active.grammar
              ? "Học phần này là chuyên đề Ngữ pháp. Bấm bên dưới để đọc lý thuyết & ví dụ!"
              : "Hãy chọn một bài học khác ở cột trái, tạo bộ thẻ mới hoặc đánh dấu từ."
          }</p>
          <div style="display:flex; gap:8px;">
            ${active.grammar ? `<button class="btn btn-primary" id="btnJumpGrammar">📖 Xem Ngữ pháp</button>` : ""}
            <button class="btn btn-outline" id="btnJumpBai1">📘 Về Bài 01</button>
          </div>
        </div>`;
      below.innerHTML = "";
      document.getElementById("btnJumpGrammar")?.addEventListener("click", () => switchMode("list"));
      document.getElementById("btnJumpBai1")?.addEventListener("click", () => selectSet("bai-01"));
      return;
    }

    if (mode === "flashcards") {
      renderFlashcards(stage);
      renderListAndGrammar(below, active, false);
    } else if (mode === "learn") {
      below.innerHTML = "";
      renderLearnMode(stage);
    } else if (mode === "context") {
      below.innerHTML = "";
      renderContextMode(stage);
    } else if (mode === "dictation") {
      below.innerHTML = "";
      renderDictationMode(stage);
    } else if (mode === "match") {
      below.innerHTML = "";
      renderMatchMode(stage);
    } else if (mode === "test") {
      below.innerHTML = "";
      renderTestMode(stage);
    } else {
      stage.innerHTML = "";
      renderListAndGrammar(below, active, true);
    }
  }

  // ==================== 1. FLASHCARDS (3D + SRS + STROKE WRITER) ====================
  function applyFcFilter(filterKey) {
    const all = getActiveSet().cards.slice();
    let filtered = all;
    if (filterKey === "unmastered") filtered = all.filter((c) => getCardStatus(c.id) !== "mastered");
    else if (filterKey === "due") filtered = all.filter((c) => isCardDue(c.id));
    else if (filterKey === "starred") filtered = all.filter((c) => isStarred(c.id));
    fcSession.filter = filterKey;
    fcSession.deck = filtered;
    fcSession.index = 0;
    fcSession.flipped = false;
    fcSession.finished = false;
  }

  function renderFlashcards(stage) {
    const deck = fcSession.deck;
    if (!deck.length) {
      stage.innerHTML = `
        <div class="summary-screen">
          <h3>Không có thẻ nào khớp bộ lọc "${escapeHtml(fcSession.filter)}"</h3>
          <button class="btn btn-primary" id="btnResetFcFilter">Hiển thị toàn bộ thẻ trong bài</button>
        </div>`;
      document.getElementById("btnResetFcFilter")?.addEventListener("click", () => {
        applyFcFilter("all");
        renderFlashcards(stage);
      });
      return;
    }

    if (fcSession.finished) {
      const remain = deck.filter((c) => getCardStatus(c.id) !== "mastered");
      stage.innerHTML = `
        <div class="summary-screen">
          <div style="font-size:48px">🎉</div>
          <h2>Hoàn thành lượt lật thẻ!</h2>
          <div class="summary-big-score">${fcSession.roundKnown} thuộc / ${deck.length} thẻ</div>
          <div class="fc-controls">
            ${remain.length ? `<button class="btn btn-warning" id="fcContRemain">🔄 Ôn tiếp ${remain.length} thẻ chưa thuộc</button>` : ""}
            <button class="btn btn-primary" id="fcRestartAll">🔁 Lật lại từ đầu</button>
            <button class="btn btn-outline" id="fcToLearn">🧠 Sang Học thông minh</button>
          </div>
        </div>`;
      document.getElementById("fcContRemain")?.addEventListener("click", () => {
        fcSession.deck = remain;
        fcSession.index = 0;
        fcSession.flipped = false;
        fcSession.finished = false;
        fcSession.roundKnown = 0;
        renderFlashcards(stage);
      });
      document.getElementById("fcRestartAll")?.addEventListener("click", () => {
        applyFcFilter("all");
        fcSession.roundKnown = 0;
        renderFlashcards(stage);
      });
      document.getElementById("fcToLearn")?.addEventListener("click", () => switchMode("learn"));
      return;
    }

    const card = deck[fcSession.index];
    const hanziFront = state.settings.frontSide === "hanzi";
    const showPyFront = state.settings.showPinyinFront;
    const showHV = state.settings.showHanViet;
    const starred = isStarred(card.id);
    const st = getCardStatus(card.id);
    const srsRec = state.srs?.[card.id];
    const srsPreview = previewNextSrsLabels(card.id);

    const stBadge =
      st === "mastered"
        ? `<span class="v-badge v-badge-green">✓ Đã thuộc${srsRec?.interval ? ` (${srsRec.interval}d)` : ""}</span>`
        : st === "learning"
        ? `<span class="v-badge v-badge-gold">• Đang học</span>`
        : "";

    const frontHtml = hanziFront
      ? `<div class="fc-hanzi hanzi-font">${escapeHtml(card.hanzi)}</div>
         ${showPyFront ? `<div class="fc-pinyin">${escapeHtml(card.pinyin)}</div>` : ""}`
      : `<div class="fc-meaning">${escapeHtml(card.meaning)}</div>
         <div class="fc-meta-badges">
           <span class="v-badge v-badge-primary">${escapeHtml(card.pos || "Từ vựng")}</span>
           ${showHV && card.hanViet ? `<span class="v-badge v-badge-gold">HV: ${escapeHtml(card.hanViet)}</span>` : ""}
         </div>`;

    const backHtml = `
      <div class="fc-hanzi hanzi-font" style="font-size:44px">${escapeHtml(card.hanzi)}</div>
      <div class="fc-pinyin">${escapeHtml(card.pinyin)}</div>
      <div class="fc-meaning">${escapeHtml(card.meaning)}</div>
      <div class="fc-meta-badges">
        <span class="v-badge v-badge-primary">${escapeHtml(card.pos || "Từ vựng")}</span>
        ${showHV && card.hanViet ? `<span class="v-badge v-badge-gold">Hán Việt: ${escapeHtml(card.hanViet)}</span>` : ""}
        <span class="v-badge v-badge-muted">${escapeHtml(card.setTitle || "")}</span>
      </div>
      ${card.note ? `<div class="fc-note">💡 ${escapeHtml(card.note)}</div>` : ""}
      ${
        card.example
          ? `<div class="fc-example">
               <span class="hanzi-font">💬 ${escapeHtml(card.example)}</span>
               <button type="button" class="icon-btn fc-ex-speak" style="width:28px;height:28px;font-size:12px" data-ex="${escapeHtml(card.example)}" title="Nghe câu ví dụ">🔊</button>
             </div>`
          : ""
      }`;

    const actionButtons = `
      <div class="fc-face-actions">
        <button type="button" class="icon-btn fc-stroke-btn" title="Xem thứ tự nét viết & Tập tô (Phím W)">🖌️</button>
        <button type="button" class="icon-btn fc-slow-btn" title="Nghe AI đọc chậm (Phím B)">🐢</button>
        <button type="button" class="icon-btn fc-speak-btn" title="Nghe AI phát âm chuẩn (Phím V)">🔊</button>
        <button type="button" class="star-btn ${starred ? "starred" : ""} fc-star-btn" title="Đánh dấu sao (Phím S)">${starred ? "★" : "☆"}</button>
      </div>`;

    stage.innerHTML = `
      <div class="flashcard-wrapper">
        <div class="fc-toolbar">
          <div class="fc-toolbar-group">
            <select id="fcDeckFilter" style="width:auto;padding:4px 9px;font-size:0.8rem;">
              <option value="all" ${fcSession.filter === "all" ? "selected" : ""}>Tất cả thẻ</option>
              <option value="unmastered" ${fcSession.filter === "unmastered" ? "selected" : ""}>Chưa thuộc</option>
              <option value="due" ${fcSession.filter === "due" ? "selected" : ""}>⏰ Đến hạn SRS</option>
              <option value="starred" ${fcSession.filter === "starred" ? "selected" : ""}>★ Đánh dấu sao</option>
            </select>
            <button type="button" class="btn btn-xs btn-outline" id="fcFlipFrontBtn">
              🔄 Mặt trước: ${hanziFront ? "Chữ Hán" : "Nghĩa Việt"}
            </button>
            <button type="button" class="btn btn-xs btn-outline" id="fcTogglePyBtn">
              🈯 Pinyin trước: ${showPyFront ? "Bật" : "Ẩn"}
            </button>
          </div>
          <div class="fc-progress-pill">Thẻ <strong>${fcSession.index + 1}</strong> / ${deck.length}</div>
          <div class="fc-toolbar-group">
            <button type="button" class="icon-btn" id="fcPrevCardBtn" title="Thẻ trước" ${fcSession.index === 0 ? "disabled" : ""}>↩</button>
            <button type="button" class="icon-btn" id="fcShuffleBtn" title="Trộn ngẫu nhiên">🔀</button>
            <button type="button" class="icon-btn ${fcSession.autoTimer ? "active" : ""}" id="fcAutoPlayBtn" title="Tự động lật & đọc">${fcSession.autoTimer ? "⏸" : "▶️"}</button>
          </div>
        </div>

        <div class="fc-scene" id="fcScene">
          <div class="fc-card ${fcSession.flipped ? "is-flipped" : ""}" id="fcCard">
            <div class="fc-face fc-face-front">
              <div class="fc-face-top">
                <div class="fc-side-label"><span>${hanziFront ? "CHỮ HÁN" : "NGHĨA TIẾNG VIỆT"}</span>${stBadge}</div>
                ${actionButtons}
              </div>
              <div class="fc-face-center">${frontHtml}</div>
              <div class="fc-face-bottom">Nhấp vào thẻ hoặc nhấn <kbd>Space</kbd> để lật thẻ</div>
            </div>
            <div class="fc-face fc-face-back">
              <div class="fc-face-top">
                <div class="fc-side-label"><span>ĐÁP ÁN CHI TIẾT</span>${stBadge}</div>
                ${actionButtons}
              </div>
              <div class="fc-face-center">${backHtml}</div>
              <div class="fc-face-bottom">Chấm mức độ nhớ bên dưới hoặc dùng phím <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd></div>
            </div>
          </div>
        </div>

        <div class="fc-controls">
          ${
            state.settings.useSrs
              ? `<div class="srs-grid">
                   <button type="button" class="srs-btn again" data-srs="1"><strong>1. Quên / Học lại</strong><span>${srsPreview.again}</span></button>
                   <button type="button" class="srs-btn hard" data-srs="2"><strong>2. Hơi khó</strong><span>${srsPreview.hard}</span></button>
                   <button type="button" class="srs-btn good" data-srs="3"><strong>3. Đã nhớ tốt</strong><span>${srsPreview.good}</span></button>
                   <button type="button" class="srs-btn easy" data-srs="4"><strong>4. Quá dễ</strong><span>${srsPreview.easy}</span></button>
                 </div>`
              : `<button type="button" class="btn btn-warning" style="min-width:165px;padding:11px 20px" id="fcSimpleLearning">✕ Đang học (←)</button>
                 <button type="button" class="btn btn-success" style="min-width:165px;padding:11px 20px" id="fcSimpleKnown">✓ Đã thuộc (→)</button>`
          }
        </div>

        <div class="kbd-hints">
          <span><kbd>Space</kbd> Lật thẻ</span>
          <span><kbd>1–4</kbd> Chấm SRS</span>
          <span><kbd>V</kbd> Phát âm AI</span>
          <span><kbd>B</kbd> Đọc chậm</span>
          <span><kbd>W</kbd> Nét viết</span>
          <span><kbd>S</kbd> Gắn sao</span>
        </div>
      </div>`;

    document.getElementById("fcDeckFilter")?.addEventListener("change", (e) => {
      applyFcFilter(e.target.value);
      renderFlashcards(stage);
    });
    document.getElementById("fcFlipFrontBtn")?.addEventListener("click", () => {
      state.settings.frontSide = hanziFront ? "meaning" : "hanzi";
      fcSession.flipped = false;
      saveState();
      renderFlashcards(stage);
    });
    document.getElementById("fcTogglePyBtn")?.addEventListener("click", () => {
      state.settings.showPinyinFront = !state.settings.showPinyinFront;
      saveState();
      renderFlashcards(stage);
    });
    document.getElementById("fcPrevCardBtn")?.addEventListener("click", () => advanceFlashcard(-1, 0));
    document.getElementById("fcShuffleBtn")?.addEventListener("click", () => {
      fcSession.deck = shuffleArray(fcSession.deck);
      fcSession.index = 0;
      fcSession.flipped = false;
      showToast("🔀 Đã xáo trộn bộ thẻ");
      renderFlashcards(stage);
    });
    document.getElementById("fcAutoPlayBtn")?.addEventListener("click", () => {
      if (fcSession.autoTimer) {
        clearInterval(fcSession.autoTimer);
        fcSession.autoTimer = null;
      } else {
        fcSession.autoTimer = setInterval(() => {
          if (!fcSession.flipped) flipCard();
          else advanceFlashcard(1, 0);
        }, 2800);
      }
      renderFlashcards(stage);
    });

    document.getElementById("fcScene")?.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      flipCard();
    });

    stage.querySelectorAll(".fc-speak-btn").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); speakChinese(card.hanzi, false); }));
    stage.querySelectorAll(".fc-slow-btn").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); speakChinese(card.hanzi, true); }));
    stage.querySelectorAll(".fc-stroke-btn").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); openStrokeModal(card.hanzi); }));
    stage.querySelectorAll(".fc-ex-speak").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); speakChinese(b.dataset.ex, false); }));
    stage.querySelectorAll(".fc-star-btn").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleStar(card.id);
      renderFlashcards(stage);
      renderListAndGrammar(document.getElementById("belowDeckSection"), getActiveSet(), false);
    }));

    stage.querySelectorAll("[data-srs]").forEach((b) => {
      b.addEventListener("click", () => advanceFlashcard(1, Number(b.dataset.srs)));
    });
    document.getElementById("fcSimpleLearning")?.addEventListener("click", () => advanceFlashcard(1, 1));
    document.getElementById("fcSimpleKnown")?.addEventListener("click", () => advanceFlashcard(1, 3));
  }

  function flipCard() {
    fcSession.flipped = !fcSession.flipped;
    document.getElementById("fcCard")?.classList.toggle("is-flipped", fcSession.flipped);
    const cur = fcSession.deck[fcSession.index];
    if (state.settings.autoSpeak && cur && fcSession.flipped) {
      speakChinese(cur.hanzi, false);
    }
  }

  function advanceFlashcard(delta, srsRating) {
    const deck = fcSession.deck;
    if (!deck.length) return;
    const cur = deck[fcSession.index];
    if (srsRating > 0 && cur) {
      gradeCardSrs(cur.id, srsRating);
      if (srsRating >= 3) fcSession.roundKnown++;
      else fcSession.roundLearning++;
      renderListAndGrammar(document.getElementById("belowDeckSection"), getActiveSet(), false);
    }
    const next = fcSession.index + delta;
    if (next < 0) return;
    if (next >= deck.length) {
      stopTimers();
      fcSession.finished = true;
      renderFlashcards(document.getElementById("studyStage"));
      return;
    }
    fcSession.index = next;
    fcSession.flipped = false;
    renderFlashcards(document.getElementById("studyStage"));
    if (state.settings.autoSpeak && state.settings.frontSide === "hanzi") {
      speakChinese(deck[next].hanzi, false);
    }
  }

  // ==================== 2. ADAPTIVE LEARN (AUTO-ADVANCE + CHAR DIFF) ====================
  function initLearnSession(cards) {
    const dueOrUnmastered = shuffleArray(cards.filter((c) => isCardDue(c.id) || getCardStatus(c.id) !== "mastered"));
    const pool = (dueOrUnmastered.length ? dueOrUnmastered : shuffleArray(cards)).slice(0, 10);
    learnSession = {
      pool,
      progress: {},
      queue: pool.map((c) => c.id),
      currentQ: null,
      answered: false,
      totalTarget: pool.length,
      autoTimer: null,
    };
    pool.forEach((c) => (learnSession.progress[c.id] = 0));
    buildNextLearnQ();
  }

  function buildNextLearnQ() {
    if (!learnSession.queue.length) {
      learnSession.currentQ = null;
      return;
    }
    const cid = learnSession.queue[0];
    const card = CARD_MAP.get(cid);
    const step = learnSession.progress[cid] || 0;
    const activeCards = getActiveSet().cards;
    const pool = activeCards.length >= 4 ? activeCards : ALL_CARDS;

    if (step === 0) {
      const askHanzi = Math.random() < 0.6;
      const others = shuffleArray(pool.filter((c) => c.id !== card.id && c.meaning !== card.meaning)).slice(0, 3);
      learnSession.currentQ = { type: "mc", askHanzi, card, options: shuffleArray([card, ...others]), choiceId: null, isCorrect: false };
    } else {
      learnSession.currentQ = { type: "written", card, userInput: "", isCorrect: false };
    }
    learnSession.answered = false;
  }

  function renderLearnMode(stage) {
    if (!learnSession.currentQ) {
      const active = getActiveSet();
      const rem = active.cards.filter((c) => getCardStatus(c.id) !== "mastered").length;
      stage.innerHTML = `
        <div class="summary-screen">
          <div style="font-size:48px">🏆</div>
          <h2>Hoàn thành vòng Học thông minh!</h2>
          <p class="hint-text">Đã củng cố ${learnSession.totalTarget} từ (cập nhật vào lịch ôn SRS). ${rem > 0 ? `Còn ${rem} từ chưa thành thạo.` : "Đã thuộc 100% học phần!"}</p>
          <div class="fc-controls">
            <button class="btn btn-primary" id="btnNextLearnRound">🚀 Vòng tiếp theo</button>
            <button class="btn btn-outline" id="btnLearnToContext">🧩 Luyện Ngữ cảnh &amp; Thanh điệu</button>
          </div>
        </div>`;
      document.getElementById("btnNextLearnRound")?.addEventListener("click", () => { initLearnSession(active.cards); renderLearnMode(stage); });
      document.getElementById("btnLearnToContext")?.addEventListener("click", () => switchMode("context"));
      return;
    }

    const q = learnSession.currentQ;
    const card = q.card;
    const done = Object.values(learnSession.progress).reduce((a, b) => a + b, 0);
    const pct = Math.round((done / Math.max(1, learnSession.totalTarget * 2)) * 100);

    if (q.type === "mc") {
      stage.innerHTML = `
        <div class="quiz-card">
          <div class="quiz-top">
            <span class="v-badge v-badge-primary">Bước 1/2 • Trắc nghiệm nhận diện</span>
            <div style="flex:1;max-width:260px"><div class="mini-progress" style="height:7px"><div class="mini-progress-fill" style="width:${pct}%"></div></div></div>
            <span class="hint-text">${pct}% vòng học</span>
          </div>
          <div class="quiz-prompt-box">
            ${
              q.askHanzi
                ? `<div style="display:flex;align-items:center;gap:10px">
                     <span class="quiz-prompt-hanzi hanzi-font">${escapeHtml(card.hanzi)}</span>
                     <button type="button" class="icon-btn" id="learnSpeakBtn">🔊</button>
                     <button type="button" class="icon-btn" id="learnStrokeBtn" title="Xem nét viết">🖌️</button>
                   </div>
                   ${state.settings.showPinyinFront || learnSession.answered ? `<div class="fc-pinyin" style="font-size:1.1rem">${escapeHtml(card.pinyin)}</div>` : ""}`
                : `<div class="quiz-prompt-text">${escapeHtml(card.meaning)}</div>
                   <div style="display:flex;gap:7px">
                     <span class="v-badge v-badge-primary">${escapeHtml(card.pos || "Từ vựng")}</span>
                     ${state.settings.showHanViet && card.hanViet ? `<span class="v-badge v-badge-gold">HV: ${escapeHtml(card.hanViet)}</span>` : ""}
                   </div>`
            }
          </div>
          <div>
            <div class="hint-text" style="margin-bottom:8px;font-weight:600">Chọn đáp án đúng (Phím 1 – 4):</div>
            <div class="mc-grid">
              ${q.options
                .map((opt, idx) => {
                  let cls = "";
                  if (learnSession.answered) {
                    if (opt.id === card.id) cls = "correct";
                    else if (opt.id === q.choiceId) cls = "wrong";
                  }
                  const label = q.askHanzi
                    ? escapeHtml(opt.meaning)
                    : `<span class="hanzi-font" style="font-size:1.3rem;font-weight:700">${escapeHtml(opt.hanzi)}</span> <span class="hint-text">${learnSession.answered ? escapeHtml(opt.pinyin) : ""}</span>`;
                  return `<button type="button" class="mc-option ${cls}" data-opt="${escapeHtml(opt.id)}" ${learnSession.answered ? "disabled" : ""}><span class="mc-key">${idx + 1}</span><span>${label}</span></button>`;
                })
                .join("")}
            </div>
          </div>
          ${
            learnSession.answered
              ? `<div class="feedback-banner ${q.isCorrect ? "correct" : "wrong"}">
                   <div>
                     <strong>${q.isCorrect ? "✅ Chính xác!" : "❌ Chưa đúng — từ này sẽ lặp lại!"}</strong>
                     <div><strong class="hanzi-font">${escapeHtml(card.hanzi)}</strong> <span style="color:var(--gold)">${escapeHtml(card.pinyin)}</span> — ${escapeHtml(card.meaning)}</div>
                   </div>
                   <button type="button" class="btn btn-primary btn-sm" id="learnNextBtn">Tiếp tục (Enter) →</button>
                 </div>`
              : ""
          }
        </div>`;

      document.getElementById("learnSpeakBtn")?.addEventListener("click", () => speakChinese(card.hanzi, false));
      document.getElementById("learnStrokeBtn")?.addEventListener("click", () => openStrokeModal(card.hanzi));
      stage.querySelectorAll(".mc-option").forEach((b) => b.addEventListener("click", () => submitLearnMC(b.dataset.opt)));
      document.getElementById("learnNextBtn")?.addEventListener("click", advanceLearn);
      if (state.settings.autoSpeak && q.askHanzi && !learnSession.answered) speakChinese(card.hanzi, false);
    } else {
      stage.innerHTML = `
        <div class="quiz-card">
          <div class="quiz-top">
            <span class="v-badge v-badge-gold">Bước 2/2 • Gõ Chữ Hán hoặc Pinyin</span>
            <div style="flex:1;max-width:260px"><div class="mini-progress" style="height:7px"><div class="mini-progress-fill" style="width:${pct}%"></div></div></div>
            <span class="hint-text">${pct}% vòng học</span>
          </div>
          <div class="quiz-prompt-box">
            <div class="quiz-prompt-text">${escapeHtml(card.meaning)}</div>
            <div style="display:flex;gap:7px;flex-wrap:wrap">
              <span class="v-badge v-badge-primary">${escapeHtml(card.pos || "Từ vựng")}</span>
              ${state.settings.showHanViet && card.hanViet ? `<span class="v-badge v-badge-gold">Hán Việt: ${escapeHtml(card.hanViet)}</span>` : ""}
              <span class="v-badge v-badge-muted">${card.hanzi.length} chữ Hán</span>
            </div>
            ${card.note ? `<div class="hint-text">💡 ${escapeHtml(card.note)}</div>` : ""}
          </div>
          ${
            !learnSession.answered
              ? `<form id="learnWrForm" class="written-form">
                   <input type="text" id="learnWrInput" class="written-input hanzi-font" placeholder="Gõ Chữ Hán hoặc Pinyin (có dấu / không dấu)..." autocomplete="off" />
                   <button type="submit" class="btn btn-primary">Kiểm tra</button>
                   <button type="button" class="btn btn-outline" id="learnSkipBtn">Xem đáp án</button>
                 </form>`
              : `<div class="feedback-banner ${q.isCorrect ? "correct" : "wrong"}">
                   <div>
                     <strong>${q.isCorrect ? "🎉 Tuyệt vời! Đã ghi nhận vào lịch SRS!" : "❌ Đối chiếu từng ký tự:"}</strong>
                     <div style="margin-top:4px">
                       Bạn gõ: ${buildCharDiffHtml(q.userInput, q.userInput.match(/[\u4e00-\u9fff]/) ? card.hanzi : card.pinyinPlain)} •
                       Đáp án: <strong class="hanzi-font" style="font-size:1.25rem">${escapeHtml(card.hanzi)}</strong> <span style="color:var(--gold)">${escapeHtml(card.pinyin)}</span>
                     </div>
                   </div>
                   <div style="display:flex;gap:6px">
                     <button type="button" class="icon-btn" id="learnWrStroke">🖌️</button>
                     <button type="button" class="icon-btn" id="learnWrSpeak">🔊</button>
                     <button type="button" class="btn btn-primary btn-sm" id="learnNextBtn">Tiếp tục (Enter) →</button>
                   </div>
                 </div>`
          }
        </div>`;

      const inp = document.getElementById("learnWrInput");
      if (inp) inp.focus();
      document.getElementById("learnWrForm")?.addEventListener("submit", (e) => { e.preventDefault(); submitLearnWritten(inp?.value || ""); });
      document.getElementById("learnSkipBtn")?.addEventListener("click", () => submitLearnWritten(""));
      document.getElementById("learnWrSpeak")?.addEventListener("click", () => speakChinese(card.hanzi, false));
      document.getElementById("learnWrStroke")?.addEventListener("click", () => openStrokeModal(card.hanzi));
      document.getElementById("learnNextBtn")?.addEventListener("click", advanceLearn);
    }
  }

  function submitLearnMC(choiceId) {
    if (learnSession.answered || !learnSession.currentQ) return;
    const q = learnSession.currentQ;
    q.choiceId = choiceId;
    q.isCorrect = choiceId === q.card.id;
    learnSession.answered = true;
    speakChinese(q.card.hanzi, false);

    if (q.isCorrect) {
      learnSession.progress[q.card.id] = 1;
      if (getCardStatus(q.card.id) === "unseen") setCardStatusSimple(q.card.id, "learning");
      renderLearnMode(document.getElementById("studyStage"));
      if (state.settings.autoAdvanceMc) {
        learnSession.autoTimer = setTimeout(advanceLearn, 700);
      }
    } else {
      gradeCardSrs(q.card.id, 1);
      renderLearnMode(document.getElementById("studyStage"));
    }
  }

  function submitLearnWritten(val) {
    if (learnSession.answered || !learnSession.currentQ) return;
    const q = learnSession.currentQ;
    q.userInput = val;
    q.isCorrect = checkWrittenMatch(val, q.card);
    learnSession.answered = true;
    speakChinese(q.card.hanzi, false);

    if (q.isCorrect) {
      learnSession.progress[q.card.id] = 2;
      gradeCardSrs(q.card.id, 3);
    } else {
      gradeCardSrs(q.card.id, 1);
    }
    renderLearnMode(document.getElementById("studyStage"));
  }

  function advanceLearn() {
    clearTimeout(learnSession.autoTimer);
    if (!learnSession.answered || !learnSession.currentQ) return;
    const q = learnSession.currentQ;
    learnSession.queue.shift();
    if ((learnSession.progress[q.card.id] || 0) < 2) {
      learnSession.queue.splice(Math.min(learnSession.queue.length, q.isCorrect ? 3 : 2), 0, q.card.id);
    }
    buildNextLearnQ();
    renderLearnMode(document.getElementById("studyStage"));
  }

  // ==================== 3. NEW MODE: CONTEXT CLOZE & TONE PRECISION ====================
  const TONE_SWAPS = {
    "ā": ["á", "ǎ", "à"], "á": ["ā", "ǎ", "à"], "ǎ": ["ā", "á", "à"], "à": ["ā", "á", "ǎ"],
    "ē": ["é", "ě", "è"], "é": ["ē", "ě", "è"], "ě": ["ē", "é", "è"], "è": ["ē", "é", "ě"],
    "ī": ["í", "ǐ", "ì"], "í": ["ī", "ǐ", "ì"], "ǐ": ["ī", "í", "ì"], "ì": ["ī", "í", "ǐ"],
    "ō": ["ó", "ǒ", "ò"], "ó": ["ō", "ǒ", "ò"], "ǒ": ["ō", "ó", "ò"], "ò": ["ō", "ó", "ǒ"],
    "ū": ["ú", "ǔ", "ù"], "ú": ["ū", "ǔ", "ù"], "ǔ": ["ū", "ú", "ù"], "ù": ["ū", "ú", "ǔ"],
  };

  function generateFakeTonePinyin(realPy) {
    const clean = String(realPy || "").replace(/\//g, "").trim();
    const variants = new Set();
    const chars = Array.from(clean);
    for (let attempt = 0; attempt < 20 && variants.size < 3; attempt++) {
      const copy = chars.slice();
      let changed = false;
      for (let i = 0; i < copy.length; i++) {
        if (TONE_SWAPS[copy[i]] && (Math.random() < 0.65 || !changed)) {
          const alts = TONE_SWAPS[copy[i]];
          copy[i] = alts[(attempt + i) % alts.length];
          changed = true;
        }
      }
      const cand = copy.join("");
      if (cand !== clean) variants.add(cand);
    }
    return Array.from(variants);
  }

  function initContextSession(cards) {
    const deck = shuffleArray(cards).slice(0, Math.min(15, cards.length));
    contextSession = { deck, index: 0, currentQ: null, answered: false, correctCount: 0, finished: false };
    buildContextQ();
  }

  function buildContextQ() {
    if (contextSession.index >= contextSession.deck.length) {
      contextSession.finished = true;
      return;
    }
    const card = contextSession.deck[contextSession.index];
    const pool = getActiveSet().cards.length >= 4 ? getActiveSet().cards : ALL_CARDS;

    if (card.example && card.example.includes(card.hanzi)) {
      const blanked = card.example.replace(card.hanzi, "____");
      const others = shuffleArray(pool.filter((c) => c.id !== card.id)).slice(0, 3);
      contextSession.currentQ = {
        kind: "cloze",
        card,
        blanked,
        options: shuffleArray([card.hanzi, ...others.map((o) => o.hanzi)]),
        correctVal: card.hanzi,
        picked: null,
      };
    } else {
      const cleanPy = String(card.pinyin || "").replace(/\//g, "").trim();
      let distractors = generateFakeTonePinyin(cleanPy);
      if (distractors.length < 3) {
        const extra = shuffleArray(pool.filter((c) => c.id !== card.id)).map((c) => String(c.pinyin).replace(/\//g, "").trim());
        for (const e of extra) {
          if (e && e !== cleanPy && !distractors.includes(e)) distractors.push(e);
          if (distractors.length >= 3) break;
        }
      }
      contextSession.currentQ = {
        kind: "tone",
        card,
        options: shuffleArray([cleanPy, ...distractors.slice(0, 3)]),
        correctVal: cleanPy,
        picked: null,
      };
    }
    contextSession.answered = false;
  }

  function renderContextMode(stage) {
    if (contextSession.finished || !contextSession.currentQ) {
      stage.innerHTML = `
        <div class="summary-screen">
          <div style="font-size:48px">🧩</div>
          <h2>Hoàn thành Luyện Ngữ Cảnh &amp; Thanh Điệu!</h2>
          <div class="summary-big-score">${contextSession.correctCount} / ${contextSession.deck.length}</div>
          <button class="btn btn-primary" id="btnRestartCtx">🔁 Luyện vòng mới</button>
        </div>`;
      document.getElementById("btnRestartCtx")?.addEventListener("click", () => {
        initContextSession(getActiveSet().cards);
        renderContextMode(stage);
      });
      return;
    }

    const q = contextSession.currentQ;
    const card = q.card;

    stage.innerHTML = `
      <div class="quiz-card">
        <div class="quiz-top">
          <span class="v-badge v-badge-primary">
            ${q.kind === "cloze" ? "🧩 Điền từ vào câu thực tế" : "🎵 Chuẩn hóa Thanh điệu Pinyin"} • Câu ${contextSession.index + 1}/${contextSession.deck.length}
          </span>
          <span class="hint-text">Đúng: ${contextSession.correctCount}</span>
        </div>

        <div class="quiz-prompt-box" style="text-align:center; align-items:center;">
          ${
            q.kind === "cloze"
              ? `<div class="hanzi-font" style="font-size:1.75rem; font-weight:700">
                   ${escapeHtml(q.blanked).replace("____", `<span class="cloze-blank">${contextSession.answered ? escapeHtml(card.hanzi) : " ? "}</span>`)}
                 </div>
                 <div class="hint-text">Gợi ý nghĩa từ cần điền: <strong>${escapeHtml(card.meaning)}</strong></div>`
              : `<div class="quiz-prompt-hanzi hanzi-font">${escapeHtml(card.hanzi)}</div>
                 <div class="hint-text">${escapeHtml(card.meaning)} ${card.hanViet ? `• [HV: ${escapeHtml(card.hanViet)}]` : ""}</div>`
          }
        </div>

        <div>
          <div class="hint-text" style="margin-bottom:8px;font-weight:600">
            ${q.kind === "cloze" ? "Chọn từ khớp ngữ cảnh câu trên:" : "Chọn chính xác thanh điệu Pinyin của chữ Hán trên:"}
          </div>
          <div class="mc-grid">
            ${q.options
              .map((val, idx) => {
                let cls = "";
                if (contextSession.answered) {
                  if (val === q.correctVal) cls = "correct";
                  else if (val === q.picked) cls = "wrong";
                }
                return `<button type="button" class="mc-option ${cls}" data-cval="${escapeHtml(val)}" ${contextSession.answered ? "disabled" : ""}>
                  <span class="mc-key">${idx + 1}</span>
                  <span class="${q.kind === "cloze" ? "hanzi-font" : ""}" style="font-size:1.15rem;font-weight:700">${escapeHtml(val)}</span>
                </button>`;
              })
              .join("")}
          </div>
        </div>

        ${
          contextSession.answered
            ? `<div class="feedback-banner ${q.picked === q.correctVal ? "correct" : "wrong"}">
                 <div>
                   <strong>${q.picked === q.correctVal ? "✅ Chuẩn xác!" : "❌ Chú ý thanh điệu / mặt chữ:"}</strong>
                   <div><strong class="hanzi-font">${escapeHtml(card.hanzi)}</strong> <span style="color:var(--gold)">${escapeHtml(card.pinyin)}</span> — ${escapeHtml(card.meaning)}</div>
                 </div>
                 <div style="display:flex;gap:6px">
                   <button type="button" class="icon-btn" id="ctxSpeakBtn">🔊</button>
                   <button type="button" class="btn btn-primary btn-sm" id="ctxNextBtn">Câu tiếp →</button>
                 </div>
               </div>`
            : ""
        }
      </div>`;

    stage.querySelectorAll("[data-cval]").forEach((btn) => {
      btn.addEventListener("click", () => {
        q.picked = btn.dataset.cval;
        contextSession.answered = true;
        const ok = q.picked === q.correctVal;
        if (ok) {
          contextSession.correctCount++;
          gradeCardSrs(card.id, 3);
        } else {
          gradeCardSrs(card.id, 1);
        }
        speakChinese(q.kind === "cloze" && card.example ? card.example : card.hanzi, false);
        renderContextMode(stage);
      });
    });

    document.getElementById("ctxSpeakBtn")?.addEventListener("click", () => speakChinese(q.kind === "cloze" && card.example ? card.example : card.hanzi, false));
    document.getElementById("ctxNextBtn")?.addEventListener("click", () => {
      contextSession.index++;
      buildContextQ();
      renderContextMode(stage);
    });
  }

  // ==================== 4. NEURAL AI DICTATION ====================
  function renderDictationMode(stage) {
    if (dictSession.finished || !dictSession.deck.length) {
      stage.innerHTML = `
        <div class="summary-screen">
          <div style="font-size:48px">🎧</div>
          <h2>Hoàn thành Nghe viết AI!</h2>
          <div class="summary-big-score">${dictSession.correctCount} / ${dictSession.deck.length}</div>
          <button class="btn btn-primary" id="dictRestartBtn">🔁 Luyện nghe lại</button>
        </div>`;
      document.getElementById("dictRestartBtn")?.addEventListener("click", () => {
        initModeSession("dictation");
        renderDictationMode(stage);
      });
      return;
    }

    const card = dictSession.deck[dictSession.index];
    stage.innerHTML = `
      <div class="quiz-card">
        <div class="quiz-top">
          <span class="v-badge v-badge-primary">🎧 Nghe viết Giọng AI Neural • Câu ${dictSession.index + 1}/${dictSession.deck.length}</span>
          <span class="hint-text">Đúng: ${dictSession.correctCount}</span>
        </div>

        <div class="quiz-prompt-box" style="align-items:center;text-align:center">
          <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
            <button type="button" class="btn btn-primary" id="dictPlayNorm" style="padding:11px 20px">🔊 Nghe giọng AI chuẩn</button>
            <button type="button" class="btn btn-outline" id="dictPlaySlow" style="padding:11px 16px">🐢 Nghe chậm (-35%)</button>
            <button type="button" class="btn btn-outline" id="dictHintBtn" style="padding:11px 16px">💡 Gợi ý (${dictSession.hintLevel}/2)</button>
          </div>
          ${
            dictSession.hintLevel >= 1 || dictSession.answered
              ? `<div style="margin-top:8px">
                   <span class="v-badge v-badge-primary">${escapeHtml(card.pos || "Từ vựng")} (${card.hanzi.length} chữ)</span>
                   ${card.hanViet ? `<span class="v-badge v-badge-gold">HV: ${escapeHtml(card.hanViet)}</span>` : ""}
                   ${dictSession.hintLevel >= 2 || dictSession.answered ? `<div style="font-size:1.15rem;font-weight:700;margin-top:5px">${escapeHtml(card.meaning)}</div>` : ""}
                 </div>`
              : `<div class="hint-text">Nghe giọng AI bản xứ và gõ lại Chữ Hán hoặc Pinyin (có/không dấu)</div>`
          }
        </div>

        ${
          !dictSession.answered
            ? `<form id="dictForm" class="written-form">
                 <input type="text" id="dictInput" class="written-input hanzi-font" placeholder="Gõ Chữ Hán hoặc Pinyin nghe được..." autocomplete="off" />
                 <button type="submit" class="btn btn-primary">Kiểm tra</button>
                 <button type="button" class="btn btn-outline" id="dictGiveUp">Xem đáp án</button>
               </form>`
            : `<div class="feedback-banner ${dictSession.wasCorrect ? "correct" : "wrong"}">
                 <div>
                   <strong>${dictSession.wasCorrect ? "✅ Nghe chuẩn xác!" : "❌ Đối chiếu đáp án:"}</strong>
                   <div style="margin-top:4px">
                     Bạn gõ: ${buildCharDiffHtml(dictSession.userInput, dictSession.userInput.match(/[\u4e00-\u9fff]/) ? card.hanzi : card.pinyinPlain)} •
                     Đáp án: <strong class="hanzi-font" style="font-size:1.3rem">${escapeHtml(card.hanzi)}</strong> <span style="color:var(--gold)">${escapeHtml(card.pinyin)}</span> — ${escapeHtml(card.meaning)}
                   </div>
                 </div>
                 <div style="display:flex;gap:6px">
                   <button type="button" class="icon-btn" id="dictStrokeBtn">🖌️</button>
                   <button type="button" class="btn btn-primary btn-sm" id="dictNextBtn">Câu tiếp (Enter) →</button>
                 </div>
               </div>`
        }
      </div>`;

    document.getElementById("dictPlayNorm")?.addEventListener("click", () => speakChinese(card.hanzi, false));
    document.getElementById("dictPlaySlow")?.addEventListener("click", () => speakChinese(card.hanzi, true));
    document.getElementById("dictHintBtn")?.addEventListener("click", () => {
      dictSession.hintLevel = Math.min(2, dictSession.hintLevel + 1);
      renderDictationMode(stage);
    });

    const inp = document.getElementById("dictInput");
    if (inp && !dictSession.answered) {
      inp.focus();
      if (dictSession.hintLevel === 0) speakChinese(card.hanzi, false);
    }

    document.getElementById("dictForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      dictSession.userInput = inp?.value || "";
      dictSession.wasCorrect = checkWrittenMatch(dictSession.userInput, card);
      dictSession.answered = true;
      if (dictSession.wasCorrect) {
        dictSession.correctCount++;
        gradeCardSrs(card.id, 3);
      } else {
        gradeCardSrs(card.id, 1);
      }
      speakChinese(card.hanzi, false);
      renderDictationMode(stage);
    });

    document.getElementById("dictGiveUp")?.addEventListener("click", () => {
      dictSession.userInput = "";
      dictSession.wasCorrect = false;
      dictSession.answered = true;
      gradeCardSrs(card.id, 1);
      speakChinese(card.hanzi, false);
      renderDictationMode(stage);
    });

    document.getElementById("dictStrokeBtn")?.addEventListener("click", () => openStrokeModal(card.hanzi));
    document.getElementById("dictNextBtn")?.addEventListener("click", () => {
      if (dictSession.index + 1 >= dictSession.deck.length) dictSession.finished = true;
      else {
        dictSession.index++;
        dictSession.answered = false;
        dictSession.hintLevel = 0;
      }
      renderDictationMode(stage);
    });
  }

  // ==================== 5. MATCH GAME ====================
  function initMatchSession(cards) {
    stopTimers();
    const targetPairs = Math.min(state.settings.matchPairsCount || 6, cards.length);
    const picked = shuffleArray(cards).slice(0, targetPairs);
    const tiles = [];
    picked.forEach((c) => {
      tiles.push({ tileId: `h-${c.id}`, cardId: c.id, kind: "hanzi", hanzi: c.hanzi, matched: false });
      tiles.push({ tileId: `m-${c.id}`, cardId: c.id, kind: "meaning", meaning: c.meaning, pinyin: c.pinyin, matched: false });
    });

    matchSession = {
      tiles: shuffleArray(tiles),
      selectedTileId: null,
      matchedPairs: 0,
      totalPairs: picked.length,
      startTime: performance.now(),
      penaltyMs: 0,
      timerInterval: null,
      finished: false,
      finalTime: 0,
    };

    matchSession.timerInterval = setInterval(() => {
      const el = document.getElementById("matchTimerVal");
      if (!el || matchSession.finished) return;
      el.textContent = `${((performance.now() - matchSession.startTime + matchSession.penaltyMs) / 1000).toFixed(1)}s`;
    }, 80);
  }

  function renderMatchMode(stage) {
    const active = getActiveSet();
    if (matchSession.totalPairs < 2) {
      stage.innerHTML = `<div class="summary-screen"><h3>Cần ít nhất 2 thẻ từ để chơi Ghép thẻ!</h3></div>`;
      return;
    }
    if (matchSession.finished) {
      const best = state.matchBest[active.id] || matchSession.finalTime;
      stage.innerHTML = `
        <div class="summary-screen">
          <div style="font-size:48px">⚡</div>
          <h2>Hoàn thành trong ${matchSession.finalTime.toFixed(1)} giây!</h2>
          <p class="hint-text">🏆 Kỷ lục bộ này: <strong>${best.toFixed(1)}s</strong></p>
          <button class="btn btn-primary" id="matchAgainBtn">⚡ Chơi ván mới</button>
        </div>`;
      document.getElementById("matchAgainBtn")?.addEventListener("click", () => {
        initMatchSession(active.cards);
        renderMatchMode(stage);
      });
      return;
    }

    const best = state.matchBest[active.id];
    stage.innerHTML = `
      <div>
        <div class="match-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <strong>⚡ Ghép nhanh Chữ Hán &amp; Nghĩa</strong>
            <select id="matchSizeSelect" style="width:auto;padding:4px 8px;font-size:0.8rem">
              <option value="6" ${state.settings.matchPairsCount === 6 ? "selected" : ""}>6 cặp (12 ô)</option>
              <option value="8" ${state.settings.matchPairsCount === 8 ? "selected" : ""}>8 cặp (16 ô)</option>
              <option value="10" ${state.settings.matchPairsCount === 10 ? "selected" : ""}>10 cặp (20 ô)</option>
            </select>
          </div>
          <div style="display:flex;align-items:center;gap:14px">
            ${best ? `<span class="v-badge v-badge-gold">🏆 Kỷ lục: ${best.toFixed(1)}s</span>` : ""}
            <span class="match-timer" id="matchTimerVal">0.0s</span>
            <button type="button" class="btn btn-xs btn-outline" id="matchResetBtn">🔄 Ván mới</button>
          </div>
        </div>
        <div class="match-grid">
          ${matchSession.tiles
            .map(
              (t) => `
            <div class="match-tile ${t.matched ? "matched" : ""} ${matchSession.selectedTileId === t.tileId ? "selected" : ""}" data-tid="${escapeHtml(t.tileId)}">
              ${
                t.kind === "hanzi"
                  ? `<div class="match-tile-hanzi hanzi-font">${escapeHtml(t.hanzi)}</div>`
                  : `<div class="match-tile-meaning">${escapeHtml(t.meaning)}</div><div style="color:var(--gold);font-size:0.76rem;margin-top:3px">${escapeHtml(t.pinyin)}</div>`
              }
            </div>`
            )
            .join("")}
        </div>
      </div>`;

    document.getElementById("matchSizeSelect")?.addEventListener("change", (e) => {
      state.settings.matchPairsCount = Number(e.target.value);
      saveState();
      initMatchSession(active.cards);
      renderMatchMode(stage);
    });
    document.getElementById("matchResetBtn")?.addEventListener("click", () => {
      initMatchSession(active.cards);
      renderMatchMode(stage);
    });

    stage.querySelectorAll(".match-tile").forEach((el) => {
      el.addEventListener("click", () => {
        const tid = el.dataset.tid;
        const tile = matchSession.tiles.find((x) => x.tileId === tid);
        if (!tile || tile.matched) return;

        if (!matchSession.selectedTileId) {
          matchSession.selectedTileId = tid;
          el.classList.add("selected");
          if (tile.kind === "hanzi" && state.settings.autoSpeak) speakChinese(tile.hanzi, false);
          return;
        }
        if (matchSession.selectedTileId === tid) {
          matchSession.selectedTileId = null;
          el.classList.remove("selected");
          return;
        }

        const first = matchSession.tiles.find((x) => x.tileId === matchSession.selectedTileId);
        matchSession.selectedTileId = null;

        if (first && first.cardId === tile.cardId && first.kind !== tile.kind) {
          first.matched = true;
          tile.matched = true;
          matchSession.matchedPairs++;
          const c = CARD_MAP.get(tile.cardId);
          if (c && state.settings.autoSpeak) speakChinese(c.hanzi, false);
          recordStudyActivity();

          if (matchSession.matchedPairs >= matchSession.totalPairs) {
            stopTimers();
            const sec = (performance.now() - matchSession.startTime + matchSession.penaltyMs) / 1000;
            matchSession.finalTime = sec;
            matchSession.finished = true;
            if (!state.matchBest[active.id] || sec < state.matchBest[active.id]) {
              state.matchBest[active.id] = sec;
              saveState();
              showToast(`🏆 Kỷ lục mới: ${sec.toFixed(1)}s!`);
            }
          }
          renderMatchMode(stage);
        } else {
          matchSession.penaltyMs += 1000;
          const el1 = stage.querySelector(`[data-tid="${first.tileId}"]`);
          stage.querySelectorAll(".match-tile").forEach((x) => x.classList.remove("selected"));
          el1?.classList.add("mismatch");
          el.classList.add("mismatch");
          setTimeout(() => { el1?.classList.remove("mismatch"); el.classList.remove("mismatch"); }, 340);
        }
      });
    });
  }

  // ==================== 6. TEST MODE ====================
  function initTestSession(cards) {
    const cnt = Math.min(testSession.count || 15, cards.length);
    const chosen = shuffleArray(cards).slice(0, cnt);
    const pool = cards.length >= 4 ? cards : ALL_CARDS;
    const types = [];
    if (testSession.includeTF) types.push("tf");
    if (testSession.includeMC) types.push("mc");
    if (testSession.includeWritten) types.push("written");
    if (!types.length) types.push("mc");

    testSession.questions = chosen.map((card, i) => {
      const t = types[i % types.length];
      if (t === "tf") {
        const isTrue = Math.random() < 0.5 || pool.length < 2;
        const fake = isTrue ? card : shuffleArray(pool.filter((c) => c.id !== card.id))[0] || card;
        return { idx: i + 1, type: "tf", card, shownMeaning: fake.meaning, expected: fake.id === card.id, userAns: null, correct: false };
      }
      if (t === "mc") {
        const others = shuffleArray(pool.filter((c) => c.id !== card.id)).slice(0, 3);
        return { idx: i + 1, type: "mc", card, options: shuffleArray([card, ...others]), userAns: null, correct: false };
      }
      return { idx: i + 1, type: "written", card, userAns: "", correct: false };
    });
    testSession.submitted = false;
  }

  function renderTestMode(stage) {
    const active = getActiveSet();
    const qs = testSession.questions;
    const correctCount = testSession.submitted ? qs.filter((q) => q.correct).length : 0;

    stage.innerHTML = `
      <div>
        <div class="test-config-bar">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <select id="testCntSel" style="width:auto">
              <option value="10" ${testSession.count === 10 ? "selected" : ""}>10 câu</option>
              <option value="15" ${testSession.count === 15 ? "selected" : ""}>15 câu</option>
              <option value="25" ${testSession.count === 25 ? "selected" : ""}>25 câu</option>
              <option value="999" ${testSession.count === 999 ? "selected" : ""}>Tất cả (${active.cards.length})</option>
            </select>
            <label style="font-size:0.83rem"><input type="checkbox" id="tTF" ${testSession.includeTF ? "checked" : ""}/> Đúng/Sai</label>
            <label style="font-size:0.83rem"><input type="checkbox" id="tMC" ${testSession.includeMC ? "checked" : ""}/> Trắc nghiệm</label>
            <label style="font-size:0.83rem"><input type="checkbox" id="tWR" ${testSession.includeWritten ? "checked" : ""}/> Tự luận</label>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="btnRegenTest">🔄 Tạo đề mới</button>
        </div>

        ${
          testSession.submitted
            ? `<div class="summary-screen" style="margin-bottom:16px;padding:22px">
                 <div class="summary-big-score">${Math.round((correctCount / Math.max(1, qs.length)) * 100)}%</div>
                 <h3>Đúng ${correctCount} / ${qs.length} câu</h3>
                 ${
                   correctCount < qs.length
                     ? `<button type="button" class="btn btn-warning btn-sm" id="btnReviewWrongNow">🔥 Ôn ngay các từ vừa làm sai</button>`
                     : ""
                 }
               </div>`
            : ""
        }

        <div class="test-question-list">
          ${qs
            .map((q, qi) => {
              const gCls = testSession.submitted ? (q.correct ? "graded-correct" : "graded-wrong") : "";
              if (q.type === "tf") {
                return `<div class="test-q-card ${gCls}">
                  <div class="quiz-top"><span class="v-badge v-badge-muted">Câu ${q.idx} • Đúng / Sai</span><button type="button" class="icon-btn t-speak" data-hz="${escapeHtml(q.card.hanzi)}">🔊</button></div>
                  <div class="two-cols">
                    <div><div class="hanzi-font" style="font-size:1.8rem;font-weight:700">${escapeHtml(q.card.hanzi)}</div><div style="color:var(--gold)">${escapeHtml(q.card.pinyin)}</div></div>
                    <div><div class="hint-text">Nghĩa đề xuất:</div><div style="font-size:1.1rem;font-weight:700">${escapeHtml(q.shownMeaning)}</div></div>
                  </div>
                  <div class="mc-grid">
                    <button type="button" class="mc-option ${testSession.submitted && q.expected === true ? "correct" : ""} ${testSession.submitted && q.userAns === true && !q.correct ? "wrong" : ""}" style="${q.userAns === true && !testSession.submitted ? "border-color:var(--primary)" : ""}" data-qi="${qi}" data-tf="true" ${testSession.submitted ? "disabled" : ""}>Đúng</button>
                    <button type="button" class="mc-option ${testSession.submitted && q.expected === false ? "correct" : ""} ${testSession.submitted && q.userAns === false && !q.correct ? "wrong" : ""}" style="${q.userAns === false && !testSession.submitted ? "border-color:var(--primary)" : ""}" data-qi="${qi}" data-tf="false" ${testSession.submitted ? "disabled" : ""}>Sai</button>
                  </div>
                </div>`;
              }
              if (q.type === "mc") {
                return `<div class="test-q-card ${gCls}">
                  <div class="quiz-top"><span class="v-badge v-badge-muted">Câu ${q.idx} • Trắc nghiệm</span><button type="button" class="icon-btn t-speak" data-hz="${escapeHtml(q.card.hanzi)}">🔊</button></div>
                  <div><span class="hanzi-font" style="font-size:1.8rem;font-weight:700">${escapeHtml(q.card.hanzi)}</span> <span style="color:var(--gold)">${testSession.submitted ? escapeHtml(q.card.pinyin) : ""}</span></div>
                  <div class="mc-grid">
                    ${q.options
                      .map(
                        (o) => `<button type="button" class="mc-option ${testSession.submitted && o.id === q.card.id ? "correct" : ""} ${testSession.submitted && q.userAns === o.id && !q.correct ? "wrong" : ""}" style="${q.userAns === o.id && !testSession.submitted ? "border-color:var(--primary)" : ""}" data-qi="${qi}" data-mc="${escapeHtml(o.id)}" ${testSession.submitted ? "disabled" : ""}>${escapeHtml(o.meaning)}</button>`
                      )
                      .join("")}
                  </div>
                </div>`;
              }
              return `<div class="test-q-card ${gCls}">
                <div class="quiz-top"><span class="v-badge v-badge-muted">Câu ${q.idx} • Tự luận</span></div>
                <div style="font-size:1.1rem;font-weight:700">${escapeHtml(q.card.meaning)}</div>
                <input type="text" class="written-input hanzi-font t-wr-inp" data-qi="${qi}" value="${escapeHtml(q.userAns || "")}" placeholder="Nhập Chữ Hán hoặc Pinyin..." ${testSession.submitted ? "disabled" : ""} />
                ${testSession.submitted ? `<div>Đáp án: <strong class="hanzi-font">${escapeHtml(q.card.hanzi)}</strong> <span style="color:var(--gold)">${escapeHtml(q.card.pinyin)}</span></div>` : ""}
              </div>`;
            })
            .join("")}
        </div>

        ${
          !testSession.submitted
            ? `<div style="margin-top:18px;text-align:center"><button type="button" class="btn btn-primary" style="padding:12px 32px;font-size:1rem" id="btnSubmitTest">✅ Nộp bài &amp; Chấm điểm</button></div>`
            : ""
        }
      </div>`;

    document.getElementById("btnRegenTest")?.addEventListener("click", () => {
      testSession.count = Number(document.getElementById("testCntSel").value);
      testSession.includeTF = document.getElementById("tTF").checked;
      testSession.includeMC = document.getElementById("tMC").checked;
      testSession.includeWritten = document.getElementById("tWR").checked;
      initTestSession(active.cards);
      renderTestMode(stage);
    });

    stage.querySelectorAll(".t-speak").forEach((b) => b.addEventListener("click", () => speakChinese(b.dataset.hz, false)));
    stage.querySelectorAll("[data-tf]").forEach((b) => b.addEventListener("click", () => { qs[Number(b.dataset.qi)].userAns = b.dataset.tf === "true"; renderTestMode(stage); }));
    stage.querySelectorAll("[data-mc]").forEach((b) => b.addEventListener("click", () => { qs[Number(b.dataset.qi)].userAns = b.dataset.mc; renderTestMode(stage); }));
    stage.querySelectorAll(".t-wr-inp").forEach((inp) => inp.addEventListener("input", () => { qs[Number(inp.dataset.qi)].userAns = inp.value; }));

    document.getElementById("btnSubmitTest")?.addEventListener("click", () => {
      qs.forEach((q) => {
        if (q.type === "tf") q.correct = q.userAns === q.expected;
        else if (q.type === "mc") q.correct = q.userAns === q.card.id;
        else q.correct = checkWrittenMatch(q.userAns, q.card);
        gradeCardSrs(q.card.id, q.correct ? 3 : 1);
      });
      testSession.submitted = true;
      renderTestMode(stage);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("btnReviewWrongNow")?.addEventListener("click", () => {
      selectSet("smart-weak");
      switchMode("learn");
    });
  }

  // ==================== 7. VOCAB LIST & GRAMMAR RENDERER ====================
  function renderGrammarMd(md) {
    if (!md) return "";
    const lines = md.split(/\r?\n/);
    const html = [];
    let inList = false, inQuote = false, quoteBuf = [], inTable = false, tableRows = [];

    const fmt = (s) =>
      escapeHtml(s)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/\*(.+?)\*/g, "<em>$1</em>")
        .replace(/`(.+?)`/g, "<code>$1</code>");

    const flush = () => {
      if (inList) { html.push("</ul>"); inList = false; }
      if (inQuote) { html.push(`<blockquote>${quoteBuf.join("<br/>")}</blockquote>`); quoteBuf = []; inQuote = false; }
      if (inTable && tableRows.length) {
        html.push('<table class="grammar-table">');
        tableRows.forEach((r, idx) => {
          if (idx === 1 && /^[\s|:-]+$/.test(r)) return;
          const cells = r.replace(/^\||\|$/g, "").split("|").map((c) => fmt(c.trim()));
          const tag = idx === 0 ? "th" : "td";
          html.push(`<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join("")}</tr>`);
        });
        html.push("</table>");
        tableRows = [];
        inTable = false;
      }
    };

    lines.forEach((raw) => {
      const t = raw.trim();
      if (!t) { flush(); return; }
      if (t.startsWith("|")) { if (inList || inQuote) flush(); inTable = true; tableRows.push(t); return; }
      if (inTable) flush();
      if (t.startsWith(">")) { if (inList) flush(); inQuote = true; quoteBuf.push(fmt(t.replace(/^>\s?/, ""))); return; }
      if (inQuote) flush();
      if (t.startsWith("#### ")) { flush(); html.push(`<h4>${fmt(t.slice(5))}</h4>`); return; }
      if (t.startsWith("### ")) { flush(); html.push(`<h3>${fmt(t.slice(4))}</h3>`); return; }
      if (t.startsWith("- ")) {
        if (!inList) { html.push("<ul>"); inList = true; }
        html.push(`<li>${fmt(t.slice(2))}</li>`);
        return;
      }
      flush();
      html.push(`<p>${fmt(t)}</p>`);
    });
    flush();
    return html.join("\n");
  }

  function renderListAndGrammar(container, active, showFullGrammar) {
    if (!container) return;
    const cards = active.cards || [];
    const filtered = cards.filter((c) => {
      if (listFilter === "due" && !isCardDue(c.id)) return false;
      if (listFilter === "learning" && getCardStatus(c.id) !== "learning") return false;
      if (listFilter === "mastered" && getCardStatus(c.id) !== "mastered") return false;
      if (listFilter === "starred" && !isStarred(c.id)) return false;
      return true;
    });

    const grammarHtml =
      showFullGrammar && active.grammar
        ? `<div class="grammar-panel"><h2>📐 Ngữ pháp — ${escapeHtml(active.title)}</h2>${renderGrammarMd(active.grammar)}</div>`
        : !showFullGrammar && active.grammar
        ? `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px">
             <div><strong>📐 ${escapeHtml(active.title)} có phần Lý thuyết Ngữ pháp &amp; Ví dụ</strong><div class="hint-text">${escapeHtml(active.summary)}</div></div>
             <button type="button" class="btn btn-outline btn-sm" id="btnViewGrammarNow">📖 Mở Ngữ pháp</button>
           </div>`
        : "";

    const listHtml = cards.length
      ? `<div class="list-filter-bar" style="margin-top:14px">
           <strong>📋 Thuật ngữ trong bộ (${filtered.length}/${cards.length})</strong>
           <div class="filter-pills">
             <button type="button" class="pill-btn ${listFilter === "all" ? "active" : ""}" data-lf="all">Tất cả</button>
             <button type="button" class="pill-btn ${listFilter === "due" ? "active" : ""}" data-lf="due">⏰ Đến hạn SRS</button>
             <button type="button" class="pill-btn ${listFilter === "learning" ? "active" : ""}" data-lf="learning">Đang học</button>
             <button type="button" class="pill-btn ${listFilter === "mastered" ? "active" : ""}" data-lf="mastered">Đã thuộc</button>
             <button type="button" class="pill-btn ${listFilter === "starred" ? "active" : ""}" data-lf="starred">★ Sao</button>
           </div>
         </div>
         <div class="vocab-cards-list">
           ${filtered
             .map((c) => {
               const star = isStarred(c.id);
               return `<div class="term-row">
                 <div>
                   <div class="term-hanzi hanzi-font">${escapeHtml(c.hanzi)}</div>
                   <div class="term-pinyin">${escapeHtml(c.pinyin)}</div>
                   ${state.settings.showHanViet && c.hanViet ? `<div class="hint-text">[${escapeHtml(c.hanViet)}]</div>` : ""}
                 </div>
                 <div>
                   <div><span class="v-badge v-badge-primary" style="margin-right:6px">${escapeHtml(c.pos || "Từ vựng")}</span><span class="term-meaning">${escapeHtml(c.meaning)}</span></div>
                   ${c.note ? `<div class="term-note">💡 ${escapeHtml(c.note)}</div>` : ""}
                   ${c.example ? `<div class="term-example"><span class="hanzi-font">💬 ${escapeHtml(c.example)}</span><button type="button" class="icon-btn row-speak" style="width:26px;height:26px;font-size:11px" data-hz="${escapeHtml(c.example)}">🔊</button></div>` : ""}
                 </div>
                 <div class="term-right">
                   <button type="button" class="icon-btn row-stroke" data-hz="${escapeHtml(c.hanzi)}" title="Xem nét viết">🖌️</button>
                   <button type="button" class="icon-btn row-speak" data-hz="${escapeHtml(c.hanzi)}" title="Phát âm AI">🔊</button>
                   <button type="button" class="star-btn ${star ? "starred" : ""} row-star" data-cid="${escapeHtml(c.id)}">${star ? "★" : "☆"}</button>
                 </div>
               </div>`;
             })
             .join("")}
         </div>`
      : "";

    container.innerHTML = grammarHtml + listHtml;
    document.getElementById("btnViewGrammarNow")?.addEventListener("click", () => switchMode("list"));
    container.querySelectorAll("[data-lf]").forEach((b) => b.addEventListener("click", () => { listFilter = b.dataset.lf; renderListAndGrammar(container, active, showFullGrammar); }));
    container.querySelectorAll(".row-speak").forEach((b) => b.addEventListener("click", () => speakChinese(b.dataset.hz, false)));
    container.querySelectorAll(".row-stroke").forEach((b) => b.addEventListener("click", () => openStrokeModal(b.dataset.hz)));
    container.querySelectorAll(".row-star").forEach((b) => b.addEventListener("click", () => { toggleStar(b.dataset.cid); renderListAndGrammar(container, active, showFullGrammar); }));
  }

  // ==================== HANZI STROKE ORDER WRITER MODAL ====================
  function openStrokeModal(word) {
    const cjkChars = Array.from(String(word || "")).filter((ch) => /[\u4e00-\u9fff]/.test(ch));
    if (!cjkChars.length) {
      showToast("Không tìm thấy ký tự chữ Hán để vẽ nét.");
      return;
    }
    activeStrokeWord = word;
    activeStrokeChar = cjkChars[0];
    const modal = document.getElementById("strokeModal");
    modal.classList.remove("hidden");
    document.getElementById("strokeModalTitle").textContent = `🖌️ Nét viết: ${word}`;

    const tabsEl = document.getElementById("strokeCharTabs");
    tabsEl.innerHTML = cjkChars
      .map((ch) => `<button type="button" class="stroke-char-tab hanzi-font ${ch === activeStrokeChar ? "active" : ""}" data-ch="${escapeHtml(ch)}">${escapeHtml(ch)}</button>`)
      .join("");
    tabsEl.querySelectorAll(".stroke-char-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeStrokeChar = btn.dataset.ch;
        tabsEl.querySelectorAll(".stroke-char-tab").forEach((x) => x.classList.toggle("active", x.dataset.ch === activeStrokeChar));
        mountHanziChar(activeStrokeChar);
      });
    });

    mountHanziChar(activeStrokeChar);
  }

  function mountHanziChar(ch) {
    const target = document.getElementById("strokeTarget");
    const statusTxt = document.getElementById("strokeStatusText");
    target.innerHTML = "";
    activeWriter = null;

    if (window.HanziWriter) {
      try {
        activeWriter = window.HanziWriter.create(target, ch, {
          width: 210,
          height: 210,
          padding: 10,
          showOutline: true,
          strokeAnimationSpeed: 1.15,
          delayBetweenStrokes: 180,
          strokeColor: "#1e293b",
          radicalColor: "#2563eb",
          onLoadCharDataError: () => {
            target.innerHTML = `<div class="stroke-fallback-char hanzi-font">${escapeHtml(ch)}</div>`;
            statusTxt.textContent = "Đang ở chế độ ngoại tuyến (hiển thị mẫu chữ chuẩn trên ô Mễ tự).";
          },
        });
        statusTxt.textContent = "Đang trình chiếu thứ tự nét bút chuẩn...";
        activeWriter.animateCharacter();
      } catch (_e) {
        target.innerHTML = `<div class="stroke-fallback-char hanzi-font">${escapeHtml(ch)}</div>`;
      }
    } else {
      target.innerHTML = `<div class="stroke-fallback-char hanzi-font">${escapeHtml(ch)}</div>`;
      statusTxt.textContent = "Mẫu chữ Hán chuẩn trên ô luyện viết.";
    }
  }

  // ==================== CUSTOM DECK CREATOR / IMPORTER & BRIDGES ====================
  function renderDeckEditorRows() {
    document.getElementById("deckEditorCount").textContent = String(editorCards.length);
    const tbody = document.getElementById("deckEditorBody");
    if (!editorCards.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Dán danh sách vào ô phía trên và bấm "Phân tích & Tự gắn Pinyin", hoặc bấm "+ Thêm 1 thẻ trống".</td></tr>`;
      return;
    }
    tbody.innerHTML = editorCards
      .map(
        (c, i) => `
      <tr>
        <td>${i + 1}</td>
        <td><input type="text" class="de-inp hanzi-font" data-i="${i}" data-f="hanzi" value="${escapeHtml(c.hanzi || "")}" placeholder="请假" /></td>
        <td><input type="text" class="de-inp" data-i="${i}" data-f="pinyin" value="${escapeHtml(c.pinyin || "")}" placeholder="Tự động..." /></td>
        <td><input type="text" class="de-inp" data-i="${i}" data-f="meaning" value="${escapeHtml(c.meaning || "")}" placeholder="xin nghỉ phép" /></td>
        <td><input type="text" class="de-inp" data-i="${i}" data-f="example" value="${escapeHtml(c.example || c.hanViet || "")}" placeholder="Câu ví dụ (tùy chọn)" /></td>
        <td><button type="button" class="mini-speak-btn mini-del-btn de-del" data-i="${i}">✕</button></td>
      </tr>`
      )
      .join("");

    tbody.querySelectorAll(".de-inp").forEach((inp) => {
      inp.addEventListener("input", () => {
        const i = Number(inp.dataset.i);
        const f = inp.dataset.f;
        editorCards[i][f] = inp.value;
      });
    });
    tbody.querySelectorAll(".de-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        editorCards.splice(Number(btn.dataset.i), 1);
        renderDeckEditorRows();
      });
    });
  }

  function openDeckEditor(existingSet = null) {
    editingDeckId = existingSet ? existingSet.id : "";
    document.getElementById("deckEditorTitle").textContent = existingSet
      ? `✏️ Chỉnh sửa bộ thẻ: ${existingSet.title}`
      : "➕ Tạo / Import Bộ Từ Vựng Mới";
    document.getElementById("deckTitleInput").value = existingSet ? existingSet.title : "";
    document.getElementById("deckSummaryInput").value = existingSet ? existingSet.summary || "" : "";
    document.getElementById("deckGrammarInput").value = existingSet ? existingSet.grammar || "" : "";
    document.getElementById("deckImportTextarea").value = "";
    editorCards = existingSet ? (existingSet.cards || []).map((c) => ({ ...c })) : [];
    renderDeckEditorRows();
    document.getElementById("deckEditorModal").classList.remove("hidden");
  }

  // Bridge từ Phòng Thu MP3 -> Tạo bộ thẻ Ôn Từ Vựng
  window.openDeckCreatorFromDialogue = function (pairs, suggestedTitle) {
    window.switchWorkspace("vocab");
    editingDeckId = "";
    document.getElementById("deckEditorTitle").textContent = "🎓 Tạo Bộ Thẻ Ôn Tập Từ Danh Sách Hội Thoại";
    document.getElementById("deckTitleInput").value = suggestedTitle || "Hội thoại mới";
    document.getElementById("deckSummaryInput").value = `Trích từ Phòng Thu MP3 (${pairs.length} mẫu câu / từ vựng)`;
    document.getElementById("deckGrammarInput").value = "";
    document.getElementById("deckImportTextarea").value = "";
    editorCards = pairs.map((p) => ({
      hanzi: p.zh,
      pinyin: p.pinyin || "",
      meaning: p.vi,
      pos: p.zh.length >= 6 ? "Mẫu câu" : "Từ vựng",
      example: "",
    }));
    renderDeckEditorRows();
    document.getElementById("deckEditorModal").classList.remove("hidden");
  };

  // ==================== GLOBAL SEARCH & THEME ====================
  function setTheme(nextTheme, persist = true) {
    const theme = nextTheme === "light" ? "light" : "dark";
    state.settings.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("cn_voice_theme", theme);
    } catch (_e) {}
    document.querySelectorAll("[data-theme-opt]").forEach((btn) => {
      const isActive = btn.getAttribute("data-theme-opt") === theme;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
    if (persist) {
      saveState();
    }
  }

  function applyTheme() {
    let preferred = state.settings.theme;
    try {
      const explicit = localStorage.getItem("cn_voice_theme");
      if (explicit === "light" || explicit === "dark") {
        preferred = explicit;
      }
    } catch (_e) {}
    setTheme(preferred || "dark", false);
  }

  function setupGlobalEvents() {
    // Mode tabs
    document.querySelectorAll("#modeTabs .mode-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchMode(btn.dataset.mode));
    });

    document.getElementById("sidebarFilterInput")?.addEventListener("input", renderSidebar);
    document.getElementById("sidebarToggleBtn")?.addEventListener("click", () => {
      document.getElementById("vocabSidebar")?.classList.toggle("open");
    });

    // 2-option Theme Switcher (Dark / Light)
    document.querySelectorAll("[data-theme-opt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.getAttribute("data-theme-opt");
        if (chosen && chosen !== state.settings.theme) {
          setTheme(chosen, true);
        }
      });
    });

    // Stroke modal controls
    document.getElementById("closeStrokeModalBtn")?.addEventListener("click", () => document.getElementById("strokeModal").classList.add("hidden"));
    document.getElementById("btnStrokeAnimate")?.addEventListener("click", () => activeWriter?.animateCharacter());
    document.getElementById("btnStrokeSpeak")?.addEventListener("click", () => speakChinese(activeStrokeWord || activeStrokeChar, false));
    document.getElementById("btnStrokeQuiz")?.addEventListener("click", () => {
      if (!activeWriter) return;
      const st = document.getElementById("strokeStatusText");
      st.textContent = "✍️ Hãy dùng chuột tô từng nét theo đúng thứ tự bút thuận!";
      activeWriter.quiz({
        onCorrectStroke: (d) => { st.textContent = `✅ Đúng nét ${d.strokeNum + 1}! Tiếp tục nét tiếp theo...`; },
        onMistake: () => { st.textContent = "⚠️ Chưa đúng hướng hoặc thứ tự nét, thử lại nhé!"; },
        onComplete: (d) => { st.textContent = `🎉 Xuất sắc! Hoàn thành chữ "${activeStrokeChar}" (${d.totalMistakes} lần nhầm).`; },
      });
    });

    // Push current Vocab Set -> Voice Studio MP3
    document.getElementById("btnPushSetToVoice")?.addEventListener("click", () => {
      const active = getActiveSet();
      if (!active.cards.length) {
        alert("Học phần này chưa có từ vựng để chuyển sang Phòng Thu.");
        return;
      }
      const withEx = active.cards.filter((c) => c.example && c.example.trim());
      let useExamples = false;
      if (withEx.length >= 3) {
        useExamples = confirm(
          `Học phần "${active.title}" có ${active.cards.length} từ vựng và ${withEx.length} câu ví dụ.\n\n` +
            `• Nhấn OK nếu muốn xuất CÁC CÂU VÍ DỤ kèm nghĩa để tạo MP3.\n` +
            `• Nhấn Cancel nếu muốn xuất TOÀN BỘ ${active.cards.length} TỪ VỰNG (Nghĩa Việt ↔ Chữ Hán) để tạo MP3.`
        );
      }
      const pairs = useExamples
        ? withEx.map((c) => ({ vi: `${c.meaning} (${c.hanzi})`, zh: c.example }))
        : active.cards.map((c) => ({ vi: c.meaning, zh: c.hanzi }));
      window.importPairsToVoiceStudio?.(pairs, active.id);
      showToast(`🎙️ Đã chuyển ${pairs.length} mục sang Phòng Thu MP3!`);
    });

    // Export CSV (Anki)
    document.getElementById("btnExportCsv")?.addEventListener("click", () => {
      const active = getActiveSet();
      if (!active.cards.length) return;
      const csvEscape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = ["Hanzi,Pinyin,Nghia,GhiChu,ViDu,Tags"];
      active.cards.forEach((c) => {
        rows.push([c.hanzi, c.pinyin, c.meaning, c.note || c.hanViet || "", c.example || "", active.id].map(csvEscape).join(","));
      });
      const blob = new Blob(["\uFEFF" + rows.join("\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${active.id}_anki.csv`;
      a.click();
    });

    // Custom Deck Editor
    document.getElementById("btnNewDeck")?.addEventListener("click", () => openDeckEditor(null));
    document.getElementById("btnEditCustomSet")?.addEventListener("click", () => {
      const found = customSets.find((s) => s.id === state.currentSetId);
      if (found) openDeckEditor(found);
    });
    document.getElementById("btnDeleteCustomSet")?.addEventListener("click", async () => {
      const found = customSets.find((s) => s.id === state.currentSetId);
      if (!found || !confirm(`Xóa bộ thẻ "${found.title}"?`)) return;
      const r = await fetch(`/api/vocab/sets/${encodeURIComponent(found.id)}`, { method: "DELETE" });
      const d = await r.json();
      customSets = d.custom_sets || [];
      rebuildCatalog();
      selectSet("bai-01");
      showToast("Đã xóa bộ thẻ.");
    });

    document.getElementById("closeDeckEditorBtn")?.addEventListener("click", () => document.getElementById("deckEditorModal").classList.add("hidden"));
    document.getElementById("cancelDeckEditorBtn")?.addEventListener("click", () => document.getElementById("deckEditorModal").classList.add("hidden"));
    document.getElementById("btnDeckAddCard")?.addEventListener("click", () => {
      editorCards.push({ hanzi: "", pinyin: "", meaning: "", example: "" });
      renderDeckEditorRows();
    });

    document.getElementById("deckFileUpload")?.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      document.getElementById("deckImportTextarea").value = await file.text();
      if (!document.getElementById("deckTitleInput").value.trim()) {
        document.getElementById("deckTitleInput").value = file.name.replace(/\.[^.]+$/, "");
      }
      e.target.value = "";
      document.getElementById("btnParseImportDeck").click();
    });

    document.getElementById("btnParseImportDeck")?.addEventListener("click", async () => {
      const raw = document.getElementById("deckImportTextarea").value.trim();
      if (!raw) return;
      const r = await fetch("/api/vocab/import-parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: raw }),
      });
      const d = await r.json();
      if (d.cards && d.cards.length) {
        editorCards.push(...d.cards);
        document.getElementById("deckImportTextarea").value = "";
        renderDeckEditorRows();
        showToast(`⚡ Đã thêm ${d.cards.length} thẻ kèm Pinyin tự động!`);
      } else {
        alert("Không nhận diện được dòng từ vựng nào. Hãy kiểm tra lại định dạng.");
      }
    });

    document.getElementById("saveDeckEditorBtn")?.addEventListener("click", async () => {
      // Nếu người dùng dán chữ vào textarea mà quên bấm Phân tích, tự phân tích luôn!
      const pendingRaw = document.getElementById("deckImportTextarea").value.trim();
      if (pendingRaw && !editorCards.length) {
        const pr = await fetch("/api/vocab/import-parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: pendingRaw }),
        });
        const pd = await pr.json();
        if (pd.cards?.length) editorCards.push(...pd.cards);
      }

      const title = document.getElementById("deckTitleInput").value.trim();
      if (!title) {
        alert("Vui lòng đặt tên cho bộ từ vựng.");
        return;
      }
      const r = await fetch("/api/vocab/sets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingDeckId || undefined,
          title,
          summary: document.getElementById("deckSummaryInput").value.trim(),
          grammar: document.getElementById("deckGrammarInput").value.trim(),
          cards: editorCards,
        }),
      });
      const d = await r.json();
      if (!r.ok) {
        alert(d.error || "Không thể lưu bộ từ vựng.");
        return;
      }
      customSets = d.custom_sets || [];
      rebuildCatalog();
      document.getElementById("deckEditorModal").classList.add("hidden");
      selectSet(d.set.id);
      showToast(`💾 Đã lưu bộ thẻ "${d.set.title}" (${d.set.cardCount} từ)!`);
    });

    // Mix Modal
    const mixModal = document.getElementById("mixModal");
    const mixGrid = document.getElementById("mixCheckboxes");
    const updateMixSum = () => {
      const ids = Array.from(mixGrid.querySelectorAll(".mix-cb:checked")).map((x) => x.value);
      const cnt = ALL_SETS.filter((s) => ids.includes(s.id)).reduce((a, s) => a + (s.cards?.length || 0), 0);
      document.getElementById("mixSelectedSummary").textContent = `Đã chọn: ${ids.length} bài (${cnt} từ)`;
    };
    document.getElementById("btnOpenMixModal")?.addEventListener("click", () => {
      const sel = new Set(state.mixSetIds || []);
      mixGrid.innerHTML = ALL_SETS.filter((s) => (s.cards || []).length > 0)
        .map((s) => `<label class="mix-check-item"><input type="checkbox" class="mix-cb" value="${escapeHtml(s.id)}" ${sel.has(s.id) ? "checked" : ""}/><span>${escapeHtml(s.title)} (${s.cards.length})</span></label>`)
        .join("");
      mixGrid.onchange = updateMixSum;
      updateMixSum();
      mixModal.classList.remove("hidden");
    });
    document.getElementById("closeMixModalBtn")?.addEventListener("click", () => mixModal.classList.add("hidden"));
    document.getElementById("cancelMixBtn")?.addEventListener("click", () => mixModal.classList.add("hidden"));
    document.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rg = btn.dataset.range;
        mixGrid.querySelectorAll(".mix-cb").forEach((cb) => {
          if (rg === "all") cb.checked = true;
          else if (rg === "none") cb.checked = false;
          else if (rg === "vision") cb.checked = cb.value.startsWith("vision-");
          else if (rg === "custom") cb.checked = cb.value.startsWith("custom-");
          else {
            const [lo, hi] = rg.split("-").map(Number);
            const m = cb.value.match(/^bai-(\d+)$/);
            cb.checked = m ? Number(m[1]) >= lo && Number(m[1]) <= hi : false;
          }
        });
        updateMixSum();
      });
    });
    document.getElementById("applyMixBtn")?.addEventListener("click", () => {
      const ids = Array.from(mixGrid.querySelectorAll(".mix-cb:checked")).map((x) => x.value);
      if (!ids.length) return showToast("Hãy chọn ít nhất 1 bài học!");
      state.mixSetIds = ids;
      saveState();
      mixModal.classList.add("hidden");
      selectSet("smart-mix");
    });

    // Vocab Settings Modal
    const setModal = document.getElementById("vocabSettingsModal");
    document.getElementById("btnVocabSettings")?.addEventListener("click", () => {
      document.getElementById("vSetUseNeuralTts").checked = Boolean(state.settings.useNeuralTts);
      document.getElementById("vSetAutoSpeak").checked = Boolean(state.settings.autoSpeak);
      document.getElementById("vSetUseSrs").checked = Boolean(state.settings.useSrs);
      document.getElementById("vSetAutoAdvanceMc").checked = Boolean(state.settings.autoAdvanceMc);
      document.getElementById("vSetShowPinyinFront").checked = Boolean(state.settings.showPinyinFront);
      document.getElementById("vSetShowHanViet").checked = Boolean(state.settings.showHanViet);
      setModal.classList.remove("hidden");
    });
    document.getElementById("closeVocabSettingsBtn")?.addEventListener("click", () => setModal.classList.add("hidden"));
    [
      ["vSetUseNeuralTts", "useNeuralTts"],
      ["vSetAutoSpeak", "autoSpeak"],
      ["vSetUseSrs", "useSrs"],
      ["vSetAutoAdvanceMc", "autoAdvanceMc"],
      ["vSetShowPinyinFront", "showPinyinFront"],
      ["vSetShowHanViet", "showHanViet"],
    ].forEach(([elId, key]) => {
      document.getElementById(elId)?.addEventListener("change", (e) => {
        state.settings[key] = e.target.checked;
        saveState();
        renderStage();
      });
    });

    document.getElementById("btnResetCurrentSet")?.addEventListener("click", () => {
      const active = getActiveSet();
      active.cards.forEach((c) => {
        delete state.status[c.id];
        delete state.wrongCount[c.id];
        delete state.srs?.[c.id];
      });
      delete state.matchBest[active.id];
      saveState();
      initModeSession(state.currentMode);
      renderAll();
      setModal.classList.add("hidden");
      showToast("Đã đặt lại tiến độ học phần này");
    });

    document.getElementById("btnResetAllVocab")?.addEventListener("click", () => {
      if (!confirm("Xóa toàn bộ tiến độ học & lịch SRS của tất cả từ vựng?")) return;
      state.status = {};
      state.wrongCount = {};
      state.srs = {};
      state.matchBest = {};
      saveState();
      initModeSession(state.currentMode);
      renderAll();
      setModal.classList.add("hidden");
      showToast("Đã đặt lại toàn bộ tiến độ");
    });

    // Global Search
    const sInput = document.getElementById("globalSearchInput");
    const sDrop = document.getElementById("globalSearchResults");
    sInput?.addEventListener("input", () => {
      const raw = sInput.value.trim();
      if (!raw) { sDrop.classList.add("hidden"); return; }
      const qVn = removeVnTones(raw);
      const qPy = normalizePinyin(raw);
      const hits = ALL_CARDS.filter(
        (c) =>
          c.hanzi.includes(raw) ||
          (qPy && (c.pinyinPlain || "").includes(qPy)) ||
          removeVnTones(c.hanViet).includes(qVn) ||
          removeVnTones(c.meaning).includes(qVn)
      ).slice(0, 20);

      sDrop.innerHTML = hits.length
        ? hits
            .map(
              (c) => `
          <div class="search-item" data-sid="${escapeHtml(c.setId)}" data-cid="${escapeHtml(c.id)}">
            <div>
              <strong class="hanzi-font" style="font-size:1.1rem">${escapeHtml(c.hanzi)}</strong>
              <span style="color:var(--gold);margin:0 6px">${escapeHtml(c.pinyin)}</span>
              <span>— ${escapeHtml(c.meaning)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <span class="v-badge v-badge-muted">${escapeHtml(c.setTitle)}</span>
              <button type="button" class="icon-btn s-speak" style="width:28px;height:28px;font-size:12px" data-hz="${escapeHtml(c.hanzi)}">🔊</button>
            </div>
          </div>`
            )
            .join("")
        : `<div class="empty-cell">Không tìm thấy từ khớp "${escapeHtml(raw)}"</div>`;
      sDrop.classList.remove("hidden");

      sDrop.querySelectorAll(".s-speak").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); speakChinese(b.dataset.hz, false); }));
      sDrop.querySelectorAll(".search-item").forEach((row) => {
        row.addEventListener("click", () => {
          sDrop.classList.add("hidden");
          sInput.value = "";
          window.switchWorkspace?.("vocab");
          state.currentMode = "flashcards";
          selectSet(row.dataset.sid);
          const idx = fcSession.deck.findIndex((c) => c.id === row.dataset.cid);
          if (idx >= 0) { fcSession.index = idx; renderStage(); }
        });
      });
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".topbar-search")) sDrop?.classList.add("hidden");
    });

    // Keyboard shortcuts (only active in Vocab workspace unless '/' global search)
    document.addEventListener("keydown", (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      const isTyping = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;

      if (e.key === "/" && !isTyping) {
        e.preventDefault();
        sInput?.focus();
        return;
      }
      if (e.key === "Escape") {
        ["mixModal", "deckEditorModal", "strokeModal", "vocabSettingsModal", "globalSearchResults"].forEach((id) =>
          document.getElementById(id)?.classList.add("hidden")
        );
        return;
      }

      const vocabHidden = document.getElementById("viewVocabStudio")?.classList.contains("hidden");
      if (vocabHidden) return;

      if (state.currentMode === "learn" && learnSession.answered && e.key === "Enter") {
        e.preventDefault();
        advanceLearn();
        return;
      }
      if (state.currentMode === "dictation" && dictSession.answered && e.key === "Enter") {
        e.preventDefault();
        document.getElementById("dictNextBtn")?.click();
        return;
      }
      if (isTyping) return;

      if (state.currentMode === "flashcards" && !fcSession.finished && fcSession.deck.length) {
        const cur = fcSession.deck[fcSession.index];
        if (e.code === "Space") { e.preventDefault(); flipCard(); }
        else if (["1", "2", "3", "4"].includes(e.key) && state.settings.useSrs) { advanceFlashcard(1, Number(e.key)); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); advanceFlashcard(1, 1); }
        else if (e.key === "ArrowRight") { e.preventDefault(); advanceFlashcard(1, 3); }
        else if (e.key.toLowerCase() === "v" && cur) { speakChinese(cur.hanzi, false); }
        else if (e.key.toLowerCase() === "b" && cur) { speakChinese(cur.hanzi, true); }
        else if (e.key.toLowerCase() === "w" && cur) { openStrokeModal(cur.hanzi); }
        else if (e.key.toLowerCase() === "s" && cur) { toggleStar(cur.id); renderStage(); }
      } else if (state.currentMode === "learn" && learnSession.currentQ?.type === "mc" && !learnSession.answered) {
        const n = Number(e.key);
        if (n >= 1 && n <= 4 && learnSession.currentQ.options[n - 1]) {
          submitLearnMC(learnSession.currentQ.options[n - 1].id);
        }
      }
    });
  }

  // ==================== BOOTSTRAP ====================
  async function initVocabApp() {
    try {
      const r = await fetch("/api/vocab/state");
      if (r.ok) {
        const d = await r.json();
        customSets = d.custom_sets || [];
        if (d.progress && Object.keys(d.progress).length > 0) {
          state = {
            ...state,
            ...d.progress,
            settings: { ...state.settings, ...(d.progress.settings || {}) },
            streak: { ...state.streak, ...(d.progress.streak || {}) },
          };
        }
      }
    } catch (_e) {}

    rebuildCatalog();
    applyTheme();
    setupGlobalEvents();
    initModeSession(state.currentMode);
    renderAll();

    const savedWs = localStorage.getItem("cn_voice_active_ws");
    if (savedWs === "vocab") {
      window.switchWorkspace?.("vocab");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initVocabApp);
  } else {
    initVocabApp();
  }
})();
