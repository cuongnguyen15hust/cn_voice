const SAMPLE_TEXT = `Gần đây tôi ngủ không ngon, sáng nào cũng dậy muộn, thật là thói quen xấu.
最近我睡不好觉,每天早上都起得很晚,真是个坏习惯。
Tôi dự định ngày kia xin nghỉ, hy vọng sếp phê duyệt đơn xin nghỉ.
我打算后天请假,希望领导批准我的请假条。`;

const DRAFT_STORAGE_KEY = "cn_voice_studio_draft_v2";

const STEP_LABELS = {
  vi: "Việt",
  zh_normal: "Trung",
  zh_slow: "Trung chậm",
  zh_slower: "Trung rất chậm",
};

const INTRO_LABELS = {
  none: "",
  chime: "🔔 Ting",
  voice_vi: '🗣️ "Câu N"',
  chime_and_voice: '🔔 + "Câu N"',
  voice_zh: '🗣️ "第N句"',
};

const els = {
  dialogueInput: document.getElementById("dialogueInput"),
  rawInputCard: document.getElementById("rawInputCard"),
  rawInputBody: document.getElementById("rawInputBody"),
  btnToggleRawInput: document.getElementById("btnToggleRawInput"),
  pairFilterInput: document.getElementById("pairFilterInput"),
  pairCountBadge: document.getElementById("pairCountBadge"),
  tableCount: document.getElementById("tableCount"),
  pairsTableBody: document.getElementById("pairsTableBody"),
  warningsBox: document.getElementById("warningsBox"),
  draftStatus: document.getElementById("draftStatus"),
  projectSelect: document.getElementById("projectSelect"),
  btnSaveProject: document.getElementById("btnSaveProject"),
  btnDeleteProject: document.getElementById("btnDeleteProject"),
  presetSelect: document.getElementById("presetSelect"),
  presetDesc: document.getElementById("presetDesc"),
  pipelineFlow: document.getElementById("pipelineFlow"),
  addStepType: document.getElementById("addStepType"),
  btnAddStep: document.getElementById("btnAddStep"),
  btnResetSteps: document.getElementById("btnResetSteps"),
  btnAddRow: document.getElementById("btnAddRow"),
  btnSendToVocab: document.getElementById("btnSendToVocab"),
  ttsEngine: document.getElementById("ttsEngine"),
  gpuStatusBadge: document.getElementById("gpuStatusBadge"),
  viVoice: document.getElementById("viVoice"),
  zhVoiceMode: document.getElementById("zhVoiceMode"),
  zhVoice: document.getElementById("zhVoice"),
  zhVoice2: document.getElementById("zhVoice2"),
  zhVoice2Group: document.getElementById("zhVoice2Group"),
  btnPreviewZh2: document.getElementById("btnPreviewZh2"),
  normRate: document.getElementById("normRate"),
  slowRate: document.getElementById("slowRate"),
  slowerRate: document.getElementById("slowerRate"),
  valNormRate: document.getElementById("valNormRate"),
  valSlowRate: document.getElementById("valSlowRate"),
  valSlowerRate: document.getElementById("valSlowerRate"),
  introMode: document.getElementById("introMode"),
  btnPreviewChime: document.getElementById("btnPreviewChime"),
  pauseMode: document.getElementById("pauseMode"),
  stepPause: document.getElementById("stepPause"),
  lblStepPauseInput: document.getElementById("lblStepPauseInput"),
  dynamicMultiplier: document.getElementById("dynamicMultiplier"),
  dynamicMultGroup: document.getElementById("dynamicMultGroup"),
  sentencePause: document.getElementById("sentencePause"),
  splitSize: document.getElementById("splitSize"),
  filenameInput: document.getElementById("filenameInput"),
  mp4Mode: document.getElementById("mp4Mode"),
  exportLrc: document.getElementById("exportLrc"),
  estDurationBadge: document.getElementById("estDurationBadge"),
  btnLoadSample: document.getElementById("btnLoadSample"),
  btnClear: document.getElementById("btnClear"),
  txtFileInput: document.getElementById("txtFileInput"),
  btnPreviewVi: document.getElementById("btnPreviewVi"),
  btnGenerate: document.getElementById("btnGenerate"),
  btnCancel: document.getElementById("btnCancel"),
  progressBox: document.getElementById("progressBox"),
  progressText: document.getElementById("progressText"),
  progressPercent: document.getElementById("progressPercent"),
  progressFill: document.getElementById("progressFill"),
  progressElapsed: document.getElementById("progressElapsed"),
  resultBox: document.getElementById("resultBox"),
  resultTitle: document.getElementById("resultTitle"),
  resultStats: document.getElementById("resultStats"),
  btnDownloadZip: document.getElementById("btnDownloadZip"),
  playerModeSwitch: document.getElementById("playerModeSwitch"),
  btnModeVideo: document.getElementById("btnModeVideo"),
  btnModeAudio: document.getElementById("btnModeAudio"),
  btnCopyYtTimestamps: document.getElementById("btnCopyYtTimestamps"),
  btnCloseResult: document.getElementById("btnCloseResult"),
  karaokeStep: document.getElementById("karaokeStep"),
  karaokeZh: document.getElementById("karaokeZh"),
  karaokePy: document.getElementById("karaokePy"),
  karaokeVi: document.getElementById("karaokeVi"),
  karaokeStage: document.getElementById("karaokeStage"),
  resultVideo: document.getElementById("resultVideo"),
  resultAudio: document.getElementById("resultAudio"),
  partsList: document.getElementById("partsList"),
  savedPath: document.getElementById("savedPath"),
  recentList: document.getElementById("recentList"),
  recentCountBadge: document.getElementById("recentCountBadge"),
  previewAudio: document.getElementById("previewAudio"),
};

let presetsCatalog = [];
let voiceCatalog = {
  local_vi: [],
  local_zh: [],
  online_vi: [],
  online_zh: [],
  gpu_available: false,
};
let currentSteps = [];
let currentPairs = [];
let activeTimeline = [];
let activeJobId = null;
let parseDebounce = null;
let currentProjectId = "";
let currentTheaterUrls = { mp4: "", mp3: "" };

