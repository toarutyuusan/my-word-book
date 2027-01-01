'use strict';

const STORAGE_KEYS = {
  word: 'my-word-book-v1',
  idiom: 'my-word-book-idioms-v1'
};
const PREF_KEY = 'my-word-book-prefs-v1';
const REVIEW_INTERVAL_HOURS = [24, 72, 168, 336, 720];
const WRONG_REVIEW_HOURS = 4;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function makeId() {
  return (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
function freshState() {
  return { version: 1, words: [], sessions: [], exposure: { main: [], review: [] } };
}
function loadModeState(mode) {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS[mode]));
    if (parsed && Array.isArray(parsed.words) && Array.isArray(parsed.sessions)) {
      if (!parsed.exposure || typeof parsed.exposure !== 'object') parsed.exposure = { main: [], review: [] };
      if (!Array.isArray(parsed.exposure.main)) parsed.exposure.main = [];
      if (!Array.isArray(parsed.exposure.review)) parsed.exposure.review = [];
      return parsed;
    }
  } catch (error) {
    console.warn('保存データを読み込めませんでした。', error);
  }
  return freshState();
}
function loadPrefs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREF_KEY));
    if (parsed && typeof parsed === 'object') {
      return {
        appMode: parsed.appMode === 'idiom' ? 'idiom' : 'word',
        quickAddConfirm: Boolean(parsed.quickAddConfirm),
        chartDays: [7, 14, 30].includes(Number(parsed.chartDays)) ? Number(parsed.chartDays) : 7
      };
    }
  } catch {}
  return { appMode: 'word', quickAddConfirm: false, chartDays: 7 };
}

let prefs = loadPrefs();
const states = {
  word: loadModeState('word'),
  idiom: loadModeState('idiom')
};

function currentState() {
  return states[prefs.appMode];
}
function savePrefs() {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {}
}
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEYS[prefs.appMode], JSON.stringify(currentState()));
    return true;
  } catch (error) {
    showToast('保存できなかったよ。CSVバックアップを確認してね。');
    console.error(error);
    return false;
  }
}

let currentSession = null;
let lastCompletedMode = 'normal';
let translationTimer = null;
let translationController = null;
let toastTimer = null;
let translationWasEdited = false;
let wordListMode = 'all';
let batchDraft = [];

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2500);
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function formatDate(value, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ja-JP', withTime ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { year: 'numeric', month: 'numeric', day: 'numeric' }).format(date);
}
function todayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function activeWords() {
  return currentState().words.filter((word) => word.status !== 'mastered');
}
function dueWords() {
  return activeWords().filter((word) => word.dueAt && new Date(word.dueAt).getTime() <= Date.now());
}
function wordStatusLabel(word) {
  if (word.status === 'mastered') return '覚え切れた';
  if (!word.lastReviewedAt) return '未学習';
  if (word.dueAt && new Date(word.dueAt).getTime() <= Date.now()) return '復習期限';
  return '学習中';
}

function applyModeLabels() {
  const isIdiom = prefs.appMode === 'idiom';
  const itemNoun = isIdiom ? '熟語' : '単語';
  const enNoun = isIdiom ? '英熟語' : '英単語';
  const unit = isIdiom ? 'idioms' : 'words';

  const switchBtn = $('#modeSwitchButton');
  switchBtn.textContent = isIdiom ? '単語モードへ' : '熟語モードへ';
  switchBtn.classList.toggle('idiom-active', isIdiom);

  $('#navWordsButton').textContent = `${itemNoun}管理`;

  $('#homeEyebrow').textContent = isIdiom ? 'IDIOM MODE' : 'WORD MODE';
  $('#homeTitle').textContent = isIdiom ? '英熟語学習' : '英単語学習';
  $('#homeSubtitle').textContent = isIdiom ? '連語やフレーズをまとめて身につけよう。' : 'スキマ時間に少しずつ語彙を増やそう。';

  $('#reviewModeDesc').textContent = `復習期限が来た${itemNoun}や、苦手な${itemNoun}を優先して出題。`;
  $('#normalModeDesc').textContent = `覚え切れた${itemNoun}を除き、登録した${itemNoun}からランダムに出題。`;
  $('#testTag').textContent = `全登録${itemNoun}`;
  $('#testModeTitle').textContent = `全${itemNoun}テスト`;
  $('#testModeDesc').textContent = `覚え切れた${itemNoun}も含め、登録した全${itemNoun}から10問を出題。間違えた${itemNoun}だけを全問正解まで再出題。`;

  $('#wordsEyebrow').textContent = isIdiom ? 'IDIOM LIBRARY' : 'WORD LIBRARY';
  $('#wordsPageTitle').textContent = `${itemNoun}管理`;
  $('#wordsPageSubtitle').textContent = `${enNoun}を登録すると、日本語訳を自動で取得するよ。`;
  $('#libTotalLabel').textContent = `登録${itemNoun}`;
  $('#libTotalUnit').textContent = unit;
  $('#libDueUnit').textContent = unit;
  $('#libMasteredUnit').textContent = unit;

  $('#registerPanelTitle').textContent = `${itemNoun}を登録`;
  $('#registerPanelDesc').textContent = `${enNoun}を入力すると翻訳候補が表示される。`;
  $('#englishInputLabel').textContent = enNoun;
  $('#englishInput').placeholder = isIdiom ? '例: look forward to' : '例: introduce';
  $('#japaneseInput').placeholder = isIdiom ? '例: ～を楽しみに待つ' : '例: ～を紹介する、導入する';
  $('#exampleInputGroup').classList.toggle('hidden', !isIdiom);
  if (!$('#englishInput').value.trim()) {
    $('#translationStatus').textContent = `${enNoun}を入力すると自動翻訳するよ。`;
    $('#translationStatus').className = 'translation-status';
  }
  $('#registerSubmitButton').textContent = `${itemNoun}を登録する`;

  $('#batchPanelTitle').textContent = `翻訳済み${itemNoun}を一括登録`;
  $('#batchPasteLabel').textContent = isIdiom
    ? '英熟語・日本語訳・例文（タブ区切り・CSV対応）'
    : '英単語と日本語訳（タブ区切り・CSV対応）';
  $('#batchPasteInput').placeholder = isIdiom
    ? '1行につき1つ。左列が英熟語、中央が日本語訳、右列が例文（例文は省略可）。'
    : '1行につき1つ。左列が英単語、右列が日本語訳。';
  $('#batchPasteHint').textContent = isIdiom
    ? '1行につき1項目。「英熟語[TAB]日本語訳[TAB]例文」の3列（または2列）をそのまま貼り付けられるよ。'
    : '1行につき1項目。左列が英語、右列が日本語訳。ChatGPTの一覧をそのまま貼り付けられるよ。';

  $('#wordListHeading').textContent = `登録済みの${itemNoun}`;
  $('#wordFilterLabel').textContent = wordListMode === 'wrong' ? `全ての${itemNoun}` : `忘れやすい${itemNoun}`;

  $('#chartPanelTitle').textContent = `日ごとの学習${itemNoun}数`;
  $('#questionEyebrow').textContent = isIdiom ? 'ENGLISH IDIOM' : 'ENGLISH WORD';
  $('#editDialogTitle').textContent = `${itemNoun}を編集`;
  $('#editEnglishLabel').textContent = enNoun;
  $('#editExampleGroup').classList.toggle('hidden', !isIdiom);
}

