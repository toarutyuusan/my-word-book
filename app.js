'use strict';

const STORAGE_KEY = 'my-word-book-v1';
const REVIEW_INTERVAL_HOURS = [24, 72, 168, 336, 720];
const WRONG_REVIEW_HOURS = 4;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function makeId() {
  return (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
function freshState() { return { version: 1, words: [], sessions: [], exposure: { main: [], review: [] } }; }
function loadState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (parsed && Array.isArray(parsed.words) && Array.isArray(parsed.sessions)) {
      if (!parsed.exposure || typeof parsed.exposure !== 'object') parsed.exposure = { main: [], review: [] };
      if (!Array.isArray(parsed.exposure.main)) parsed.exposure.main = [];
      if (!Array.isArray(parsed.exposure.review)) parsed.exposure.review = [];
      return parsed;
    }
  } catch (error) { console.warn('保存データを読み込めませんでした。', error); }
  return freshState();
}
let state = loadState();
let currentSession = null;
let lastCompletedMode = 'normal';
let translationTimer = null;
let translationController = null;
let toastTimer = null;
let translationWasEdited = false;
let wordListMode = 'all';

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    showToast('保存できなかったよ。CSVバックアップを確認してね。');
    console.error(error);
    return false;
  }
}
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
function activeWords() { return state.words.filter((word) => word.status !== 'mastered'); }
function dueWords() { return activeWords().filter((word) => word.dueAt && new Date(word.dueAt).getTime() <= Date.now()); }
function wordStatusLabel(word) {
  if (word.status === 'mastered') return '覚え切れた';
  if (!word.lastReviewedAt) return '未学習';
  if (word.dueAt && new Date(word.dueAt).getTime() <= Date.now()) return '復習期限';
  return '学習中';
}
function setView(view) {
  const mainViews = ['home', 'words', 'history'];
  const isMainView = mainViews.includes(view);
  const track = $('#pageTrack');
  const nextIndex = mainViews.indexOf(view);

  $$('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  if (isMainView) {
    track.classList.add('visible');
    $$('.page-track > .view').forEach((section) => section.classList.toggle('active', section.id === `${view}View`));
    track.style.transform = `translate3d(${-nextIndex * 33.333333}%, 0, 0)`;
    track.dataset.index = String(nextIndex);
  } else {
    track.classList.remove('visible');
    $$('.view:not(.page-track .view)').forEach((section) => section.classList.toggle('active', section.id === `${view}View`));
  }

  $('#appMain').focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (view === 'home') renderHome();
  if (view === 'words') renderWords();
  if (view === 'history') renderHistory();
}