function fmtYtTimestamp(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function updateEstimatedDuration() {
  if (!els.estDurationBadge) return;
  if (!currentPairs.length || !currentSteps.length) {
    els.estDurationBadge.textContent = "⏱️ ~0 phút";
    return;
  }
  const normFactor = 1 / Math.max(0.35, 1 + (Number(els.normRate.value) || 0) / 100);
  const slowFactor = 1 / Math.max(0.25, 1 + (Number(els.slowRate.value) || 0) / 100);
  const slowerFactor = 1 / Math.max(0.22, 1 + (Number(els.slowerRate.value) || 0) / 100);
  const isDynamic = els.pauseMode.value === "dynamic";
  const basePause = Math.max(0, Number(els.stepPause.value) || 0);
  const dynMult = Math.max(0.5, Number(els.dynamicMultiplier.value) || 1.2);
  const sentPause = Math.max(0, Number(els.sentencePause.value) || 0);
  const introMode = els.introMode.value;
  const introSec =
    introMode === "chime_and_voice" ? 1.8 : introMode === "none" ? 0 : introMode === "chime" ? 0.7 : 1.2;

  let totalSec = 0;
  currentPairs.forEach((p, sIdx) => {
    totalSec += introSec;
    const viWords = Math.max(2, String(p.vi || "").trim().split(/\s+/).length);
    const zhChars = Math.max(2, String(p.zh || "").replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "").length);
    const baseViDur = Math.max(1.1, viWords * 0.34);
    const baseZhDur = Math.max(1.1, zhChars * 0.28);

    currentSteps.forEach((st, idx) => {
      let clipDur = baseViDur * normFactor;
      if (st.type === "zh_normal") clipDur = baseZhDur * normFactor;
      else if (st.type === "zh_slow") clipDur = baseZhDur * slowFactor;
      else if (st.type === "zh_slower") clipDur = baseZhDur * slowerFactor;
      totalSec += clipDur;

      if (idx < currentSteps.length - 1) {
        if (st.pause_sec !== null && st.pause_sec !== undefined && st.pause_sec !== "") {
          totalSec += Math.max(0, Number(st.pause_sec) || 0);
        } else if (isDynamic) {
          totalSec += Math.max(basePause, clipDur * dynMult);
        } else {
          totalSec += basePause;
        }
      }
    });
    if (sIdx < currentPairs.length - 1) totalSec += sentPause;
    else totalSec += 1.0;
  });

  els.estDurationBadge.textContent = `⏱️ Ước tính ~${fmtDuration(totalSec)}`;
}

function fmtRate(v) {
  const n = Number(v) || 0;
  return (n >= 0 ? "+" : "") + n + "%";
}

function fmtDuration(sec) {
  const total = Math.round(Number(sec) || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}g ${String(m).padStart(2, "0")}p ${String(s).padStart(2, "0")}s`;
  return `${m} phút ${String(s).padStart(2, "0")} giây`;
}

function fmtBytes(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${((Number(bytes) || 0) / 1024).toFixed(1)} KB`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getRateForStep(type) {
  if (type === "zh_slow") return fmtRate(els.slowRate.value);
  if (type === "zh_slower") return fmtRate(els.slowerRate.value);
  return fmtRate(els.normRate.value);
}

// --- Lưu nháp tự động (Tính năng 7) ---
function populateVoiceSelectsForEngine(engine, desiredVi, desiredZh1, desiredZh2) {
  const isLocal = engine === "local_gpu" && voiceCatalog.gpu_available;
  const viList = isLocal ? voiceCatalog.local_vi : voiceCatalog.online_vi;
  const zhList = isLocal ? voiceCatalog.local_zh : voiceCatalog.online_zh;

  const curVi = desiredVi || els.viVoice.value;
  const curZh1 = desiredZh1 || els.zhVoice.value;
  const curZh2 = desiredZh2 || els.zhVoice2.value;

  els.viVoice.innerHTML = viList
    .map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.label)}</option>`)
    .join("");
  const zhHtml = zhList
    .map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.label)}</option>`)
    .join("");
  els.zhVoice.innerHTML = zhHtml;
  els.zhVoice2.innerHTML = zhHtml;

  if (viList.some((v) => v.id === curVi)) els.viVoice.value = curVi;
  else if (viList.length) els.viVoice.value = viList[0].id;

  if (zhList.some((v) => v.id === curZh1)) els.zhVoice.value = curZh1;
  else if (zhList.length) els.zhVoice.value = zhList[0].id;

  if (zhList.some((v) => v.id === curZh2)) els.zhVoice2.value = curZh2;
  else if (zhList.length > 1) els.zhVoice2.value = zhList[4]?.id || zhList[1].id;
}

function gatherSettings() {
  return {
    tts_engine: els.ttsEngine ? els.ttsEngine.value : "local_gpu",
    vi_voice: els.viVoice.value,
    zh_voice_mode: els.zhVoiceMode.value,
    zh_voice: els.zhVoice.value,
    zh_voice_2: els.zhVoice2.value,
    vi_rate: Number(els.normRate.value),
    zh_normal_rate: Number(els.normRate.value),
    zh_slow_rate: Number(els.slowRate.value),
    zh_slower_rate: Number(els.slowerRate.value),
    intro_mode: els.introMode.value,
    pause_mode: els.pauseMode.value,
    step_pause_sec: Number(els.stepPause.value),
    dynamic_multiplier: Number(els.dynamicMultiplier.value),
    sentence_pause_sec: Number(els.sentencePause.value),
    split_size: Number(els.splitSize.value),
    mp4_mode: els.mp4Mode ? els.mp4Mode.value : "slides",
    export_lrc: els.exportLrc.checked,
    filename: els.filenameInput.value,
    preset_id: els.presetSelect.value,
    steps: currentSteps,
  };
}

function applySettings(s) {
  if (!s) return;
  if (els.ttsEngine) {
    if (s.tts_engine && (s.tts_engine !== "local_gpu" || voiceCatalog.gpu_available)) {
      els.ttsEngine.value = s.tts_engine;
    } else if (voiceCatalog.gpu_available) {
      els.ttsEngine.value = "local_gpu";
    }
    populateVoiceSelectsForEngine(els.ttsEngine.value, s.vi_voice, s.zh_voice, s.zh_voice_2);
  }
  if (s.zh_voice_mode) els.zhVoiceMode.value = s.zh_voice_mode;
  if (s.vi_rate !== undefined) els.normRate.value = s.vi_rate;
  if (s.zh_slow_rate !== undefined) els.slowRate.value = s.zh_slow_rate;
  if (s.zh_slower_rate !== undefined) els.slowerRate.value = s.zh_slower_rate;
  if (s.intro_mode) els.introMode.value = s.intro_mode;
  if (s.pause_mode) els.pauseMode.value = s.pause_mode;
  if (s.step_pause_sec !== undefined) els.stepPause.value = s.step_pause_sec;
  if (s.dynamic_multiplier !== undefined) els.dynamicMultiplier.value = s.dynamic_multiplier;
  if (s.sentence_pause_sec !== undefined) els.sentencePause.value = s.sentence_pause_sec;
  if (s.split_size !== undefined) els.splitSize.value = String(s.split_size);
  if (s.mp4_mode && els.mp4Mode) els.mp4Mode.value = s.mp4_mode;
  if (s.export_lrc !== undefined) els.exportLrc.checked = Boolean(s.export_lrc);
  if (s.filename !== undefined) els.filenameInput.value = s.filename;
  if (Array.isArray(s.steps) && s.steps.length) {
    currentSteps = s.steps.map((x) => ({ type: x.type, pause_sec: x.pause_sec ?? null }));
  }
  if (s.preset_id && els.presetSelect.querySelector(`option[value="${s.preset_id}"]`)) {
    els.presetSelect.value = s.preset_id;
  }
  syncVisibilityAndLabels();
}