function setView(view) {
  const mainViews = ['home', 'words', 'history'];
  const isMainView = mainViews.includes(view);
  const track = $('#pageTrack');
  const nextIndex = mainViews.indexOf(view);

  $$('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.view === view));

  if (isMainView) {
    track.classList.add('visible');
    track.hidden = false;
    $$('.page-track > .view').forEach((section) => {
      const active = section.id === `${view}View`;
      section.classList.toggle('active', active);
      section.hidden = !active;
    });
    $$('#appMain > .view').forEach((section) => {
      section.classList.remove('active');
      section.classList.add('hidden');
      section.hidden = true;
    });
    $('#resultBreakdown').innerHTML = '';
    track.style.transform = `translate3d(${-nextIndex * 33.333333}%, 0, 0)`;
    track.dataset.index = String(nextIndex);
  } else {
    track.classList.remove('visible');
    track.hidden = true;
    $$('.page-track > .view').forEach((section) => {
      section.classList.remove('active');
      section.hidden = true;
    });
    $$('#appMain > .view').forEach((section) => {
      const active = section.id === `${view}View`;
      section.classList.toggle('active', active);
      section.classList.toggle('hidden', !active);
      section.hidden = !active;
    });
  }

  $('#appMain').focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (view === 'home') renderHome();
  if (view === 'words') renderWords();
  if (view === 'history') renderHistory();
}

function renderHome() {
  const st = currentState();
  const due = dueWords();
  const itemNoun = prefs.appMode === 'idiom' ? '熟語' : '単語';

  $('#todayDateChip').textContent = formatDate(new Date().toISOString());
  $('#reviewDescription').textContent = `復習待ち ${due.length}語`;
  $('#normalDescription').textContent = `学習対象 ${activeWords().length}語`;
  $('#testDescription').textContent = `全登録${itemNoun} ${st.words.length}語`;
  $('#startTestButton').disabled = st.words.length === 0;
  $('#startReviewButton').disabled = due.length === 0;
  $('#reviewTag').textContent = due.length ? `${due.length}語待ち` : '今はなし';
}

function recentlyWrongWords() {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  return currentState().words.filter((word) => (word.history || []).some((item) => {
    if (item.result !== 'wrong' || !item.at) return false;
    const timestamp = new Date(item.at).getTime();
    return Number.isFinite(timestamp) && timestamp >= cutoff && timestamp <= Date.now();
  }));
}

function renderWords() {
  const st = currentState();
  const due = dueWords();
  const masteredCount = st.words.filter((word) => word.status === 'mastered').length;
  const isIdiom = prefs.appMode === 'idiom';
  const itemNoun = isIdiom ? '熟語' : '単語';

  $('#libWordCount').textContent = st.words.length;
  $('#libDueCount').textContent = due.length;
  $('#libMasteredCount').textContent = masteredCount;

  const query = $('#wordSearch').value.trim().toLocaleLowerCase();
  const isWrongMode = wordListMode === 'wrong';
  const sourceWords = isWrongMode ? recentlyWrongWords() : st.words;
  const words = sourceWords.filter((word) => `${word.english} ${word.japanese} ${word.example || ''}`.toLocaleLowerCase().includes(query));

  $('#wordListCount').textContent = `${words.length}語`;
  $('#wordFilterToggle').setAttribute('aria-pressed', String(isWrongMode));
  $('#wordFilterToggle').setAttribute('aria-label', isWrongMode ? `全ての${itemNoun}を表示` : `直近7日間に間違えた${itemNoun}を表示`);
  $('#wordFilterLabel').textContent = isWrongMode ? `全ての${itemNoun}` : `忘れやすい${itemNoun}`;

  if (!words.length) {
    const emptyText = query
      ? `検索に一致する${itemNoun}がないよ。`
      : isWrongMode
        ? `直近7日間に間違えた${itemNoun}はないよ。`
        : st.words.length
          ? `${itemNoun}が見つからないよ。`
          : `まだ${itemNoun}が登録されていないよ。<br>上のフォームから登録してね。`;
    $('#wordList').innerHTML = `<div class="empty-state">${emptyText}</div>`;
    return;
  }

  $('#wordList').innerHTML = words.slice().sort((a, b) => a.english.localeCompare(b.english)).map((word) => {
    const status = wordStatusLabel(word);
    const next = word.dueAt && word.status !== 'mastered' ? `・次回 ${formatDate(word.dueAt, true)}` : '';
    const exampleHtml = (isIdiom && word.example && word.example.trim())
      ? `<div class="word-example-preview">例文: ${escapeHtml(word.example)}</div>`
      : '';
    return `<article class="word-item"><div class="word-main"><strong>${escapeHtml(word.english)}</strong><small>${escapeHtml(word.japanese)}</small>${exampleHtml}<span class="word-meta">${escapeHtml(status)}${escapeHtml(next)} ・ 正解 ${word.correctCount || 0} / 不正解 ${word.wrongCount || 0}</span></div><div class="word-actions">${word.status === 'mastered' ? `<button class="mini-button reactivate" data-action="reactivate" data-id="${escapeHtml(word.id)}">戻す</button>` : ''}<button class="mini-button" data-action="edit" data-id="${escapeHtml(word.id)}">編集</button><button class="mini-button danger" data-action="delete" data-id="${escapeHtml(word.id)}">削除</button></div></article>`;
  }).join('');
}

function buildDailyStudyCounts(days) {
  const st = currentState();
  const dailySets = new Map();

  st.words.forEach((word) => {
    (word.history || []).forEach((item) => {
      if (!item.at) return;
      const d = new Date(item.at);
      if (Number.isNaN(d.getTime())) return;
      const key = todayKey(d);
      if (!dailySets.has(key)) dailySets.set(key, new Set());
      dailySets.get(key).add(word.id);
    });
  });

  st.sessions.forEach((session) => {
    if (!session.date || !Array.isArray(session.results)) return;
    const d = new Date(session.date);
    if (Number.isNaN(d.getTime())) return;
    const key = todayKey(d);
    if (!dailySets.has(key)) dailySets.set(key, new Set());
    session.results.forEach((r) => {
      if (r && r.wordId) dailySets.get(key).add(r.wordId);
    });
  });

  const result = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = todayKey(target);
    const count = dailySets.has(key) ? dailySets.get(key).size : 0;
    result.push({
      key,
      label: `${target.getMonth() + 1}/${target.getDate()}`,
      count,
      isToday: i === 0
    });
  }
  return result;
}