function renderHome() {
  const due = dueWords();
  $('#homeWordCount').textContent = state.words.length;
  $('#homeDueCount').textContent = due.length;
  $('#homeMasteredCount').textContent = state.words.filter((word) => word.status === 'mastered').length;
  $('#reviewDescription').textContent = `復習待ち ${due.length}語`;
  $('#normalDescription').textContent = `学習対象 ${activeWords().length}語`;
  $('#testDescription').textContent = `全登録単語 ${state.words.length}語`;
  $('#startTestButton').disabled = state.words.length === 0;
  $('#startReviewButton').disabled = due.length === 0;
  $('#reviewTag').textContent = due.length ? `${due.length}語待ち` : '今はなし';
}
function recentlyWrongWords() {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  return state.words.filter((word) => (word.history || []).some((item) => {
    if (item.result !== 'wrong' || !item.at) return false;
    const timestamp = new Date(item.at).getTime();
    return Number.isFinite(timestamp) && timestamp >= cutoff && timestamp <= Date.now();
  }));
}
function renderWords() {
  const query = $('#wordSearch').value.trim().toLocaleLowerCase();
  const isWrongMode = wordListMode === 'wrong';
  const sourceWords = isWrongMode ? recentlyWrongWords() : state.words;
  const words = sourceWords.filter((word) => `${word.english} ${word.japanese}`.toLocaleLowerCase().includes(query));
  $('#wordListCount').textContent = `${words.length}語`;
  $('#wordFilterToggle').setAttribute('aria-pressed', String(isWrongMode));
  $('#wordFilterToggle').setAttribute('aria-label', isWrongMode ? '全ての単語を表示' : '直近7日間に間違えた単語を表示');
  $('#wordFilterLabel').textContent = isWrongMode ? '全ての単語' : '忘れやすい単語';
  if (!words.length) {
    const emptyText = query ? '検索に一致する単語がないよ。' : isWrongMode ? '直近7日間に間違えた単語はないよ。' : state.words.length ? '単語が見つからないよ。' : 'まだ単語が登録されていないよ。<br>上のフォームから登録してね。';
    $('#wordList').innerHTML = `<div class="empty-state">${emptyText}</div>`;
    return;
  }
  $('#wordList').innerHTML = words.slice().sort((a,b) => a.english.localeCompare(b.english)).map((word) => {
    const status = wordStatusLabel(word);
    const next = word.dueAt && word.status !== 'mastered' ? `・次回 ${formatDate(word.dueAt, true)}` : '';
    return `<article class="word-item"><div class="word-main"><strong>${escapeHtml(word.english)}</strong><small>${escapeHtml(word.japanese)}</small><span class="word-meta">${escapeHtml(status)}${escapeHtml(next)} ・ 正解 ${word.correctCount || 0} / 不正解 ${word.wrongCount || 0}</span></div><div class="word-actions">${word.status === 'mastered' ? `<button class="mini-button reactivate" data-action="reactivate" data-id="${escapeHtml(word.id)}">戻す</button>` : ''}<button class="mini-button" data-action="edit" data-id="${escapeHtml(word.id)}">編集</button><button class="mini-button danger" data-action="delete" data-id="${escapeHtml(word.id)}">削除</button></div></article>`;
  }).join('');
}
function renderHistory() {
  const allHistory = state.words.flatMap((word) => (word.history || []).map((item) => ({ ...item, wordId: word.id })));
  const correct = allHistory.filter((item) => item.result === 'correct').length;
  const wrong = allHistory.filter((item) => item.result === 'wrong').length;
  const mastered = allHistory.filter((item) => item.result === 'mastered').length;
  const studied = new Set(allHistory.map((item) => item.wordId)).size;
  $('#historyStudied').textContent = studied;
  $('#historyCorrect').textContent = correct;
  $('#historySummary').textContent = `${attempts + mastered}回の判定・${state.sessions.length}回の学習を記録しているよ。`;
  $('#progressCorrect').textContent = correct;
  $('#progressWrong').textContent = wrong;
  $('#progressMastered').textContent = mastered;
  const sessions = state.sessions.slice().reverse();
  $('#sessionList').innerHTML = sessions.length ? sessions.map((session) => `<article class="session-item"><div><strong>${escapeHtml(formatDate(session.date, true))} ・ ${session.mode === 'review' ? '復習学習' : session.mode === 'test' ? '全単語テスト' : '通常学習'}</strong><small>${session.total}問 ・ 覚え切れた ${session.mastered}語</small></div><div class="session-result">正解 ${session.correct} / 不正解 ${session.wrong}</div></article>`).join('') : '<div class="empty-state">まだ学習記録がないよ。<br>学習を終えると、ここに記録されるよ。</div>';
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
  const english = $('#englishInput').value.trim();
  if (!english) { $('#translationStatus').textContent = '英単語を入力すると自動翻訳するよ。'; return; }
  if (translationWasEdited) { $('#translationStatus').textContent = '日本語訳を手動編集済み。必要ならそのまま使えるよ。'; return; }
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
function normalizeEnglish(value) { return value.trim().toLocaleLowerCase().replace(/\s+/g, ' '); }
function addWord(english, japanese) {
  const normalized = normalizeEnglish(english);
  const existing = state.words.find((word) => normalizeEnglish(word.english) === normalized);
  if (existing) return { added: false, existing };
  state.words.push({ id: makeId(), english: english.trim(), japanese: japanese.trim(), status: 'new', createdAt: new Date().toISOString(), dueAt: null, intervalStep: -1, correctCount: 0, wrongCount: 0, lastReviewedAt: null, lastPresentedAt: null, history: [] });
  return { added: true };
}
function registerWord(event) {
  event.preventDefault();
  const english = $('#englishInput').value.trim();
  const japanese = $('#japaneseInput').value.trim();
  if (!english || !japanese) return;
  const result = addWord(english, japanese);
  if (!result.added) {
    const useExisting = confirm(`「${result.existing.english}」はすでに登録されているよ。既存の単語を編集する？`);
    if (useExisting) openEdit(result.existing.id);
    return;
  }
  saveState();
  $('#wordForm').reset();
  translationWasEdited = false;
  $('#translationStatus').textContent = '英単語を入力すると自動翻訳するよ。';
  showToast('単語を登録したよ。');
  renderWords(); renderHome();
}
function openEdit(id) {
  const word = state.words.find((item) => item.id === id);
  if (!word) return;
  $('#editId').value = word.id;
  $('#editEnglish').value = word.english;
  $('#editJapanese').value = word.japanese;
  $('#editDialog').showModal();
}
function saveEdit(event) {
  event.preventDefault();
  const word = state.words.find((item) => item.id === $('#editId').value);
  const english = $('#editEnglish').value.trim();
  const japanese = $('#editJapanese').value.trim();
  if (!word || !english || !japanese) return;
  const duplicate = state.words.find((item) => item.id !== word.id && normalizeEnglish(item.english) === normalizeEnglish(english));
  if (duplicate) { showToast('同じ英単語がすでに登録されているよ。'); return; }
  word.english = english; word.japanese = japanese;
  saveState(); $('#editDialog').close(); renderWords(); showToast('変更を保存したよ。');
}
function handleWordAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const { action, id } = button.dataset;
  const word = state.words.find((item) => item.id === id);
  if (!word) return;
  if (action === 'edit') openEdit(id);
  if (action === 'delete' && confirm(`「${word.english}」を削除する？学習履歴も削除されるよ。`)) {
    state.words = state.words.filter((item) => item.id !== id); saveState(); renderWords(); renderHome(); renderHistory(); showToast('単語を削除したよ。');
  }
  if (action === 'reactivate') {
    word.status = 'new'; word.dueAt = null; word.intervalStep = -1; word.lastReviewedAt = null; saveState(); renderWords(); renderHome(); showToast('学習対象に戻したよ。');
  }
}