function saveDraft() {
  try {
    const draft = {
      text: els.dialogueInput.value,
      pairs: currentPairs,
      settings: gatherSettings(),
      savedAt: Date.now(),
    };
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    const now = new Date();
    els.draftStatus.textContent = `Đã tự lưu nháp ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  } catch (_e) {}
}

function syncPairsBackToTextarea() {
  els.dialogueInput.value = currentPairs.map((p) => `${p.vi}\n${p.zh}`).join("\n");
  els.pairCountBadge.textContent = `${currentPairs.length} cặp câu`;
  els.tableCount.textContent = String(currentPairs.length);
  saveDraft();
}

// --- Kịch bản đọc & UI động ---
function syncVisibilityAndLabels() {
  els.valNormRate.textContent = fmtRate(els.normRate.value);
  els.valSlowRate.textContent = fmtRate(els.slowRate.value);
  els.valSlowerRate.textContent = fmtRate(els.slowerRate.value);

  const isMultiVoice = els.zhVoiceMode.value !== "single";
  els.zhVoice2Group.classList.toggle("hidden", !isMultiVoice);

  const isDynamic = els.pauseMode.value === "dynamic";
  els.dynamicMultGroup.classList.toggle("hidden", !isDynamic);
  els.lblStepPauseInput.textContent = isDynamic ? "Nghỉ tối thiểu (s)" : "Nghỉ giữa bước (s)";

  if (els.btnGenerate && els.mp4Mode) {
    els.btnGenerate.textContent =
      els.mp4Mode.value !== "none"
        ? "🚀 Xuất MP3 + Video .MP4 (YouTube)"
        : "🚀 Xuất MP3 & Phụ đề LRC";
  }

  renderPipeline();
  updateEstimatedDuration();
}

function renderPipeline() {
  const parts = [];
  const introBadge = INTRO_LABELS[els.introMode.value];
  if (introBadge) {
    parts.push(`<span class="intro-chip">${escapeHtml(introBadge)}</span>`);
  }

  const isDynamic = els.pauseMode.value === "dynamic";
  const basePauseLabel = isDynamic
    ? `${els.dynamicMultiplier.value}x (≥${els.stepPause.value}s)`
    : `${els.stepPause.value}s`;

  currentSteps.forEach((step, idx) => {
    const label = STEP_LABELS[step.type] || step.type;
    const rateTxt = getRateForStep(step.type);
    parts.push(`
      <span class="step-chip ${step.type}">
        <span>${idx + 1}. ${escapeHtml(label)} (${rateTxt})</span>
        <span class="chip-actions">
          ${idx > 0 ? `<button type="button" class="chip-btn" title="Đẩy sang trái" onclick="moveStep(${idx}, -1)">←</button>` : ""}
          ${idx < currentSteps.length - 1 ? `<button type="button" class="chip-btn" title="Đẩy sang phải" onclick="moveStep(${idx}, 1)">→</button>` : ""}
          ${currentSteps.length > 1 ? `<button type="button" class="chip-btn" title="Xóa bước này" onclick="removeStep(${idx})">×</button>` : ""}
        </span>
      </span>
    `);

    if (idx < currentSteps.length - 1) {
      const hasCustom = step.pause_sec !== null && step.pause_sec !== undefined && step.pause_sec !== "";
      const pTxt = hasCustom ? `${step.pause_sec}s (riêng)` : basePauseLabel;
      parts.push(
        `<span class="pause-chip ${hasCustom ? "custom-pause" : ""}" title="Bấm để đặt số giây nghỉ riêng sau bước ${idx + 1}" onclick="editStepPause(${idx})">${escapeHtml(pTxt)}</span>`
      );
    }
  });

  parts.push(`<span class="pause-chip sentence-gap">Nghỉ ${els.sentencePause.value}s sang câu kế ➔</span>`);
  els.pipelineFlow.innerHTML = parts.join("");

  const foundPreset = presetsCatalog.find((p) => p.id === els.presetSelect.value);
  els.presetDesc.textContent = foundPreset
    ? `${foundPreset.description} • (Bấm vào từng viên thời gian nghỉ để đặt giây nghỉ riêng nếu muốn)`
    : "Kịch bản tùy chỉnh • (Bấm vào từng viên thời gian nghỉ để đặt giây nghỉ riêng cho bước đó)";
}

window.moveStep = function (idx, delta) {
  const target = idx + delta;
  if (target < 0 || target >= currentSteps.length) return;
  const tmp = currentSteps[idx];
  currentSteps[idx] = currentSteps[target];
  currentSteps[target] = tmp;
  els.presetSelect.value = "custom";
  renderPipeline();
  saveDraft();
};

window.removeStep = function (idx) {
  if (currentSteps.length <= 1) return;
  currentSteps.splice(idx, 1);
  els.presetSelect.value = "custom";
  renderPipeline();
  saveDraft();
};

window.editStepPause = function (idx) {
  const cur = currentSteps[idx].pause_sec;
  const input = prompt(
    `Đặt thời gian nghỉ riêng (giây) ngay sau Bước ${idx + 1}.\nĐể trống nếu muốn dùng thời gian nghỉ chung của bài:`,
    cur !== null && cur !== undefined ? String(cur) : ""
  );
  if (input === null) return;
  const trimmed = input.trim();
  if (!trimmed) {
    currentSteps[idx].pause_sec = null;
  } else {
    const val = Number(trimmed);
    if (!Number.isNaN(val) && val >= 0 && val <= 30) {
      currentSteps[idx].pause_sec = val;
    }
  }
  renderPipeline();
  saveDraft();
};

// --- Bảng cặp câu & Sửa trực tiếp tại chỗ ---
function renderPairsTable() {
  els.pairCountBadge.textContent = `${currentPairs.length} cặp câu`;
  els.tableCount.textContent = String(currentPairs.length);
  updateEstimatedDuration();

  if (!currentPairs.length) {
    els.pairsTableBody.innerHTML = `<tr><td colspan="4" class="empty-cell">Chưa có dữ liệu. Hãy dán văn bản, nhập file .txt hoặc bấm "Chèn mẫu".</td></tr>`;
    return;
  }

  const q = (els.pairFilterInput?.value || "").trim().toLowerCase();
  const indexedRows = currentPairs
    .map((p, idx) => ({ p, idx }))
    .filter(({ p, idx }) => {
      if (!q) return true;
      return (
        String(idx + 1) === q ||
        String(p.vi || "").toLowerCase().includes(q) ||
        String(p.zh || "").toLowerCase().includes(q) ||
        String(p.pinyin || "").toLowerCase().includes(q)
      );
    });

  if (!indexedRows.length) {
    els.pairsTableBody.innerHTML = `<tr><td colspan="4" class="empty-cell">Không tìm thấy câu nào khớp từ khóa "${escapeHtml(q)}".</td></tr>`;
    return;
  }

  els.pairsTableBody.innerHTML = indexedRows
    .map(
      ({ p, idx }) => `
      <tr>
        <td><strong>${idx + 1}</strong></td>
        <td>
          <div class="editable-text" contenteditable="true" data-idx="${idx}" data-field="vi">${escapeHtml(p.vi)}</div>
        </td>
        <td>
          <div class="editable-text zh-text-edit" contenteditable="true" data-idx="${idx}" data-field="zh">${escapeHtml(p.zh)}</div>
          <div class="editable-text pinyin-line" contenteditable="true" data-idx="${idx}" data-field="pinyin" id="pinyin-${idx}" title="Bấm để sửa phiên âm Pinyin nếu cần">${escapeHtml(p.pinyin || "")}</div>
        </td>
        <td>
          <div class="row-actions">
            <button type="button" class="mini-speak-btn" title="Nghe Tiếng Việt" onclick="previewPairLine(${idx}, 'vi')">VN</button>
            <button type="button" class="mini-speak-btn" title="Nghe Tiếng Trung" onclick="previewPairLine(${idx}, 'zh')">中</button>
            <button type="button" class="mini-speak-btn mini-del-btn" title="Xóa câu này" onclick="deletePairRow(${idx})">✕</button>
          </div>
        </td>
      </tr>`
    )
    .join("");

  // Gắn sự kiện sửa trực tiếp trên từng ô
  els.pairsTableBody.querySelectorAll(".editable-text").forEach((cell) => {
    cell.addEventListener("blur", async () => {
      const idx = Number(cell.getAttribute("data-idx"));
      const field = cell.getAttribute("data-field");
      const newVal = cell.innerText.replace(/\s+/g, " ").trim();
      if (!currentPairs[idx] || currentPairs[idx][field] === newVal) return;

      currentPairs[idx][field] = newVal;
      if (field === "zh") {
        try {
          const r = await fetch("/api/pinyin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ zh: newVal }),
          });
          const d = await r.json();
          currentPairs[idx].pinyin = d.pinyin || "";
          const pyEl = document.getElementById(`pinyin-${idx}`);
          if (pyEl) pyEl.textContent = currentPairs[idx].pinyin;
        } catch (_e) {}
      }
      syncPairsBackToTextarea();
    });

    cell.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        cell.blur();
      }
    });
  });
}

window.deletePairRow = function (idx) {
  currentPairs.splice(idx, 1);
  currentPairs.forEach((p, i) => (p.index = i + 1));
  renderPairsTable();
  syncPairsBackToTextarea();
};

async function parseNow(saveToDraft = true) {
  const text = els.dialogueInput.value;
  const res = await fetch("/api/parse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const data = await res.json();
  currentPairs = data.pairs || [];

  if (data.warnings && data.warnings.length) {
    els.warningsBox.classList.remove("hidden");
    els.warningsBox.innerHTML = data.warnings.map((w) => `<div>⚠️ ${escapeHtml(w)}</div>`).join("");
  } else {
    els.warningsBox.classList.add("hidden");
    els.warningsBox.innerHTML = "";
  }

  renderPairsTable();
  if (saveToDraft) saveDraft();
}

// --- Cấu hình ban đầu & Bộ bài học (Projects) ---
function renderProjectsSelect(projects) {
  const opts = [`<option value="">-- Bộ bài học đã lưu (${projects.length}) --</option>`];
  projects.forEach((p) => {
    opts.push(
      `<option value="${escapeHtml(p.id)}" ${p.id === currentProjectId ? "selected" : ""}>${escapeHtml(p.name)} (${p.sentence_count} câu)</option>`
    );
  });
  els.projectSelect.innerHTML = opts.join("");
}

async function loadConfig(isInitial = false) {
  const res = await fetch("/api/config");
  const data = await res.json();

  if (isInitial) {
    const gpu = data.gpu_status || {};
    voiceCatalog = {
      local_vi: data.local_vi_voices || [],
      local_zh: data.local_zh_voices || [],
      online_vi: data.vi_voices || [],
      online_zh: data.zh_voices || [],
      gpu_available: Boolean(gpu.available),
    };

    if (els.gpuStatusBadge) {
      if (gpu.available && gpu.cuda) {
        els.gpuStatusBadge.textContent = `🟢 ${gpu.gpu_name} (${gpu.vram_gb}GB VRAM)`;
        els.gpuStatusBadge.className = "v-badge v-badge-green";
      } else if (gpu.available) {
        els.gpuStatusBadge.textContent = "🟡 Local TTS (CPU)";
        els.gpuStatusBadge.className = "v-badge v-badge-gold";
      } else {
        els.gpuStatusBadge.textContent = "☁️ Chế độ Online";
        els.gpuStatusBadge.className = "v-badge v-badge-muted";
        if (els.ttsEngine) els.ttsEngine.value = "edge_online";
      }
    }

    if (els.ttsEngine) {
      els.ttsEngine.value = data.defaults.tts_engine || (voiceCatalog.gpu_available ? "local_gpu" : "edge_online");
    }
    populateVoiceSelectsForEngine(
      els.ttsEngine ? els.ttsEngine.value : "edge_online",
      data.defaults.vi_voice,
      data.defaults.zh_voice,
      data.defaults.zh_voice_2
    );

    presetsCatalog = data.presets || [];
    els.presetSelect.innerHTML =
      presetsCatalog.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("") +
      `<option value="custom">⚙️ Kịch bản tùy chỉnh</option>`;

    currentSteps = (data.defaults.steps || []).map((s) => ({ ...s }));

    // Khôi phục bản nháp từ localStorage nếu có
    const rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (rawDraft) {
      try {
        const draft = JSON.parse(rawDraft);
        if (draft.settings) applySettings(draft.settings);
        if (Array.isArray(draft.pairs) && draft.pairs.length) {
          currentPairs = draft.pairs;
          els.dialogueInput.value = draft.text || currentPairs.map((p) => `${p.vi}\n${p.zh}`).join("\n");
          renderPairsTable();
        } else if (draft.text) {
          els.dialogueInput.value = draft.text;
          await parseNow(false);
        }
      } catch (_e) {}
    }
    syncVisibilityAndLabels();
  }

  renderProjectsSelect(data.projects || []);
  renderRecentFiles(data.recent_files || []);
}

// --- Nghe thử & Shared Neural TTS Cache ---
const neuralAudioCache = new Map();

async function playPreview(text, voice, rate) {
  const clean = String(text || "").trim();
  if (!clean) return;
  const ttsEngine = els.ttsEngine ? els.ttsEngine.value : "local_gpu";
  const key = `${ttsEngine}|${voice}|${Number(rate)}|${clean}`;
  if (neuralAudioCache.has(key)) {
    els.previewAudio.src = neuralAudioCache.get(key);
    els.previewAudio.play().catch(() => {});
    return;
  }
  const res = await fetch("/api/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: clean, voice, rate: Number(rate), tts_engine: ttsEngine }),
  });
  if (!res.ok) {
    throw new Error("Không thể tạo âm thanh nghe thử.");
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  neuralAudioCache.set(key, blobUrl);
  els.previewAudio.src = blobUrl;
  await els.previewAudio.play().catch(() => {});
}

// Cho phép module Ôn Từ Vựng gọi trực tiếp giọng AI Neural đang chọn
window.speakNeuralChinese = async function (text, ratePercent = 0) {
  const voice = els.zhVoice?.value || "zh-CN-XiaoxiaoNeural";
  await playPreview(text, voice, ratePercent);
};

// Chuyển đổi qua lại giữa Phòng Thu MP3 và Ôn Từ Vựng
window.switchWorkspace = function (ws) {
  const isVocab = ws === "vocab";
  document.getElementById("viewVoiceStudio")?.classList.toggle("hidden", isVocab);
  document.getElementById("viewVocabStudio")?.classList.toggle("hidden", !isVocab);
  document.getElementById("wsTabVoice")?.classList.toggle("active", !isVocab);
  document.getElementById("wsTabVocab")?.classList.toggle("active", isVocab);
  document.getElementById("sidebarToggleBtn")?.classList.toggle("hidden", !isVocab);
  localStorage.setItem("cn_voice_active_ws", ws);
};

// Nhận danh sách từ vựng / câu ví dụ từ HanziLet Pro đẩy sang Phòng Thu MP3
window.importPairsToVoiceStudio = async function (pairsList, suggestedName) {
  if (!Array.isArray(pairsList) || !pairsList.length) return;
  const textLines = [];
  pairsList.forEach((item) => {
    if (item.vi && item.zh) {
      textLines.push(item.vi.trim());
      textLines.push(item.zh.trim());
    }
  });
  els.dialogueInput.value = textLines.join("\n");
  if (suggestedName) {
    els.filenameInput.value = suggestedName;
  }
  await parseNow(true);
  window.switchWorkspace("voice");
  window.scrollTo({ top: 0, behavior: "smooth" });
};

window.previewPairLine = function (idx, lang) {
  const item = currentPairs[idx];
  if (!item) return;
  if (lang === "vi") {
    playPreview(item.vi, els.viVoice.value, els.normRate.value);
  } else {
    const v =
      els.zhVoiceMode.value === "alternate_sentence" && (idx + 1) % 2 === 0
        ? els.zhVoice2.value
        : els.zhVoice.value;
    playPreview(item.zh, v, els.normRate.value);
  }
};

// --- Tạo MP3 + LRC + ZIP & Karaoke Player ---
async function startGeneration() {
  if (!currentPairs.length && els.dialogueInput.value.trim()) {
    await parseNow();
  }
  if (!currentPairs.length) {
    alert("Vui lòng nhập ít nhất 1 cặp câu Tiếng Việt - Tiếng Trung.");
    return;
  }

  els.btnGenerate.disabled = true;
  els.btnCancel.classList.remove("hidden");
  els.progressBox.classList.remove("hidden");
  els.resultBox.classList.add("hidden");
  els.progressFill.style.width = "2%";
  els.progressPercent.textContent = "0%";
  els.progressText.textContent = "Đang gửi yêu cầu tạo MP3 & LRC...";

  const payload = {
    ...gatherSettings(),
    pairs: currentPairs,
    text: els.dialogueInput.value,
  };

  try {
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Không thể khởi tạo tiến trình.");
    activeJobId = data.job_id;
    pollJob();
  } catch (err) {
    els.btnGenerate.disabled = false;
    els.btnCancel.classList.add("hidden");
    els.progressText.textContent = `Lỗi: ${err.message}`;
  }
}

async function pollJob() {
  if (!activeJobId) return;
  try {
    const res = await fetch(`/api/jobs/${activeJobId}`);
    const job = await res.json();

    els.progressFill.style.width = `${job.percent || 0}%`;
    els.progressPercent.textContent = `${job.percent || 0}%`;
    els.progressText.textContent = job.message || "";
    els.progressElapsed.textContent = `Thời gian chạy: ${job.elapsed_sec || 0}s`;

    if (job.status === "running") {
      setTimeout(pollJob, 450);
      return;
    }

    els.btnGenerate.disabled = false;
    els.btnCancel.classList.add("hidden");
    activeJobId = null;

    if (job.status === "completed" && job.result) {
      displayBundleResult(job.result);
      loadConfig(false);
    } else if (job.status === "failed") {
      alert(`Xuất MP3 thất bại: ${job.error || job.message}`);
    }
  } catch (_e) {
    setTimeout(pollJob, 800);
  }
}

function syncTheaterButtons(activeMode) {
  const hasBoth = Boolean(currentTheaterUrls.mp4 && currentTheaterUrls.mp3);
  els.playerModeSwitch?.classList.toggle("hidden", !hasBoth);
  if (els.btnModeVideo && els.btnModeAudio) {
    const isVid = activeMode === "video";
    els.btnModeVideo.className = isVid ? "btn btn-xs btn-primary" : "btn btn-xs btn-outline";
    els.btnModeAudio.className = !isVid ? "btn btn-xs btn-primary" : "btn btn-xs btn-outline";
  }
  const hasChapters = Array.isArray(activeTimeline) && activeTimeline.length > 0;
  els.btnCopyYtTimestamps?.classList.toggle("hidden", !hasChapters);
}

function scrollResultIntoView() {
  setTimeout(() => {
    els.resultBox?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, 60);
}

function displayBundleResult(r) {
  els.resultBox.classList.remove("hidden");
  els.resultTitle.textContent =
    r.part_count > 1
      ? `Đã tạo thành công ${r.part_count} phần (${r.sentence_count} câu)!`
      : `Đã tạo thành công bài học (${r.sentence_count} câu)!`;
  els.resultStats.textContent = `Tổng thời lượng: ${fmtDuration(r.duration_seconds)} • Tổng dung lượng Audio: ${fmtBytes(r.total_bytes)}`;

  if (r.has_zip && r.zip_download_url) {
    els.btnDownloadZip.classList.remove("hidden");
    els.btnDownloadZip.href = r.zip_download_url;
  } else {
    els.btnDownloadZip.classList.add("hidden");
  }

  window._latestParts = r.parts || [];
  renderPartsList(0);
  if (window._latestParts.length > 0) {
    loadPartIntoPlayer(0, false);
  }
  els.savedPath.textContent = `Thư mục lưu trên máy: ${r.output_dir}`;
  scrollResultIntoView();
}

function renderPartsList(activeIdx) {
  const parts = window._latestParts || [];
  els.partsList.innerHTML = parts
    .map(
      (p, idx) => `
      <div class="part-item ${idx === activeIdx ? "active" : ""}">
        <div>
          <strong>${escapeHtml(p.has_mp4 ? p.mp4_filename : p.filename)}</strong>
          <div class="recent-item-meta">Câu ${p.start_index}–${p.end_index} • ${fmtDuration(p.duration_seconds)} • MP3: ${fmtBytes(p.total_bytes)}${p.has_mp4 ? ` • MP4: ${fmtBytes(p.mp4_bytes)}` : ""}</div>
        </div>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <button type="button" class="btn btn-xs btn-outline" onclick="loadPartIntoPlayer(${idx}, true)">▶ Xem/Nghe</button>
          ${p.has_mp4 ? `<a class="btn btn-xs btn-primary" href="${escapeHtml(p.mp4_download_url)}" download>🎬 Tải MP4</a>` : `<button type="button" class="btn btn-xs btn-outline" onclick="convertExistingToMp4('${escapeHtml(p.filename)}', this)">🎬 Tạo MP4</button>`}
          <a class="btn btn-xs btn-outline" href="${escapeHtml(p.download_url)}" download>MP3</a>
          ${p.has_lrc ? `<a class="btn btn-xs btn-success" href="${escapeHtml(p.lrc_download_url)}" download>LRC</a>` : ""}
        </div>
      </div>`
    )
    .join("");
}

function showVideoModePlayer(mp4StreamUrl, autoPlay) {
  if (!els.resultVideo) return;
  els.resultAudio.pause();
  els.resultAudio.classList.add("hidden");
  els.karaokeStage?.classList.add("hidden");
  els.resultVideo.classList.remove("hidden");
  els.resultVideo.src = `${mp4StreamUrl}?t=${Date.now()}`;
  syncTheaterButtons("video");
  if (autoPlay) els.resultVideo.play().catch(() => {});
}

function showAudioModePlayer(mp3StreamUrl, autoPlay) {
  if (els.resultVideo) {
    els.resultVideo.pause();
    els.resultVideo.classList.add("hidden");
  }
  els.resultAudio.classList.remove("hidden");
  els.karaokeStage?.classList.remove("hidden");
  els.resultAudio.src = `${mp3StreamUrl}?t=${Date.now()}`;
  syncTheaterButtons("audio");
  updateKaraokeAtTime(0);
  if (autoPlay) els.resultAudio.play().catch(() => {});
}

window.loadPartIntoPlayer = function (idx, autoPlay) {
  const parts = window._latestParts || [];
  const p = parts[idx];
  if (!p) return;
  renderPartsList(idx);
  activeTimeline = p.timeline || [];
  currentTheaterUrls = {
    mp4: p.has_mp4 ? p.mp4_stream_url : "",
    mp3: p.stream_url || "",
  };
  if (p.has_mp4 && p.mp4_stream_url) {
    showVideoModePlayer(p.mp4_stream_url, autoPlay);
  } else {
    showAudioModePlayer(p.stream_url, autoPlay);
  }
};

function updateKaraokeAtTime(currentSec) {
  if (!activeTimeline || !activeTimeline.length) {
    els.karaokeStep.textContent = "Đang phát MP3";
    els.karaokeZh.textContent = "Chưa có dữ liệu đồng bộ LRC cho file này";
    els.karaokePy.textContent = "";
    els.karaokeVi.textContent = "";
    return;
  }

  let cur = activeTimeline[0];
  for (let i = 0; i < activeTimeline.length; i++) {
    if (currentSec + 0.08 >= activeTimeline[i].time_sec) {
      cur = activeTimeline[i];
    } else {
      break;
    }
  }

  if (cur.raw_lyric) {
    // Tải từ file .lrc gần đây
    els.karaokeStep.textContent = "Phụ đề LRC đồng bộ";
    els.karaokeZh.textContent = cur.raw_lyric;
    els.karaokePy.textContent = "";
    els.karaokeVi.textContent = "";
  } else {
    els.karaokeStep.textContent = `Câu #${cur.sentence_index} • ${cur.step_label}`;
    els.karaokeZh.textContent = cur.zh || "";
    els.karaokePy.textContent = cur.pinyin || "";
    els.karaokeVi.textContent = cur.vi || "";
  }
}