function calcNiceAxis(maxValue) {
  const rawMax = Math.max(maxValue, 10);
  const candidates = [10, 20, 40, 60, 80, 100, 150, 200, 300, 400, 500, 1000];
  let top = candidates.find((v) => v >= rawMax);
  if (!top) top = Math.ceil(rawMax / 200) * 200;
  const mid = Math.round(top / 2);
  return { top, mid };
}

function renderBarChart() {
  const days = prefs.chartDays || 7;
  const series = buildDailyStudyCounts(days);
  const maxVal = Math.max(...series.map((d) => d.count), 0);
  const { top, mid } = calcNiceAxis(maxVal);
  const itemNoun = prefs.appMode === 'idiom' ? '熟語' : '単語';

  $$('.chart-range-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.days) === days);
  });

  const totalInPeriod = series.reduce((sum, d) => sum + d.count, 0);
  const activeDays = series.filter((d) => d.count > 0).length;
  $('#historySummary').textContent = totalInPeriod > 0
    ? `直近${days}日間で ${activeDays}日学習・合計 ${totalInPeriod}語の${itemNoun}を学習したよ。`
    : `直近${days}日間の学習記録はまだないよ。`;

  const colMinWidth = days > 7 ? 38 : 42;
  const plotMinWidth = series.length * colMinWidth;

  $('#barChartContainer').innerHTML = `
    <div class="chart-frame">
      <div class="chart-y-axis">
        <span class="chart-y-label" style="bottom:100%">${top}</span>
        <span class="chart-y-label" style="bottom:50%">${mid}</span>
        <span class="chart-y-label" style="bottom:0%">0</span>
      </div>
      <div class="chart-scroll">
        <div class="chart-plot-area" style="min-width:${plotMinWidth}px">
          <div class="chart-grid-area">
            <div class="chart-grid-line" style="bottom:100%"></div>
            <div class="chart-grid-line" style="bottom:50%"></div>
            <div class="chart-bars-row">
              ${series.map((d) => {
                const pct = d.count > 0 ? Math.min(100, Math.max(3, Math.round((d.count / top) * 100))) : 0;
                return `<div class="bar-col" title="${escapeHtml(d.key)}: ${d.count}語">
                  <div class="bar-fill ${d.count > 0 ? 'has-data' : ''} ${d.isToday ? 'today' : ''}" style="height:${pct}%"></div>
                </div>`;
              }).join('')}
            </div>
          </div>
          <div class="chart-x-row">
            ${series.map((d) => `<span class="bar-date ${d.isToday ? 'today' : ''}">${escapeHtml(d.label)}</span>`).join('')}
          </div>
        </div>
      </div>
    </div>`;
}

function renderHistory() {
  renderBarChart();
}