function sampleWords(words, count) {
  const copy = words.slice();
  for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy.slice(0, count);
}
function exposureKeyForMode(mode) { return mode === 'review' ? 'review' : 'main'; }
function chooseStudyWords(mode) {
  const pool = mode === 'review' ? dueWords() : mode === 'test' ? state.words.slice() : activeWords();
  if (!pool.length) return [];
  const key = exposureKeyForMode(mode);
  if (!state.exposure || typeof state.exposure !== 'object') state.exposure = { main: [], review: [] };
  if (!Array.isArray(state.exposure[key])) state.exposure[key] = [];
  const eligibleIds = new Set(pool.map((word) => word.id));
  let seen = new Set(state.exposure[key].filter((id) => eligibleIds.has(id)));
  const threshold = Math.ceil(pool.length * 2 / 3);
  if (seen.size >= threshold) {
    seen = new Set();
    state.exposure[key] = [];
    saveState();
  }
  const unseen = pool.filter((word) => !seen.has(word.id));
  // まだ一度も出ていない単語、または最後に出てから長い単語を優先する。
  // 同じ経過状況の単語同士はランダムに並べ、偏りを抑える。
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
  const candidates = chooseStudyWords(mode);
  if (!candidates.length) {
    showToast(mode === 'review' ? '今は復習期限の単語がないよ。' : '出題できる単語がないよ。');
    return;
  }
  currentSession = { mode, wordIds: candidates.map((word) => word.id), index: 0, phase: 'first', retryIds: [], results: [], startedAt: new Date().toISOString() };
  renderQuestion(); setView('study');
}