els.resultAudio.addEventListener("timeupdate", () => {
  updateKaraokeAtTime(els.resultAudio.currentTime);
});

els.resultAudio.addEventListener("seeked", () => {
  updateKaraokeAtTime(els.resultAudio.currentTime);
});

// --- Danh sách file gần đây & Chuyển đổi nhanh MP3 -> MP4 YouTube ---
function renderRecentFiles(files) {
  if (els.recentCountBadge) {
    els.recentCountBadge.textContent = `${files.length} file`;
  }
  if (!files.length) {
    els.recentList.innerHTML = `<div class="empty-cell" style="grid-column: 1 / -1;">Chưa có file nào được tạo.</div>`;
    return;
  }
  window._recentFiles = files;
  els.recentList.innerHTML = files
    .map(
      (f, idx) => `
      <div class="recent-item">
        <div style="min-width: 0; flex: 1;">
          <div class="recent-item-title">${escapeHtml(f.filename)}</div>
          <div class="recent-item-meta">${fmtDuration(f.duration_seconds)} • MP3: ${fmtBytes(f.total_bytes)}${f.has_mp4 ? ` • <strong style="color:var(--primary-text)">MP4 1080p: ${fmtBytes(f.mp4_bytes)}</strong>` : ""} • ${escapeHtml(f.created_at)}</div>
        </div>
        <div style="display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end; flex-shrink:0;">
          ${
            f.has_mp4
              ? `<button type="button" class="btn btn-xs btn-outline" onclick="playRecentVideoByIndex(${idx})">📺 Xem</button>
                 <a class="btn btn-xs btn-primary" href="${escapeHtml(f.mp4_download_url)}" download>🎬 MP4</a>`
              : `<button type="button" class="btn btn-xs btn-outline" title="Chuyển file MP3 này thành video MP4 1080p để đăng YouTube" onclick="convertExistingToMp4('${escapeHtml(f.filename)}', this)">🎬 Tạo MP4</button>`
          }
          <button type="button" class="btn btn-xs btn-outline" onclick="playRecentByIndex(${idx})">▶ Nghe</button>
          <a class="btn btn-xs btn-outline" href="${escapeHtml(f.download_url)}" download>MP3</a>
          ${f.has_lrc ? `<a class="btn btn-xs btn-success" href="${escapeHtml(f.lrc_download_url)}" download>LRC</a>` : ""}
        </div>
      </div>`
    )
    .join("");
}