async function translateEnglish(text) {
  const params = new URLSearchParams({ q: text, langpair: 'en|ja', mt: '1' });
  const response = await fetch(`https://api.mymemory.translated.net/get?${params.toString()}`, { signal: translationController.signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`翻訳サービスの応答: ${response.status}`);
  const data = await response.json();
  if (Number(data.responseStatus) !== 200 || data.quotaFinished) throw new Error(data.responseDetails || '翻訳の利用上限に達した可能性があるよ。');
  const result = String(data.responseData?.translatedText || '').trim();
  if (!result || /MYMEMORY WARNING/i.test(result)) throw new Error('翻訳候補を取得できなかったよ。');
  return result;
}

function queueTranslation() {
  clearTimeout(translationTimer);
  if (translationController) translationController.abort();
  const enNoun = prefs.appMode === 'idiom' ? '英熟語' : '英単語';
  const english = $('#englishInput').value.trim();
  if (!english) {
    $('#translationStatus').textContent = `${enNoun}を入力すると自動翻訳するよ。`;
    $('#translationStatus').className = 'translation-status';
    return;
  }
  if (translationWasEdited) {
    $('#translationStatus').textContent = '日本語訳を手動編集済み。必要ならそのまま使えるよ。';
    return;
  }
  $('#translationStatus').textContent = '入力が終わると自動翻訳するよ…';
  translationTimer = setTimeout(async () => {
    translationController = new AbortController();
    $('#translationStatus').textContent = '翻訳中…';
    $('#translationStatus').className = 'translation-status loading';
    try {
      const translated = await translateEnglish(english);
      if ($('#englishInput').value.trim() !== english) return;
      if (!translationWasEdited) $('#japaneseInput').value = translated;
      $('#translationStatus').textContent = '翻訳候補を入力したよ。意味を確認してね。';
      $('#translationStatus').className = 'translation-status';
    } catch (error) {
      if (error.name === 'AbortError') return;
      $('#translationStatus').textContent = '自動翻訳できなかったよ。日本語訳を手入力してね。';
      $('#translationStatus').className = 'translation-status error';
    }
  }, 650);
}

function normalizeEnglish(value) {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function addWord(english, japanese, example = '') {
  const st = currentState();
  const normalized = normalizeEnglish(english);
  const existing = st.words.find((word) => normalizeEnglish(word.english) === normalized);
  if (existing) return { added: false, existing };
  st.words.push({
    id: makeId(),
    english: english.trim(),
    japanese: japanese.trim(),
    example: prefs.appMode === 'idiom' ? String(example || '').trim() : '',
    status: 'new',
    createdAt: new Date().toISOString(),
    dueAt: null,
    intervalStep: -1,
    correctCount: 0,
    wrongCount: 0,
    lastReviewedAt: null,
    lastPresentedAt: null,
    history: []
  });
  return { added: true };
}

function executeRegistration(english, japanese, example = '') {
  const itemNoun = prefs.appMode === 'idiom' ? '熟語' : '単語';
  const enNoun = prefs.appMode === 'idiom' ? '英熟語' : '英単語';
  const result = addWord(english, japanese, example);
  if (!result.added) {
    const useExisting = confirm(`「${result.existing.english}」はすでに登録されているよ。既存の${itemNoun}を編集する？`);
    if (useExisting) openEdit(result.existing.id);
    return;
  }
  saveState();
  $('#wordForm').reset();
  translationWasEdited = false;
  $('#translationStatus').textContent = `${enNoun}を入力すると自動翻訳するよ。`;
  $('#translationStatus').className = 'translation-status';
  showToast(`${itemNoun}を登録したよ。`);
  renderWords();
  renderHome();
}

function registerWord(event) {
  event.preventDefault();
  const english = $('#englishInput').value.trim();
  const japanese = $('#japaneseInput').value.trim();
  const example = prefs.appMode === 'idiom' ? $('#exampleInput').value.trim() : '';
  if (!english || !japanese) return;
  executeRegistration(english, japanese, example);
}

function handleQuickAdd() {
  const english = $('#englishInput').value.trim();
  const japanese = $('#japaneseInput').value.trim();
  const example = prefs.appMode === 'idiom' ? $('#exampleInput').value.trim() : '';
  const itemNoun = prefs.appMode === 'idiom' ? '熟語' : '単語';
  if (!english) {
    showToast(`先に${prefs.appMode === 'idiom' ? '英熟語' : '英単語'}を入力してね。`);
    $('#englishInput').focus();
    return;
  }
  if (!japanese) {
    showToast('日本語訳を入力するか、自動翻訳の完了を待ってね。');
    $('#japaneseInput').focus();
    return;
  }
  if (prefs.quickAddConfirm) {
    if (!confirm(`「${english}」→「${japanese}」を${itemNoun}として登録する？`)) return;
  }
  executeRegistration(english, japanese, example);
}

function openEdit(id) {
  const word = currentState().words.find((item) => item.id === id);
  if (!word) return;
  $('#editId').value = word.id;
  $('#editEnglish').value = word.english;
  $('#editJapanese').value = word.japanese;
  $('#editExample').value = word.example || '';
  $('#editDialog').showModal();
}

function saveEdit(event) {
  event.preventDefault();
  const st = currentState();
  const isIdiom = prefs.appMode === 'idiom';
  const itemNoun = isIdiom ? '熟語' : '単語';
  const word = st.words.find((item) => item.id === $('#editId').value);
  const english = $('#editEnglish').value.trim();
  const japanese = $('#editJapanese').value.trim();
  const example = isIdiom ? $('#editExample').value.trim() : (word.example || '');
  if (!word || !english || !japanese) return;
  const duplicate = st.words.find((item) => item.id !== word.id && normalizeEnglish(item.english) === normalizeEnglish(english));
  if (duplicate) {
    showToast(`同じ${itemNoun}がすでに登録されているよ。`);
    return;
  }
  word.english = english;
  word.japanese = japanese;
  if (isIdiom) word.example = example;
  saveState();
  $('#editDialog').close();
  renderWords();
  showToast('変更を保存したよ。');
}

function handleWordAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const st = currentState();
  const itemNoun = prefs.appMode === 'idiom' ? '熟語' : '単語';
  const { action, id } = button.dataset;
  const word = st.words.find((item) => item.id === id);
  if (!word) return;
  if (action === 'edit') openEdit(id);
  if (action === 'delete' && confirm(`「${word.english}」を削除する？学習履歴も削除されるよ。`)) {
    st.words = st.words.filter((item) => item.id !== id);
    saveState();
    renderWords();
    renderHome();
    renderHistory();
    showToast(`${itemNoun}を削除したよ。`);
  }
  if (action === 'reactivate') {
    word.status = 'new';
    word.dueAt = null;
    word.intervalStep = -1;
    word.lastReviewedAt = null;
    saveState();
    renderWords();
    renderHome();
    showToast('学習対象に戻したよ。');
  }
}

function sampleWords(words, count) {
  const copy = words.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}
function exposureKeyForMode(mode) {
  return mode === 'review' ? 'review' : 'main';
}
function chooseStudyWords(mode) {
  const st = currentState();
  const pool = mode === 'review' ? dueWords() : mode === 'test' ? st.words.slice() : activeWords();
  if (!pool.length) return [];
  const key = exposureKeyForMode(mode);
  if (!st.exposure || typeof st.exposure !== 'object') st.exposure = { main: [], review: [] };
  if (!Array.isArray(st.exposure[key])) st.exposure[key] = [];
  const eligibleIds = new Set(pool.map((word) => word.id));
  let seen = new Set(st.exposure[key].filter((id) => eligibleIds.has(id)));
  const threshold = Math.ceil(pool.length * 2 / 3);
  if (seen.size >= threshold) {
    seen = new Set();
    st.exposure[key] = [];
    saveState();
  }
  const unseen = pool.filter((word) => !seen.has(word.id));
  const shuffled = sampleWords(unseen, unseen.length);
  shuffled.sort((a, b) => {
    const aTime = a.lastPresentedAt ? new Date(a.lastPresentedAt).getTime() : 0;
    const bTime = b.lastPresentedAt ? new Date(b.lastPresentedAt).getTime() : 0;
    return aTime - bTime;
  });
  if (mode === 'review') {
    shuffled.sort((a, b) => {
      const aTime = a.lastPresentedAt ? new Date(a.lastPresentedAt).getTime() : 0;
      const bTime = b.lastPresentedAt ? new Date(b.lastPresentedAt).getTime() : 0;
      return (aTime - bTime) || (b.wrongCount - a.wrongCount) || (new Date(a.dueAt) - new Date(b.dueAt));
    });
  }
  return shuffled.slice(0, 10);
}

function startSession(mode) {
  const itemNoun = prefs.appMode === 'idiom' ? '熟語' : '単語';
  const candidates = chooseStudyWords(mode);
  if (!candidates.length) {
    showToast(mode === 'review' ? `今は復習期限の${itemNoun}がないよ。` : `出題できる${itemNoun}がないよ。`);
    return;
  }
  currentSession = {
    appMode: prefs.appMode,
    mode,
    wordIds: candidates.map((word) => word.id),
    index: 0,
    phase: 'first',
    retryIds: [],
    results: [],
    startedAt: new Date().toISOString()
  };
  renderQuestion();
  setView('study');
}

function renderQuestion() {
  if (!currentSession) return;
  const st = states[currentSession.appMode];
  const isIdiom = currentSession.appMode === 'idiom';
  const itemNoun = isIdiom ? '熟語' : '単語';
  const word = st.words.find((item) => item.id === currentSession.wordIds[currentSession.index]);
  if (!word) { finishSession(); return; }

  if (currentSession.phase === 'first') {
    const key = exposureKeyForMode(currentSession.mode);
    if (!st.exposure || typeof st.exposure !== 'object') st.exposure = { main: [], review: [] };
    if (!Array.isArray(st.exposure[key])) st.exposure[key] = [];
    if (!st.exposure[key].includes(word.id)) st.exposure[key].push(word.id);
    word.lastPresentedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEYS[currentSession.appMode], JSON.stringify(st));
  }

  const current = currentSession.index + 1;
  const total = currentSession.wordIds.length;
  $('#studyModeLabel').textContent = currentSession.mode === 'review' ? '復習学習' : currentSession.mode === 'test' ? `全${itemNoun}テスト` : '通常学習';
  $('#questionPhaseLabel').textContent = currentSession.phase === 'retry' ? `間違えた${itemNoun}の再出題` : '最初の10問';
  $('#masteredRatingButton').classList.toggle('hidden', currentSession.mode === 'test' || currentSession.phase === 'retry');
  $('#selfCheckPrompt').textContent = currentSession.mode === 'test' ? '意味を思い出せたか判定してね。' : '自分の答えに近いものを選んでね。';
  $('#questionNumber').textContent = `QUESTION ${current} / ${total}`;
  $('#remainingCount').textContent = `あと${total - current + 1}問`;
  $('#studyProgressFill').style.width = `${(currentSession.index / total) * 100}%`;
  $('#questionWord').textContent = word.english;
  $('#questionAnswer').textContent = word.japanese;

  const hasExample = isIdiom && word.example && word.example.trim().length > 0;
  $('#questionExampleBox').classList.toggle('hidden', !hasExample);
  $('#questionExampleText').textContent = hasExample ? word.example.trim() : '';

  $('#answerArea').classList.add('hidden');
  $('#selfCheck').classList.add('hidden');
  $('#revealButton').classList.remove('hidden');
  currentSession.revealed = false;
}