function renderQuestion() {
  if (!currentSession) return;
  const word = state.words.find((item) => item.id === currentSession.wordIds[currentSession.index]);
  if (!word) { finishSession(); return; }
  if (currentSession.phase === 'first') {
    const key = exposureKeyForMode(currentSession.mode);
    if (!state.exposure || typeof state.exposure !== 'object') state.exposure = { main: [], review: [] };
    if (!Array.isArray(state.exposure[key])) state.exposure[key] = [];
    if (!state.exposure[key].includes(word.id)) state.exposure[key].push(word.id);
    word.lastPresentedAt = new Date().toISOString();
    saveState();
  }
  const current = currentSession.index + 1;
  const total = currentSession.wordIds.length;
  $('#studyModeLabel').textContent = currentSession.mode === 'review' ? '復習学習' : currentSession.mode === 'test' ? '全単語テスト' : '通常学習';
  $('#questionPhaseLabel').textContent = currentSession.phase === 'retry' ? '間違えた単語の再出題' : '最初の10問';
  $('#masteredRatingButton').classList.toggle('hidden', currentSession.mode === 'test' || currentSession.phase === 'retry');
  $('#selfCheckPrompt').textContent = currentSession.mode === 'test' ? '意味を思い出せたか判定してね。' : '自分の答えに近いものを選んでね。';
  $('#questionNumber').textContent = `QUESTION ${current} / ${total}`;
  $('#remainingCount').textContent = `あと${total - current + 1}問`;
  $('#studyProgressFill').style.width = `${(currentSession.index / total) * 100}%`;
  $('#questionWord').textContent = word.english;
  $('#questionAnswer').textContent = word.japanese;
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
  if (currentSession.mode === 'test' && !['correct','wrong'].includes(rating)) return;
  if (currentSession.phase === 'retry' && !['correct','wrong'].includes(rating)) return;
  const word = state.words.find((item) => item.id === currentSession.wordIds[currentSession.index]);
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
    saveState();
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
  const results = currentSession.results;
  const record = {
    id: makeId(), date: new Date().toISOString(), mode: currentSession.mode, total: results.length,
    correct: results.filter((item) => item.rating === 'correct').length,
    wrong: results.filter((item) => item.rating === 'wrong').length,
    mastered: results.filter((item) => item.rating === 'mastered').length,
    results
  };
  state.sessions.push(record); saveState();
  lastCompletedMode = record.mode;
  const modeName = record.mode === 'review' ? '復習学習' : record.mode === 'test' ? '全単語テスト' : '通常学習';
  $('#resultModeText').textContent = `${modeName}が終了したよ。`;
  $('#resultTotal').textContent = record.total;
  $('#resultCorrect').textContent = record.correct;
  $('#resultWrong').textContent = record.wrong;
  const groups = [
    ['correct','正解',record.correct], ['wrong','不正解',record.wrong], ['mastered','覚え切れた',record.mastered]
  ];
  $('#resultBreakdown').innerHTML = groups.map(([key,label,count]) => {
    const words = results.filter((item) => item.rating === key).map((item) => state.words.find((word) => word.id === item.wordId)).filter(Boolean);
    const list = words.length ? `<div class="result-word-list hidden" id="resultWords-${key}"><div class="result-word-heading"><span>英語</span><span>日本語</span></div>${words.map((word) => `<div class="result-word-row"><span>${escapeHtml(word.english)}</span><span>${escapeHtml(word.japanese)}</span></div>`).join('')}</div>` : `<div class="result-word-list hidden" id="resultWords-${key}"><p>該当する単語はないよ。</p></div>`;
    return `<div class="result-line"><span>${label}</span><strong><button class="result-expand" type="button" data-result-group="${key}" aria-expanded="false" aria-label="${label}の単語一覧を開く"><span class="word-filter-chevron" aria-hidden="true"></span></button> ${count}語</strong></div>${list}`;
  }).join('');
  currentSession = null;
  setView('result');
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function makeBackupCsv() {
  const headers = ['record_type','id','english','japanese','status','created_at','due_at','interval_step','correct_count','wrong_count','last_reviewed_at','history_json','session_date','session_mode','session_total','session_correct','session_wrong','session_mastered','session_results_json','last_presented_at','exposure_json'];
  const rows = [headers];
  state.words.forEach((word) => rows.push(['word',word.id,word.english,word.japanese,word.status,word.createdAt,word.dueAt,word.intervalStep,word.correctCount,word.wrongCount,word.lastReviewedAt,JSON.stringify(word.history || []),'','','','','','','',word.lastPresentedAt || '', '']));
  state.sessions.forEach((session) => rows.push(['session',session.id,'','','','','','','','','','',session.date,session.mode,session.total,session.correct,session.wrong,session.mastered,JSON.stringify(session.results || []),'','']));
  rows.push(['exposure','','','','','','','','','','','','','','','','','','','',JSON.stringify(state.exposure || { main: [], review: [] })]);
  return '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
}
function downloadBackup() {
  const blob = new Blob([makeBackupCsv()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `my-word-book-backup-${todayKey()}.csv`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
  showToast('CSVバックアップを書き出したよ。');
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
function parseJsonOr(value, fallback) { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } }
async function importCsv(file) {
  const text = (await file.text()).replace(/^\uFEFF/, '');
  const rows = parseCsv(text);
  if (rows.length < 2) { showToast('CSVに読み込めるデータがないよ。'); return; }
  const headers = rows[0].map((value) => value.trim().toLowerCase());
  const typeIndex = headers.indexOf('record_type');
  if (typeIndex >= 0) {
    const col = (name) => headers.indexOf(name);
    const importedWords = []; const importedSessions = []; let importedExposure = { main: [], review: [] };
    for (const row of rows.slice(1)) {
      if (row[typeIndex] === 'word') {
        const english = row[col('english')] || ''; const japanese = row[col('japanese')] || '';
        if (!english.trim() || !japanese.trim()) continue;
        importedWords.push({
          id: row[col('id')] || makeId(), english, japanese,
          status: ['new','learning','mastered'].includes(row[col('status')]) ? row[col('status')] : 'new',
          createdAt: row[col('created_at')] || new Date().toISOString(), dueAt: row[col('due_at')] || null,
          intervalStep: Number(row[col('interval_step')] ?? -1), correctCount: Number(row[col('correct_count')] || 0),
          wrongCount: Number(row[col('wrong_count')] || 0), lastReviewedAt: row[col('last_reviewed_at')] || null,
          lastPresentedAt: (col('last_presented_at') >= 0 ? row[col('last_presented_at')] : '') || null,
          history: parseJsonOr(row[col('history_json')], [])
        });
      } else if (row[typeIndex] === 'exposure') {
        const parsedExposure = parseJsonOr(col('exposure_json') >= 0 ? row[col('exposure_json')] : '', null);
        if (parsedExposure && typeof parsedExposure === 'object') importedExposure = { main: Array.isArray(parsedExposure.main) ? parsedExposure.main : [], review: Array.isArray(parsedExposure.review) ? parsedExposure.review : [] };
      } else if (row[typeIndex] === 'session') {
        importedSessions.push({ id: row[col('id')] || makeId(), date: row[col('session_date')] || new Date().toISOString(), mode: ['normal','review','test'].includes(row[col('session_mode')]) ? row[col('session_mode')] : 'normal', total: Number(row[col('session_total')] || 0), correct: Number(row[col('session_correct')] || 0), wrong: Number(row[col('session_wrong')] || 0), mastered: Number(row[col('session_mastered')] || 0), results: parseJsonOr(row[col('session_results_json')], []) });
      }
    }
    if (!confirm(`バックアップを復元するよ。現在の${state.words.length}語の単語と学習記録は置き換わる。続ける？`)) return;
    state = { version: 1, words: importedWords, sessions: importedSessions, exposure: importedExposure };
    saveState(); renderAll(); showToast(`${importedWords.length}語と学習記録を復元したよ。`); return;
  }
  const englishIndex = headers.findIndex((value) => ['english','word','英単語','英語'].includes(value));
  const japaneseIndex = headers.findIndex((value) => ['japanese','translation','meaning','日本語訳','日本語','意味'].includes(value));
  const start = englishIndex >= 0 && japaneseIndex >= 0 ? 1 : 0;
  const eIndex = englishIndex >= 0 ? englishIndex : 0;
  const jIndex = japaneseIndex >= 0 ? japaneseIndex : 1;
  let added = 0; let duplicates = 0;
  for (const row of rows.slice(start)) {
    const english = (row[eIndex] || '').trim(); const japanese = (row[jIndex] || '').trim();
    if (!english || !japanese) continue;
    const result = addWord(english, japanese);
    if (result.added) added++; else duplicates++;
  }
  saveState(); renderAll(); showToast(`${added}語を追加したよ${duplicates ? `（重複 ${duplicates}語はスキップ）` : ''}。`);
}

let batchDraft = [];
function parseBatchText(raw) {
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  let rows;
  if (text.includes('\t')) {
    rows = text.split(/\r?\n/).map((line) => {
      const index = line.indexOf('\t');
      return index < 0 ? [line.trim(), ''] : [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    });
  } else {
    rows = parseCsv(text);
  }
  if (!rows.length) return [];
  const first = rows[0].map((value) => String(value || '').trim().toLowerCase());
  const hasHeader = first.some((value) => ['english','word','英単語','英語'].includes(value)) || first.some((value) => ['japanese','translation','meaning','日本語訳','日本語','意味'].includes(value));
  const eIndex = Math.max(0, first.findIndex((value) => ['english','word','英単語','英語'].includes(value)));
  const jFound = first.findIndex((value) => ['japanese','translation','meaning','日本語訳','日本語','意味'].includes(value));
  const jIndex = jFound >= 0 ? jFound : 1;
  return rows.slice(hasHeader ? 1 : 0).map((row) => ({ english: String(row[eIndex] || '').trim(), japanese: String(row[jIndex] || '').trim() })).filter((item) => item.english || item.japanese);
}
function renderBatchPreview() {
  $('#batchPreviewCount').textContent = `${batchDraft.length}語`;
  $('#batchRows').innerHTML = batchDraft.map((item, index) => `<div class="batch-row" data-index="${index}"><input class="batch-english" aria-label="英単語 ${index + 1}" value="${escapeHtml(item.english)}" maxlength="120"><textarea class="batch-japanese" aria-label="日本語訳 ${index + 1}" rows="2" maxlength="500">${escapeHtml(item.japanese)}</textarea><button class="mini-button danger batch-remove" type="button" aria-label="${index + 1}行目を削除">削除</button></div>`).join('');
  $('#batchPreview').classList.toggle('hidden', batchDraft.length === 0);
}
function prepareBatchPreview() {
  batchDraft = parseBatchText($('#batchPasteInput').value);
  if (!batchDraft.length) { showToast('英単語と日本語訳の一覧を貼り付けてね。'); return; }
  const valid = batchDraft.filter((item) => item.english && item.japanese);
  const invalid = batchDraft.length - valid.length;
  batchDraft = valid;
  if (!batchDraft.length) { showToast('英単語と日本語訳が両方ある行が見つからなかったよ。'); return; }
  renderBatchPreview();
  if (invalid) showToast(`${invalid}行は英語または日本語訳が空なので除外したよ。`);
}
function commitBatchImport() {
  const rows = $$('#batchRows .batch-row').map((row) => ({ english: row.querySelector('.batch-english').value.trim(), japanese: row.querySelector('.batch-japanese').value.trim() })).filter((item) => item.english && item.japanese);
  if (!rows.length) { showToast('登録できる単語がないよ。'); return; }
  const unique = new Set();
  let added = 0; let duplicates = 0; let invalid = 0;
  for (const item of rows) {
    const key = normalizeEnglish(item.english);
    if (!key || !item.japanese) { invalid++; continue; }
    if (unique.has(key)) { duplicates++; continue; }
    unique.add(key);
    const result = addWord(item.english, item.japanese);
    if (result.added) added++; else duplicates++;
  }
  if (!added) { showToast(`新しく登録できる単語はなかったよ（重複 ${duplicates}語）。`); return; }
  saveState(); renderAll();
  $('#batchPasteInput').value = ''; batchDraft = []; renderBatchPreview();
  showToast(`${added}語を登録したよ${duplicates ? `（重複 ${duplicates}語はスキップ）` : ''}${invalid ? `（不備 ${invalid}行）` : ''}。`);
}

function renderAll() { renderHome(); renderWords(); renderHistory(); }

// Navigation and controls
$$('.nav-button').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
const mainViewOrder = ['home', 'words', 'history'];
const pageTrack = $('#pageTrack');
let dragState = null;
let dragMoved = false;
function trackWidth() { return $('#appMain').getBoundingClientRect().width || window.innerWidth; }
function updateTrackPosition(index, offset = 0, animate = true) {
  pageTrack.style.transition = animate ? 'transform 300ms cubic-bezier(.22,.75,.25,1)' : 'none';
  pageTrack.style.transform = `translate3d(calc(${-index * 33.333333}% + ${offset}px), 0, 0)`;
}
$('#appMain').addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (!pageTrack.classList.contains('visible')) return;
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
  const min = dragState.index === mainViewOrder.length - 1 ? -trackWidth() * dragState.index : -trackWidth() * dragState.index;
  let offset = dx;
  if ((dragState.index === 0 && dx > 0) || (dragState.index === mainViewOrder.length - 1 && dx < 0)) offset *= .28;
  updateTrackPosition(dragState.index, offset, false);
  if (event.cancelable) event.preventDefault();
});
function finishTrackDrag(event, cancelled = false) {
  if (!dragState || dragState.id !== event.pointerId) return;
  const dx = event.clientX - dragState.x;
  const shouldChange = !cancelled && dragState.horizontal && Math.abs(dx) > Math.min(70, trackWidth() * .18);
  let nextIndex = dragState.index;
  if (shouldChange) nextIndex = Math.max(0, Math.min(mainViewOrder.length - 1, dragState.index + (dx < 0 ? 1 : -1)));
  dragState = null;
  updateTrackPosition(nextIndex, 0, true);
  if (nextIndex !== Number(pageTrack.dataset.index || 0)) {
    pageTrack.dataset.index = String(nextIndex);
    const view = mainViewOrder[nextIndex];
    $$('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
    $$('.page-track > .view').forEach((section) => section.classList.toggle('active', section.id === `${view}View`));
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

$$('[data-view="words"].secondary-button').forEach((button) => button.addEventListener('click', () => setView('words')));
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
  button.setAttribute('aria-label', `${button.parentElement.textContent.trim().replace(/\d+語$/, '')}の単語一覧を${opening ? '閉じる' : '開く'}`);
});
$('#leaveStudyButton').addEventListener('click', () => { if (confirm('この学習を終了する？ここまでの判定は保存されているよ。')) { currentSession = null; setView('home'); } });
$('#resultHomeButton').addEventListener('click', () => setView('home'));
$('#resultRepeatButton').addEventListener('click', () => { setView('home'); startSession(lastCompletedMode); });
$('#resultReviewButton').addEventListener('click', () => { setView('home'); startSession('review'); });
$('#exportButton').addEventListener('click', downloadBackup);
$('#homeBackupButton').addEventListener('click', downloadBackup);
$('#homeImportButton').addEventListener('click', () => $('#importInput').click());
$('#settingsExportButton').addEventListener('click', downloadBackup);
$('#importInput').addEventListener('change', async (event) => { const file = event.target.files?.[0]; if (file) { try { await importCsv(file); } catch (error) { console.error(error); showToast('CSVを読み込めなかったよ。形式を確認してね。'); } } event.target.value = ''; });
$('#settingsButton').addEventListener('click', () => $('#settingsDialog').showModal());
$('#resetDataButton').addEventListener('click', () => {
  if (confirm('本当にすべての単語と学習記録を削除する？この操作は取り消せないよ。')) {
    state = freshState(); saveState(); $('#settingsDialog').close(); renderAll(); setView('home'); showToast('すべてのデータを削除したよ。');
  }
});

renderAll();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((error) => console.warn('Service Workerを登録できませんでした。', error)));
}