async function loadTimelineForRecentFile(f) {
  if (!f || !f.has_lrc || !f.lrc_timeline_url) return [];
  try {
    const r = await fetch(f.lrc_timeline_url);
    const d = await r.json();
    return d.timeline || [];
  } catch (_e) {
    return [];
  }
}

window.convertExistingToMp4 = async function (mp3Filename, btnEl) {
  const mode = els.mp4Mode && els.mp4Mode.value !== "none" ? els.mp4Mode.value : "slides";
  const origTxt = btnEl ? btnEl.textContent : "";
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "⏳ Đang dựng MP4...";
  }
  try {
    const res = await fetch("/api/convert-mp4", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: mp3Filename,
        mode,
        title: els.filenameInput.value.trim() || mp3Filename.replace(/\.mp3$/i, "").replace(/_/g, " "),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Không thể tạo file MP4.");
    renderRecentFiles(data.recent_files || []);

    const matched = (data.recent_files || []).find((x) => x.filename === mp3Filename);
    activeTimeline = await loadTimelineForRecentFile(matched);
    currentTheaterUrls = {
      mp4: data.mp4_stream_url,
      mp3: matched ? matched.stream_url : "",
    };

    els.resultBox.classList.remove("hidden");
    els.resultTitle.textContent = `Đã xuất Video YouTube: ${data.mp4_filename}`;
    els.resultStats.textContent = `Độ phân giải: Full HD 1080p • Dung lượng MP4: ${fmtBytes(data.mp4_bytes)}`;
    els.partsList.innerHTML = `<div class="part-item active"><div><strong>${escapeHtml(data.mp4_filename)}</strong><div class="recent-item-meta">Video YouTube 1080p • ${fmtBytes(data.mp4_bytes)}</div></div><a class="btn btn-xs btn-primary" href="${escapeHtml(data.mp4_download_url)}" download>🎬 Tải Video .MP4</a></div>`;
    els.savedPath.textContent = `Đã lưu trực tiếp tại: ${data.mp4_full_path}`;
    showVideoModePlayer(data.mp4_stream_url, true);
    scrollResultIntoView();
  } catch (err) {
    alert(`Lỗi xuất MP4: ${err.message}`);
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = origTxt;
    }
  }
};