function revealAnswer() {
  if (!currentSession) return;
  currentSession.revealed = true;
  $('#answerArea').classList.remove('hidden');
  $('#selfCheck').classList.remove('hidden');
  $('#revealButton').classList.add('hidden');
}

function rateCurrentWord(rating) {
  if (!currentSession || !currentSession.revealed) return;
  if (currentSession.mode === 'test' && !['correct', 'wrong'].includes(rating)) return;
  if (currentSession.phase === 'retry' && !['correct', 'wrong'].includes(rating)) return;

  const st = states[currentSession.appMode];
  const word = st.words.find((item) => item.id === currentSession.wordIds[currentSession.index]);
  if (!word) return;

  if (currentSession.phase === 'first') {
    const now = new Date();
    if (currentSession.mode !== 'test') {
      if (!Array.isArray(word.history)) word.history = [];
      word.history.push({ at: now.toISOString(), result: rating, mode: currentSession.mode });
      word.lastReviewedAt = now.toISOString();
      if (rating === 'correct') {
        word.correctCount = (word.correctCount || 0) + 1;
        word.status = 'learning';
        word.intervalStep = Math.min((word.intervalStep ?? -1) + 1, REVIEW_INTERVAL_HOURS.length - 1);
        word.dueAt = new Date(now.getTime() + REVIEW_INTERVAL_HOURS[word.intervalStep] * 3600000).toISOString();
      } else if (rating === 'wrong') {
        word.wrongCount = (word.wrongCount || 0) + 1;
        word.status = 'learning';
        word.intervalStep = -1;
        word.dueAt = new Date(now.getTime() + WRONG_REVIEW_HOURS * 3600000).toISOString();
      } else if (rating === 'mastered') {
        word.status = 'mastered';
        word.dueAt = null;
      }
    }
    currentSession.results.push({ wordId: word.id, rating });
    if (rating === 'wrong') currentSession.retryIds.push(word.id);
    localStorage.setItem(STORAGE_KEYS[currentSession.appMode], JSON.stringify(st));
  } else if (rating === 'wrong') {
    currentSession.retryIds.push(word.id);
  }

  currentSession.index += 1;
  if (currentSession.index >= currentSession.wordIds.length) {
    if (currentSession.retryIds.length) {
      currentSession.wordIds = currentSession.retryIds;
      currentSession.retryIds = [];
      currentSession.index = 0;
      currentSession.phase = 'retry';
      renderQuestion();
    } else finishSession();
  } else renderQuestion();
}