window.playRecentVideoByIndex = async function (idx) {
  const f = (window._recentFiles || [])[idx];
  if (!f || !f.has_mp4) return;
  activeTimeline = await loadTimelineForRecentFile(f);
  currentTheaterUrls = { mp4: f.mp4_stream_url, mp3: f.stream_url };
  els.resultBox.classList.remove("hidden");
  els.btnDownloadZip.classList.add("hidden");
  els.resultTitle.textContent = f.mp4_filename;
  els.resultStats.textContent = `Full HD 1080p • Thời lượng: ${fmtDuration(f.duration_seconds)} • Dung lượng MP4: ${fmtBytes(f.mp4_bytes)}`;
  els.partsList.innerHTML = `<div class="part-item active"><div><strong>${escapeHtml(f.mp4_filename)}</strong><div class="recent-item-meta">${fmtDuration(f.duration_seconds)} • MP4: ${fmtBytes(f.mp4_bytes)} • MP3: ${fmtBytes(f.total_bytes)}</div></div><div style="display:flex;gap:5px;"><a class="btn btn-xs btn-primary" href="${escapeHtml(f.mp4_download_url)}" download>🎬 Tải MP4</a><a class="btn btn-xs btn-outline" href="${escapeHtml(f.download_url)}" download>MP3</a></div></div>`;
  els.savedPath.textContent = `Đã lưu tại: ${f.full_path.replace(/\.mp3$/i, ".mp4")}`;
  showVideoModePlayer(f.mp4_stream_url, true);
  scrollResultIntoView();
};

window.playRecentByIndex = async function (idx) {
  const f = (window._recentFiles || [])[idx];
  if (!f) return;
  activeTimeline = await loadTimelineForRecentFile(f);
  currentTheaterUrls = { mp4: f.has_mp4 ? f.mp4_stream_url : "", mp3: f.stream_url };
  els.resultBox.classList.remove("hidden");
  els.btnDownloadZip.classList.add("hidden");
  els.resultTitle.textContent = f.filename;
  els.resultStats.textContent = `Thời lượng: ${fmtDuration(f.duration_seconds)} • Dung lượng: ${fmtBytes(f.total_bytes)}`;
  els.partsList.innerHTML = `<div class="part-item active"><div><strong>${escapeHtml(f.filename)}</strong><div class="recent-item-meta">${fmtDuration(f.duration_seconds)} • MP3: ${fmtBytes(f.total_bytes)}</div></div><div style="display:flex;gap:5px;">${f.has_mp4 ? `<a class="btn btn-xs btn-primary" href="${escapeHtml(f.mp4_download_url)}" download>🎬 Tải MP4</a>` : ""}<a class="btn btn-xs btn-outline" href="${escapeHtml(f.download_url)}" download>MP3</a>${f.has_lrc ? `<a class="btn btn-xs btn-success" href="${escapeHtml(f.lrc_download_url)}" download>LRC</a>` : ""}</div></div>`;
  els.savedPath.textContent = `Đã lưu tại: ${f.full_path}`;
  showAudioModePlayer(f.stream_url, true);
  scrollResultIntoView();
};

// --- Sự kiện ---
els.dialogueInput.addEventListener("input", () => {
  clearTimeout(parseDebounce);
  parseDebounce = setTimeout(() => parseNow(true), 250);
});

els.presetSelect.addEventListener("change", () => {
  const found = presetsCatalog.find((p) => p.id === els.presetSelect.value);
  if (found) {
    currentSteps = found.steps.map((s) => ({ ...s }));
    renderPipeline();
    saveDraft();
  }
});

els.btnAddStep.addEventListener("click", () => {
  currentSteps.push({ type: els.addStepType.value, pause_sec: null });
  els.presetSelect.value = "custom";
  renderPipeline();
  saveDraft();
});

els.btnResetSteps.addEventListener("click", () => {
  if (presetsCatalog.length) {
    els.presetSelect.value = presetsCatalog[0].id;
    currentSteps = presetsCatalog[0].steps.map((s) => ({ ...s }));
    renderPipeline();
    saveDraft();
  }
});

els.btnAddRow.addEventListener("click", () => {
  currentPairs.push({
    index: currentPairs.length + 1,
    vi: "Nhập câu tiếng Việt mới...",
    zh: "输入新的中文句子。",
    pinyin: "shū rù xīn de zhōng wén jù zi.",
  });
  renderPairsTable();
  syncPairsBackToTextarea();
});

els.btnSendToVocab?.addEventListener("click", () => {
  if (!currentPairs.length) {
    alert("Danh sách câu đang trống. Hãy nhập các cặp câu trước khi tạo bộ thẻ ôn tập.");
    return;
  }
  if (typeof window.openDeckCreatorFromDialogue === "function") {
    const suggested = els.filenameInput.value.trim() || `Hội thoại (${currentPairs.length} câu)`;
    window.openDeckCreatorFromDialogue(currentPairs, suggested);
  }
});

document.getElementById("wsTabVoice")?.addEventListener("click", () => window.switchWorkspace("voice"));
document.getElementById("wsTabVocab")?.addEventListener("click", () => window.switchWorkspace("vocab"));
document.getElementById("brandLogo")?.addEventListener("click", () => window.switchWorkspace("voice"));

els.ttsEngine?.addEventListener("change", () => {
  populateVoiceSelectsForEngine(els.ttsEngine.value);
  saveDraft();
});

[
  els.viVoice,
  els.zhVoiceMode,
  els.zhVoice,
  els.zhVoice2,
  els.normRate,
  els.slowRate,
  els.slowerRate,
  els.introMode,
  els.pauseMode,
  els.stepPause,
  els.dynamicMultiplier,
  els.sentencePause,
  els.splitSize,
  els.mp4Mode,
  els.exportLrc,
  els.filenameInput,
].forEach((el) => {
  if (!el) return;
  el.addEventListener("input", () => {
    syncVisibilityAndLabels();
    saveDraft();
  });
  el.addEventListener("change", () => {
    syncVisibilityAndLabels();
    saveDraft();
  });
});

els.btnLoadSample.addEventListener("click", () => {
  els.dialogueInput.value = SAMPLE_TEXT;
  parseNow(true);
});

els.btnClear.addEventListener("click", () => {
  if (currentPairs.length > 5 && !confirm("Bạn có chắc muốn xóa trắng danh sách câu hiện tại?")) return;
  els.dialogueInput.value = "";
  currentPairs = [];
  renderPairsTable();
  saveDraft();
});