function finishSession() {
  if (!currentSession) return;
  const st = states[currentSession.appMode];
  const itemNoun = currentSession.appMode === 'idiom' ? '熟語' : '単語';
  const results = currentSession.results;
  const record = {
    id: makeId(),
    date: new Date().toISOString(),
    mode: currentSession.mode,
    total: results.length,
    correct: results.filter((item) => item.rating === 'correct').length,
    wrong: results.filter((item) => item.rating === 'wrong').length,
    mastered: results.filter((item) => item.rating === 'mastered').length,
    results
  };
  st.sessions.push(record);
  localStorage.setItem(STORAGE_KEYS[currentSession.appMode], JSON.stringify(st));
  lastCompletedMode = record.mode;

  const modeName = record.mode === 'review' ? '復習学習' : record.mode === 'test' ? `全${itemNoun}テスト` : '通常学習';
  $('#resultModeText').textContent = `${modeName}が終了したよ。`;
  $('#resultTotal').textContent = record.total;
  $('#resultCorrect').textContent = record.correct;
  $('#resultWrong').textContent = record.wrong;

  const groups = [
    ['correct', '正解', record.correct],
    ['wrong', '不正解', record.wrong],
    ['mastered', '覚え切れた', record.mastered]
  ];
  $('#resultBreakdown').innerHTML = groups.map(([key, label, count]) => {
    const words = results.filter((item) => item.rating === key).map((item) => st.words.find((word) => word.id === item.wordId)).filter(Boolean);
    const list = words.length
      ? `<div class="result-word-list hidden" id="resultWords-${key}"><div class="result-word-heading"><span>英語</span><span>日本語</span></div>${words.map((word) => `<div class="result-word-row"><span>${escapeHtml(word.english)}</span><span>${escapeHtml(word.japanese)}</span></div>`).join('')}</div>`
      : `<div class="result-word-list hidden" id="resultWords-${key}"><p>該当する${itemNoun}はないよ。</p></div>`;
    return `<div class="result-line"><span>${label}</span><strong><button class="result-expand" type="button" data-result-group="${key}" aria-expanded="false" aria-label="${label}の${itemNoun}一覧を開く"><span class="word-filter-chevron" aria-hidden="true"></span></button> ${count}語</strong></div>${list}`;
  }).join('');
  currentSession = null;
  setView('result');
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function makeBackupCsv() {
  const headers = [
    'record_type', 'id', 'english', 'japanese', 'status', 'created_at', 'due_at',
    'interval_step', 'correct_count', 'wrong_count', 'last_reviewed_at', 'history_json',
    'session_date', 'session_mode', 'session_total', 'session_correct', 'session_wrong',
    'session_mastered', 'session_results_json', 'last_presented_at', 'exposure_json',
    'example', 'app_mode'
  ];
  const rows = [headers];

  ['word', 'idiom'].forEach((mode) => {
    const st = states[mode];
    st.words.forEach((word) => rows.push([
      mode, word.id, word.english, word.japanese, word.status, word.createdAt, word.dueAt,
      word.intervalStep, word.correctCount, word.wrongCount, word.lastReviewedAt,
      JSON.stringify(word.history || []), '', '', '', '', '', '', '',
      word.lastPresentedAt || '', '', word.example || '', mode
    ]));
    st.sessions.forEach((session) => rows.push([
      'session', session.id, '', '', '', '', '', '', '', '', '', '',
      session.date, session.mode, session.total, session.correct, session.wrong,
      session.mastered, JSON.stringify(session.results || []), '', '', '', mode
    ]));
    rows.push([
      'exposure', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '',
      JSON.stringify(st.exposure || { main: [], review: [] }), '', mode
    ]);
  });

  return '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
}

function downloadBackup() {
  const blob = new Blob([makeBackupCsv()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `my-word-book-all-backup-${todayKey()}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  showToast('単語と熟語のCSVバックアップを書き出したよ。');
}

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += char;
  }
  if (cell.length || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((item) => item.some((value) => value !== ''));
}

function parseJsonOr(value, fallback) {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
}

async function importCsv(file) {
  const text = (await file.text()).replace(/^\uFEFF/, '');
  const rows = parseCsv(text);
  if (rows.length < 2) { showToast('CSVに読み込めるデータがないよ。'); return; }
  const headers = rows[0].map((value) => value.trim().toLowerCase());
  const typeIndex = headers.indexOf('record_type');
  const isIdiom = prefs.appMode === 'idiom';
  const itemNoun = isIdiom ? '熟語' : '単語';

  if (typeIndex >= 0) {
    const col = (name) => headers.indexOf(name);
    const dataRows = rows.slice(1);
    const modeCol = col('app_mode');
    const exampleCol = col('example');

    const hasWordRow = dataRows.some((r) => r[typeIndex] === 'word' || (modeCol >= 0 && r[modeCol] === 'word'));
    const hasIdiomRow = dataRows.some((r) => r[typeIndex] === 'idiom' || (modeCol >= 0 && r[modeCol] === 'idiom'));

    const buckets = {
      word: { words: [], sessions: [], exposure: { main: [], review: [] }, touched: hasWordRow },
      idiom: { words: [], sessions: [], exposure: { main: [], review: [] }, touched: hasIdiomRow }
    };

    const legacyTarget = hasIdiomRow && !hasWordRow ? 'idiom' : 'word';

    for (const row of dataRows) {
      const rType = row[typeIndex];
      const rowMode = (modeCol >= 0 && (row[modeCol] === 'word' || row[modeCol] === 'idiom'))
        ? row[modeCol]
        : (rType === 'idiom' ? 'idiom' : rType === 'word' ? 'word' : legacyTarget);

      if (rType === 'word' || rType === 'idiom') {
        const english = row[col('english')] || '';
        const japanese = row[col('japanese')] || '';
        if (!english.trim() || !japanese.trim()) continue;
        buckets[rowMode].touched = true;
        buckets[rowMode].words.push({
          id: row[col('id')] || makeId(),
          english,
          japanese,
          example: rowMode === 'idiom' && exampleCol >= 0 ? (row[exampleCol] || '') : '',
          status: ['new', 'learning', 'mastered'].includes(row[col('status')]) ? row[col('status')] : 'new',
          createdAt: row[col('created_at')] || new Date().toISOString(),
          dueAt: row[col('due_at')] || null,
          intervalStep: Number(row[col('interval_step')] ?? -1),
          correctCount: Number(row[col('correct_count')] || 0),
          wrongCount: Number(row[col('wrong_count')] || 0),
          lastReviewedAt: row[col('last_reviewed_at')] || null,
          lastPresentedAt: (col('last_presented_at') >= 0 ? row[col('last_presented_at')] : '') || null,
          history: parseJsonOr(row[col('history_json')], [])
        });
      } else if (rType === 'exposure') {
        const parsedExposure = parseJsonOr(col('exposure_json') >= 0 ? row[col('exposure_json')] : '', null);
        if (parsedExposure && typeof parsedExposure === 'object') {
          buckets[rowMode].exposure = {
            main: Array.isArray(parsedExposure.main) ? parsedExposure.main : [],
            review: Array.isArray(parsedExposure.review) ? parsedExposure.review : []
          };
        }
      } else if (rType === 'session') {
        buckets[rowMode].sessions.push({
          id: row[col('id')] || makeId(),
          date: row[col('session_date')] || new Date().toISOString(),
          mode: ['normal', 'review', 'test'].includes(row[col('session_mode')]) ? row[col('session_mode')] : 'normal',
          total: Number(row[col('session_total')] || 0),
          correct: Number(row[col('session_correct')] || 0),
          wrong: Number(row[col('session_wrong')] || 0),
          mastered: Number(row[col('session_mastered')] || 0),
          results: parseJsonOr(row[col('session_results_json')], [])
        });
      }
    }

    const targets = [];
    if (buckets.word.touched) targets.push(`単語 ${buckets.word.words.length}語`);
    if (buckets.idiom.touched) targets.push(`熟語 ${buckets.idiom.words.length}語`);
    if (!targets.length) { showToast('CSVに読み込めるデータがないよ。'); return; }

    if (!confirm(`バックアップを復元するよ（${targets.join('・')}）。該当するモードの現在のデータは置き換わる。続ける？`)) return;

    if (buckets.word.touched) {
      states.word = { version: 1, words: buckets.word.words, sessions: buckets.word.sessions, exposure: buckets.word.exposure };
      localStorage.setItem(STORAGE_KEYS.word, JSON.stringify(states.word));
    }
    if (buckets.idiom.touched) {
      states.idiom = { version: 1, words: buckets.idiom.words, sessions: buckets.idiom.sessions, exposure: buckets.idiom.exposure };
      localStorage.setItem(STORAGE_KEYS.idiom, JSON.stringify(states.idiom));
    }
    renderAll();
    showToast(`${targets.join('・')}と学習記録を復元したよ。`);
    return;
  }

  const englishIndex = headers.findIndex((value) => ['english', 'word', 'idiom', '英単語', '英熟語', '英語'].includes(value));
  const japaneseIndex = headers.findIndex((value) => ['japanese', 'translation', 'meaning', '日本語訳', '日本語', '意味'].includes(value));
  const exampleIndex = headers.findIndex((value) => ['example', 'sentence', '例文'].includes(value));
  const start = englishIndex >= 0 && japaneseIndex >= 0 ? 1 : 0;
  const eIndex = englishIndex >= 0 ? englishIndex : 0;
  const jIndex = japaneseIndex >= 0 ? japaneseIndex : 1;
  const exIndex = exampleIndex >= 0 ? exampleIndex : 2;
  let added = 0; let duplicates = 0;
  for (const row of rows.slice(start)) {
    const english = (row[eIndex] || '').trim();
    const japanese = (row[jIndex] || '').trim();
    const example = isIdiom ? (row[exIndex] || '').trim() : '';
    if (!english || !japanese) continue;
    const result = addWord(english, japanese, example);
    if (result.added) added++; else duplicates++;
  }
  saveState();
  renderAll();
  showToast(`${added}語の${itemNoun}を追加したよ${duplicates ? `（重複 ${duplicates}語はスキップ）` : ''}。`);
}

function parseBatchText(raw) {
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  let rows;
  if (text.includes('\t')) {
    rows = text.split(/\r?\n/).map((line) => line.split('\t').map((cell) => cell.trim()));
  } else {
    rows = parseCsv(text);
  }
  if (!rows.length) return [];
  const first = rows[0].map((value) => String(value || '').trim().toLowerCase());
  const hasHeader = first.some((value) => ['english', 'word', 'idiom', '英単語', '英熟語', '英語'].includes(value)) || first.some((value) => ['japanese', 'translation', 'meaning', '日本語訳', '日本語', '意味'].includes(value));
  const eIndex = Math.max(0, first.findIndex((value) => ['english', 'word', 'idiom', '英単語', '英熟語', '英語'].includes(value)));
  const jFound = first.findIndex((value) => ['japanese', 'translation', 'meaning', '日本語訳', '日本語', '意味'].includes(value));
  const jIndex = jFound >= 0 ? jFound : 1;
  const exFound = first.findIndex((value) => ['example', 'sentence', '例文'].includes(value));
  const exIndex = exFound >= 0 ? exFound : 2;
  const isIdiom = prefs.appMode === 'idiom';

  return rows.slice(hasHeader ? 1 : 0).map((row) => ({
    english: String(row[eIndex] || '').trim(),
    japanese: String(row[jIndex] || '').trim(),
    example: isIdiom ? String(row[exIndex] || '').trim() : ''
  })).filter((item) => item.english || item.japanese);
}

function renderBatchPreview() {
  const isIdiom = prefs.appMode === 'idiom';
  $('#batchPreviewCount').textContent = `${batchDraft.length}語`;
  $('#batchRows').innerHTML = batchDraft.map((item, index) => {
    const exampleField = isIdiom
      ? `<textarea class="batch-example" aria-label="例文 ${index + 1}" rows="2" maxlength="500" placeholder="例文（任意）">${escapeHtml(item.example || '')}</textarea>`
      : '';
    return `<div class="batch-row ${isIdiom ? 'has-example' : ''}" data-index="${index}"><input class="batch-english" aria-label="英語 ${index + 1}" value="${escapeHtml(item.english)}" maxlength="120"><textarea class="batch-japanese" aria-label="日本語訳 ${index + 1}" rows="2" maxlength="500">${escapeHtml(item.japanese)}</textarea>${exampleField}<button class="mini-button danger batch-remove" type="button" aria-label="${index + 1}行目を削除">削除</button></div>`;
  }).join('');
  $('#batchPreview').classList.toggle('hidden', batchDraft.length === 0);
}

function prepareBatchPreview() {
  const enNoun = prefs.appMode === 'idiom' ? '英熟語' : '英単語';
  batchDraft = parseBatchText($('#batchPasteInput').value);
  if (!batchDraft.length) { showToast(`${enNoun}と日本語訳の一覧を貼り付けてね。`); return; }
  const valid = batchDraft.filter((item) => item.english && item.japanese);
  const invalid = batchDraft.length - valid.length;
  batchDraft = valid;
  if (!batchDraft.length) { showToast(`${enNoun}と日本語訳が両方ある行が見つからなかったよ。`); return; }
  renderBatchPreview();
  if (invalid) showToast(`${invalid}行は英語または日本語訳が空なので除外したよ。`);
}

function commitBatchImport() {
  const isIdiom = prefs.appMode === 'idiom';
  const itemNoun = isIdiom ? '熟語' : '単語';
  const rows = $$('#batchRows .batch-row').map((row) => ({
    english: row.querySelector('.batch-english').value.trim(),
    japanese: row.querySelector('.batch-japanese').value.trim(),
    example: isIdiom && row.querySelector('.batch-example') ? row.querySelector('.batch-example').value.trim() : ''
  })).filter((item) => item.english && item.japanese);
  if (!rows.length) { showToast(`登録できる${itemNoun}がないよ。`); return; }
  const unique = new Set();
  let added = 0; let duplicates = 0; let invalid = 0;
  for (const item of rows) {
    const key = normalizeEnglish(item.english);
    if (!key || !item.japanese) { invalid++; continue; }
    if (unique.has(key)) { duplicates++; continue; }
    unique.add(key);
    const result = addWord(item.english, item.japanese, item.example);
    if (result.added) added++; else duplicates++;
  }
  if (!added) { showToast(`新しく登録できる${itemNoun}はなかったよ（重複 ${duplicates}語）。`); return; }
  saveState();
  renderAll();
  $('#batchPasteInput').value = '';
  batchDraft = [];
  renderBatchPreview();
  showToast(`${added}語の${itemNoun}を登録したよ${duplicates ? `（重複 ${duplicates}語はスキップ）` : ''}${invalid ? `（不備 ${invalid}行）` : ''}。`);
}

function switchAppMode() {
  if (currentSession) {
    if (!confirm('学習中だよ。モードを切り替えると今の学習は中断される。切り替える？')) return;
    currentSession = null;
    setView('home');
  }
  prefs.appMode = prefs.appMode === 'word' ? 'idiom' : 'word';
  savePrefs();
  wordListMode = 'all';
  batchDraft = [];
  renderBatchPreview();
  $('#wordForm').reset();
  translationWasEdited = false;
  applyModeLabels();
  renderAll();
  showToast(prefs.appMode === 'idiom' ? '熟語モードに切り替えたよ。' : '単語モードに切り替えたよ。');
}

function renderAll() {
  applyModeLabels();
  renderHome();
  renderWords();
  renderHistory();
}

$('#modeSwitchButton').addEventListener('click', switchAppMode);
$('#quickAddConfirmToggle').checked = prefs.quickAddConfirm;
$('#quickAddConfirmToggle').addEventListener('change', (e) => {
  prefs.quickAddConfirm = e.target.checked;
  savePrefs();
});
$('#quickAddButton').addEventListener('click', handleQuickAdd);

$$('.chart-range-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    prefs.chartDays = Number(btn.dataset.days) || 7;
    savePrefs();
    renderBarChart();
  });
});

$$('.nav-button').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
const mainViewOrder = ['home', 'words', 'history'];
const pageTrack = $('#pageTrack');
let dragState = null;
let dragMoved = false;
function trackWidth() {
  return $('#appMain').getBoundingClientRect().width || window.innerWidth;
}
function updateTrackPosition(index, offset = 0, animate = true) {
  pageTrack.style.transition = animate ? 'transform 300ms cubic-bezier(.22,.75,.25,1)' : 'none';
  pageTrack.style.transform = `translate3d(calc(${-index * 33.333333}% + ${offset}px), 0, 0)`;
}
$('#appMain').addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (!pageTrack.classList.contains('visible')) return;
  if (event.target.closest('#appHeader, #bottomNav, .bar-chart-wrap')) return;
  dragState = { id: event.pointerId, x: event.clientX, y: event.clientY, index: Number(pageTrack.dataset.index || 0), horizontal: false };
  dragMoved = false;
  pageTrack.style.transition = 'none';
}, true);
window.addEventListener('pointermove', (event) => {
  if (!dragState || dragState.id !== event.pointerId) return;
  const dx = event.clientX - dragState.x;
  const dy = event.clientY - dragState.y;
  if (!dragState.horizontal && Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(dy) * 1.15) dragState.horizontal = true;
  if (!dragState.horizontal) return;
  dragMoved = Math.abs(dx) > 8;
  let offset = dx;
  if ((dragState.index === 0 && dx > 0) || (dragState.index === mainViewOrder.length - 1 && dx < 0)) offset *= 0.28;
  updateTrackPosition(dragState.index, offset, false);
  if (event.cancelable) event.preventDefault();
});
function finishTrackDrag(event, cancelled = false) {
  if (!dragState || dragState.id !== event.pointerId) return;
  const dx = event.clientX - dragState.x;
  const shouldChange = !cancelled && dragState.horizontal && Math.abs(dx) > Math.min(70, trackWidth() * 0.18);
  let nextIndex = dragState.index;
  if (shouldChange) nextIndex = Math.max(0, Math.min(mainViewOrder.length - 1, dragState.index + (dx < 0 ? 1 : -1)));
  dragState = null;
  updateTrackPosition(nextIndex, 0, true);
  if (nextIndex !== Number(pageTrack.dataset.index || 0)) {
    pageTrack.dataset.index = String(nextIndex);
    const view = mainViewOrder[nextIndex];
    $$('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
    $$('.page-track > .view').forEach((section) => {
      const active = section.id === `${view}View`;
      section.classList.toggle('active', active);
      section.hidden = !active;
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (view === 'home') renderHome();
    if (view === 'words') renderWords();
    if (view === 'history') renderHistory();
  }
}
let suppressNextClick = false;
window.addEventListener('pointerup', (event) => {
  const wasDragged = !!(dragState && dragState.id === event.pointerId && dragMoved);
  finishTrackDrag(event);
  if (wasDragged) suppressNextClick = true;
});
window.addEventListener('pointercancel', (event) => finishTrackDrag(event, true));
pageTrack.addEventListener('click', (event) => {
  if (!suppressNextClick) return;
  suppressNextClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);
window.addEventListener('resize', () => updateTrackPosition(Number(pageTrack.dataset.index || 0), 0, false));

$('#wordForm').addEventListener('submit', registerWord);
$('#englishInput').addEventListener('input', () => { translationWasEdited = false; queueTranslation(); });
$('#japaneseInput').addEventListener('input', () => { translationWasEdited = true; });
$('#wordSearch').addEventListener('input', renderWords);

$('#batchPreviewButton').addEventListener('click', prepareBatchPreview);
$('#batchCancelButton').addEventListener('click', () => { batchDraft = []; renderBatchPreview(); });
$('#batchImportButton').addEventListener('click', commitBatchImport);
$('#batchRows').addEventListener('click', (event) => {
  const button = event.target.closest('.batch-remove');
  if (!button) return;
  const row = button.closest('.batch-row');
  batchDraft.splice(Number(row.dataset.index), 1);
  renderBatchPreview();
});

$('#wordFilterToggle').addEventListener('click', () => { wordListMode = wordListMode === 'all' ? 'wrong' : 'all'; renderWords(); });
$('#wordList').addEventListener('click', handleWordAction);
$('#editForm').addEventListener('submit', saveEdit);
$('#startNormalButton').addEventListener('click', () => startSession('normal'));
$('#startReviewButton').addEventListener('click', () => startSession('review'));
$('#revealButton').addEventListener('click', revealAnswer);
$$('.rating-button').forEach((button) => button.addEventListener('click', () => rateCurrentWord(button.dataset.rating)));
$('#startTestButton').addEventListener('click', () => startSession('test'));
$('#resultBreakdown').addEventListener('click', (event) => {
  const button = event.target.closest('[data-result-group]');
  if (!button) return;
  const panel = $(`#resultWords-${button.dataset.resultGroup}`);
  const opening = panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !opening);
  button.setAttribute('aria-expanded', String(opening));
});
$('#leaveStudyButton').addEventListener('click', () => {
  if (confirm('この学習を終了する？ここまでの判定は保存されているよ。')) {
    currentSession = null;
    setView('home');
  }
});
$('#resultHomeButton').addEventListener('click', () => setView('home'));
$('#resultRepeatButton').addEventListener('click', () => { setView('home'); startSession(lastCompletedMode); });
$('#resultReviewButton').addEventListener('click', () => { setView('home'); startSession('review'); });
$('#homeBackupButton').addEventListener('click', downloadBackup);
$('#homeImportButton').addEventListener('click', () => $('#importInput').click());
$('#settingsExportButton').addEventListener('click', downloadBackup);
$('#importInput').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (file) {
    try { await importCsv(file); } catch (error) { console.error(error); showToast('CSVを読み込めなかったよ。形式を確認してね。'); }
  }
  event.target.value = '';
});
$('#settingsButton').addEventListener('click', () => $('#settingsDialog').showModal());
$('#resetDataButton').addEventListener('click', () => {
  const itemNoun = prefs.appMode === 'idiom' ? '熟語' : '単語';
  if (confirm(`本当に${itemNoun}モードのすべてのデータと学習記録を削除する？この操作は取り消せないよ。`)) {
    states[prefs.appMode] = freshState();
    saveState();
    $('#settingsDialog').close();
    renderAll();
    setView('home');
    showToast(`${itemNoun}モードのデータを削除したよ。`);
  }
});

renderAll();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js?v=14').catch((error) => console.warn('Service Workerを登録できませんでした。', error)));
}