els.txtFileInput.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  els.dialogueInput.value = await file.text();
  if (!els.filenameInput.value.trim()) {
    els.filenameInput.value = file.name.replace(/\.[^.]+$/, "");
  }
  await parseNow(true);
  e.target.value = "";
});

// Quản lý Projects (Lưu / Mở / Xóa bài học)
els.btnSaveProject.addEventListener("click", async () => {
  const defaultName = els.filenameInput.value.trim() || `Bài học ${currentPairs.length} câu`;
  const name = prompt("Nhập tên bộ bài học để lưu lâu dài trên máy:", defaultName);
  if (!name || !name.trim()) return;

  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: currentProjectId || undefined,
      name: name.trim(),
      text: els.dialogueInput.value,
      pairs: currentPairs,
      settings: gatherSettings(),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Không thể lưu bài học.");
    return;
  }
  currentProjectId = data.project.id;
  if (!els.filenameInput.value.trim()) els.filenameInput.value = currentProjectId;
  renderProjectsSelect(data.projects || []);
  els.draftStatus.textContent = `Đã lưu bài "${data.project.name}"`;
});

els.projectSelect.addEventListener("change", async () => {
  const pid = els.projectSelect.value;
  if (!pid) {
    currentProjectId = "";
    return;
  }
  const res = await fetch(`/api/projects/${encodeURIComponent(pid)}`);
  if (!res.ok) return;
  const doc = await res.json();
  currentProjectId = doc.id;
  els.dialogueInput.value = doc.text || "";
  currentPairs = doc.pairs || [];
  applySettings(doc.settings || {});
  renderPairsTable();
  saveDraft();
});

els.btnDeleteProject.addEventListener("click", async () => {
  const pid = els.projectSelect.value;
  if (!pid) {
    alert("Hãy chọn một bài học trong danh sách để xóa.");
    return;
  }
  if (!confirm("Xóa bài học đã lưu này khỏi danh sách?")) return;
  const res = await fetch(`/api/projects/${encodeURIComponent(pid)}`, { method: "DELETE" });
  const data = await res.json();
  currentProjectId = "";
  renderProjectsSelect(data.projects || []);
});

// Nghe thử giọng & chuông
els.btnPreviewVi.addEventListener("click", () => {
  const sample = currentPairs.length
    ? currentPairs[0].vi
    : "Gần đây tôi ngủ không ngon, sáng nào cũng dậy muộn.";
  playPreview(sample, els.viVoice.value, els.normRate.value);
});

els.btnPreviewZh2.addEventListener("click", () => {
  const sample = currentPairs.length
    ? currentPairs[0].zh
    : "最近我睡不好觉,每天早上都起得很晚。";
  playPreview(sample, els.zhVoice2.value, els.normRate.value);
});

els.btnPreviewChime.addEventListener("click", () => {
  els.previewAudio.src = "/api/chime";
  els.previewAudio.play();
});

document.querySelectorAll("[data-preview-zh]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.getAttribute("data-preview-zh");
    const sample = currentPairs.length
      ? currentPairs[0].zh
      : "最近我睡不好觉,每天早上都起得很晚。";
    let rate = els.normRate.value;
    if (mode === "slow") rate = els.slowRate.value;
    if (mode === "slower") rate = els.slowerRate.value;
    playPreview(sample, els.zhVoice.value, rate);
  });
});

els.btnGenerate.addEventListener("click", startGeneration);
els.btnCancel.addEventListener("click", async () => {
  if (activeJobId) await fetch(`/api/jobs/${activeJobId}/cancel`, { method: "POST" });
});

// Thu gọn / mở rộng ô dán văn bản thô
function setRawInputCollapsed(collapsed) {
  if (!els.rawInputCard || !els.rawInputBody || !els.btnToggleRawInput) return;
  els.rawInputCard.classList.toggle("is-collapsed", collapsed);
  els.rawInputBody.classList.toggle("hidden", collapsed);
  els.btnToggleRawInput.textContent = collapsed ? "Mở rộng ▼" : "Thu gọn ▲";
  localStorage.setItem("cn_voice_raw_collapsed", collapsed ? "1" : "0");
}

els.btnToggleRawInput?.addEventListener("click", () => {
  const next = !els.rawInputCard.classList.contains("is-collapsed");
  setRawInputCollapsed(next);
});

if (localStorage.getItem("cn_voice_raw_collapsed") === "1") {
  setRawInputCollapsed(true);
}

// Lọc nhanh danh sách câu trong bảng
els.pairFilterInput?.addEventListener("input", () => {
  renderPairsTable();
});

// Chuyển chế độ Xem Video MP4 <-> Nghe MP3 Karaoke & Đóng khung xem trước
els.btnModeVideo?.addEventListener("click", () => {
  if (currentTheaterUrls.mp4) showVideoModePlayer(currentTheaterUrls.mp4, false);
});

els.btnModeAudio?.addEventListener("click", () => {
  if (currentTheaterUrls.mp3) showAudioModePlayer(currentTheaterUrls.mp3, false);
});

els.btnCloseResult?.addEventListener("click", () => {
  els.resultVideo?.pause();
  els.resultAudio?.pause();
  els.resultBox?.classList.add("hidden");
});

// Sao chép mốc thời gian (YouTube Chapters) từ timeline hiện tại
els.btnCopyYtTimestamps?.addEventListener("click", async () => {
  if (!Array.isArray(activeTimeline) || !activeTimeline.length) return;
  const chapters = [];
  const seenSentences = new Set();

  activeTimeline.forEach((item) => {
    let sNum = item.sentence_index;
    let label = "";
    if (item.raw_lyric) {
      const m = String(item.raw_lyric).match(/^#(\d+)\s*\([^)]*\)\s*(.*)$/);
      if (m) {
        sNum = Number(m[1]);
        label = m[2].replace(/\s*—\s*/g, " | ").trim();
      } else {
        label = String(item.raw_lyric).trim();
      }
    } else {
      label = `${item.zh || ""} — ${item.vi || ""}`.trim();
    }
    const key = sNum ? `s_${sNum}` : `t_${item.time_sec}`;
    if (seenSentences.has(key)) return;
    seenSentences.add(key);

    const ts = chapters.length === 0 ? "00:00" : fmtYtTimestamp(item.time_sec);
    const prefix = sNum ? `Câu ${sNum}: ` : "";
    const cleanLabel = label.length > 88 ? label.slice(0, 85) + "..." : label;
    chapters.push(`${ts} ${prefix}${cleanLabel}`);
  });

  if (!chapters.length) return;
  const headerTitle = els.resultTitle?.textContent || "Mốc thời gian bài học";
  const textToCopy = `📌 ${headerTitle}\n\n${chapters.join("\n")}`;
  try {
    await navigator.clipboard.writeText(textToCopy);
    const orig = els.btnCopyYtTimestamps.textContent;
    els.btnCopyYtTimestamps.textContent = `✅ Đã copy ${chapters.length} mốc YouTube!`;
    setTimeout(() => {
      els.btnCopyYtTimestamps.textContent = orig;
    }, 2400);
  } catch (_e) {
    prompt("Sao chép danh sách mốc thời gian YouTube bên dưới:", textToCopy);
  }
});

// Khởi động
loadConfig(true);
