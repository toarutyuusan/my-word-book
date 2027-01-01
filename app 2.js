'use strict';

const STORAGE_KEYS = {
 word: 'my-word-book-v1',
 idiom: 'my-word-book-idioms-v1'
};
const PREF_KEY = 'my-word-book-prefs-v1';
const REVIEW_INTERVAL_HOURS = new Array(24, 72, 168, 336, 720);
const WRONG_REVIEW_HOURS = 4;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function makeId() {
 return (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
function freshState() {
 return { version: 1, words: new Array(), sessions: new Array(), exposure: { main: new Array(), review: new Array() } };
}
function loadModeState(mode) {
 try {
   const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS[mode]));
   if (parsed && Array.isArray(parsed.words) && Array.isArray(parsed.sessions)) {
     if (!parsed.exposure || typeof parsed.exposure !== 'object') parsed.exposure = { main: new Array(), review: new Array() };
     if (!Array.isArray(parsed.exposure.main)) parsed.exposure.main = new Array();
     if (!Array.isArray(parsed.exposure.review)) parsed.exposure.review = new Array();
     return parsed;
   }
 } catch (error) {
   console.warn('?????????????????', error);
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
       chartDays: new Array(7, 14, 30).includes(Number(parsed.chartDays)) ? Number(parsed.chartDays) : 7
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
   showToast('??????????CSV?????????????');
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
let batchDraft = new Array();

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
 if (!value) return '-';
 const date = new Date(value);
 if (Number.isNaN(date.getTime())) return '-';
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
 if (word.status === 'mastered') return '?????';
 if (!word.lastReviewedAt) return '???';
 if (word.dueAt && new Date(word.dueAt).getTime() <= Date.now()) return '????';
 return '???';
}

function applyModeLabels() {
 const isIdiom = prefs.appMode === 'idiom';
 const itemNoun = isIdiom ? '??' : '??';
 const enNoun = isIdiom ? '???' : '???';
 const unit = isIdiom ? 'idioms' : 'words';

 const switchBtn = $('#modeSwitchButton');
 switchBtn.textContent = isIdiom ? '??????' : '??????';
 switchBtn.classList.toggle('idiom-active', isIdiom);

 $('#navWordsButton').textContent = `${itemNoun}??`;

 $('#homeEyebrow').textContent = isIdiom ? 'IDIOM MODE' : 'WORD MODE';
 $('#homeTitle').textContent = isIdiom ? '?????' : '?????';
 $('#homeSubtitle').textContent = isIdiom ? '???????????????????' : '??????????????????';

 $('#reviewModeDesc').textContent = `???????${itemNoun}?????${itemNoun}????????`;
 $('#normalModeDesc').textContent = `?????${itemNoun}????????${itemNoun}??????????`;
 $('#testTag').textContent = `???${itemNoun}`;
 $('#testModeTitle').textContent = `?${itemNoun}???`;
 $('#testModeDesc').textContent = `?????${itemNoun}?????????${itemNoun}??10?????????${itemNoun}?????????????`;

 $('#wordsEyebrow').textContent = isIdiom ? 'IDIOM LIBRARY' : 'WORD LIBRARY';
 $('#wordsPageTitle').textContent = `${itemNoun}??`;
 $('#wordsPageSubtitle').textContent = `${enNoun}?????????????????????`;
 $('#libTotalLabel').textContent = `??${itemNoun}`;
 $('#libTotalUnit').textContent = unit;
 $('#libDueUnit').textContent = unit;
 $('#libMasteredUnit').textContent = unit;

 $('#registerPanelTitle').textContent = `${itemNoun}???`;
 $('#registerPanelDesc').textContent = `${enNoun}?????????????????`;
 $('#englishInputLabel').textContent = enNoun;
 $('#englishInput').placeholder = isIdiom ? '?: look forward to' : '?: introduce';
 $('#japaneseInput').placeholder = isIdiom ? '?: ~???????' : '?: ~??????????';
 $('#exampleInputGroup').classList.toggle('hidden', !isIdiom);
 if (!$('#englishInput').value.trim()) {
   $('#translationStatus').textContent = `${enNoun}??????????????`;
   $('#translationStatus').className = 'translation-status';
 }
 $('#registerSubmitButton').textContent = `${itemNoun}?????`;
 $('#batchPanelTitle').textContent = `????${itemNoun}?????`;
 $('#batchPasteLabel').textContent = isIdiom
   ? '???????????(??????CSV??)'
   : '????????(??????CSV??)';
 $('#batchPasteInput').placeholder = isIdiom
   ? '1????1??????????????????????(??????)?'
   : '1????1?????????????????';
 $('#batchPasteHint').textContent = isIdiom
   ? '1????1???????[TAB]????[TAB]????3?(???2?)??????????????'
   : '1????1?????????????????ChatGPT?????????????????';

 $('#wordListHeading').textContent = `?????${itemNoun}`;
 $('#wordFilterLabel').textContent = wordListMode === 'wrong' ? `???${itemNoun}` : `?????${itemNoun}`;

 $('#chartPanelTitle').textContent = `??????${itemNoun}?`;
 $('#questionEyebrow').textContent = isIdiom ? 'ENGLISH IDIOM' : 'ENGLISH WORD';
 $('#editDialogTitle').textContent = `${itemNoun}???`;
 $('#editEnglishLabel').textContent = enNoun;
 $('#editExampleGroup').classList.toggle('hidden', !isIdiom);
}

function setView(view) {
 const mainViews = new Array('home', 'words', 'history');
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
 const itemNoun = prefs.appMode === 'idiom' ? '??' : '??';

 $('#todayDateChip').textContent = formatDate(new Date().toISOString());
 $('#reviewDescription').textContent = `???? ${due.length}?`;
 $('#normalDescription').textContent = `???? ${activeWords().length}?`;
 $('#testDescription').textContent = `???${itemNoun} ${st.words.length}?`;
 $('#startTestButton').disabled = st.words.length === 0;
 $('#startReviewButton').disabled = due.length === 0;
 $('#reviewTag').textContent = due.length ? `${due.length}???` : '????';
}

function recentlyWrongWords() {
 const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
 return currentState().words.filter((word) => (word.history || new Array()).some((item) => {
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
 const itemNoun = isIdiom ? '??' : '??';

 $('#libWordCount').textContent = st.words.length;
 $('#libDueCount').textContent = due.length;
 $('#libMasteredCount').textContent = masteredCount;

 const query = $('#wordSearch').value.trim().toLocaleLowerCase();
 const isWrongMode = wordListMode === 'wrong';
 const sourceWords = isWrongMode ? recentlyWrongWords() : st.words;
 const words = sourceWords.filter((word) => `${word.english} ${word.japanese} ${word.example || ''}`.toLocaleLowerCase().includes(query));

 $('#wordListCount').textContent = `${words.length}?`;
 $('#wordFilterToggle').setAttribute('aria-pressed', String(isWrongMode));
 $('#wordFilterToggle').setAttribute('aria-label', isWrongMode ? `???${itemNoun}???` : `??7???????${itemNoun}???`);
 $('#wordFilterLabel').textContent = isWrongMode ? `???${itemNoun}` : `?????${itemNoun}`;

 if (!words.length) {
   const emptyText = query
     ? `???????${itemNoun}?????`
     : isWrongMode
       ? `??7???????${itemNoun}?????`
       : st.words.length
         ? `${itemNoun}?????????`
         : `??${itemNoun}???????????<br>??????????????`;
   $('#wordList').innerHTML = `<div class="empty-state">${emptyText}</div>`;
   return;
 }

 $('#wordList').innerHTML = words.slice().sort((a, b) => a.english.localeCompare(b.english)).map((word) => {
   const status = wordStatusLabel(word);
   const next = word.dueAt && word.status !== 'mastered' ? `??? ${formatDate(word.dueAt, true)}` : '';
   const exampleHtml = (isIdiom && word.example && word.example.trim())
     ? `<div class="word-example-preview">??: ${escapeHtml(word.example)}</div>`
     : '';
   return `<article class="word-item"><div class="word-main"><strong>${escapeHtml(word.english)}</strong><small>${escapeHtml(word.japanese)}</small>${exampleHtml}<span class="word-meta">${escapeHtml(status)}${escapeHtml(next)} ? ?? ${word.correctCount || 0} / ??? ${word.wrongCount || 0}</span></div><div class="word-actions">${word.status === 'mastered' ? `<button class="mini-button reactivate" data-action="reactivate" data-id="${escapeHtml(word.id)}">??</button>` : ''}<button class="mini-button" data-action="edit" data-id="${escapeHtml(word.id)}">??</button><button class="mini-button danger" data-action="delete" data-id="${escapeHtml(word.id)}">??</button></div></article>`;
 }).join('');
}
function buildDailyStudyCounts(days) {
 const st = currentState();
 const dailySets = new Map();

 st.words.forEach((word) => {
   (word.history || new Array()).forEach((item) => {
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

 const result = new Array();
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
 const candidates = new Array(10, 20, 40, 60, 80, 100, 150, 200, 300, 400, 500, 1000);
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
 const itemNoun = prefs.appMode === 'idiom' ? '??' : '??';

 $$('.chart-range-btn').forEach((btn) => {
   btn.classList.toggle('active', Number(btn.dataset.days) === days);
 });

 const totalInPeriod = series.reduce((sum, d) => sum + d.count, 0);
 const activeDays = series.filter((d) => d.count > 0).length;
 $('#historySummary').textContent = totalInPeriod > 0
   ? `??${days}??? ${activeDays}?????? ${totalInPeriod}??${itemNoun}???????`
   : `??${days}??????????????`;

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
               return `<div class="bar-col" title="${escapeHtml(d.key)}: ${d.count}?">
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
 const endpoint = 'https://' + 'api.' + 'mymemory.' + 'translated.net' + '/get?' + params.toString();
 const response = await fetch(endpoint, { signal: translationController.signal, headers: { Accept: 'application/json' } });
 if (!response.ok) throw new Error(`?????????: ${response.status}`);
 const data = await response.json();
 if (Number(data.responseStatus) !== 200 || data.quotaFinished) throw new Error(data.responseDetails || '???????????????????');
 const result = String(data.responseData?.translatedText || '').trim();
 if (!result || /MYMEMORY WARNING/i.test(result)) throw new Error('???????????????');
 return result;
}

function queueTranslation() {
 clearTimeout(translationTimer);
 if (translationController) translationController.abort();
 const enNoun = prefs.appMode === 'idiom' ? '???' : '???';
 const english = $('#englishInput').value.trim();
 if (!english) {
   $('#translationStatus').textContent = `${enNoun}??????????????`;
   $('#translationStatus').className = 'translation-status';
   return;
 }
 if (translationWasEdited) {
   $('#translationStatus').textContent = '?????????????????????????';
   return;
 }
 $('#translationStatus').textContent = '???????????????';
 translationTimer = setTimeout(async () => {
   translationController = new AbortController();
   $('#translationStatus').textContent = '????';
   $('#translationStatus').className = 'translation-status loading';
   try {
     const translated = await translateEnglish(english);
     if ($('#englishInput').value.trim() !== english) return;
     if (!translationWasEdited) $('#japaneseInput').value = translated;
     $('#translationStatus').textContent = '????????????????????';
     $('#translationStatus').className = 'translation-status';
   } catch (error) {
     if (error.name === 'AbortError') return;
     $('#translationStatus').textContent = '????????????????????????';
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
   history: new Array()
 });
 return { added: true };
}

function executeRegistration(english, japanese, example = '') {
 const itemNoun = prefs.appMode === 'idiom' ? '??' : '??';
 const enNoun = prefs.appMode === 'idiom' ? '???' : '???';
 const result = addWord(english, japanese, example);
 if (!result.added) {
   const useExisting = confirm(`?${result.existing.english}?????????????????${itemNoun}??????`);
   if (useExisting) openEdit(result.existing.id);
   return;
 }
 saveState();
 $('#wordForm').reset();
 translationWasEdited = false;
 $('#translationStatus').textContent = `${enNoun}??????????????`;
 $('#translationStatus').className = 'translation-status';
 showToast(`${itemNoun}???????`);
 renderWords();
 renderHome();
}

function registerWord(event) {
 event.preventDefault();
 const english = $('#englishInput').value.trim();
 const japanese = $('#japaneseInput').value.trim();
 const example = prefs.appMode === 'idiom' ? ($('#exampleInput')?.value || '').trim() : '';
 if (!english || !japanese) return;
 executeRegistration(english, japanese, example);
}

function handleQuickAdd() {
 const english = $('#englishInput').value.trim();
 const japanese = $('#japaneseInput').value.trim();
 const example = prefs.appMode === 'idiom' ? ($('#exampleInput')?.value || '').trim() : '';
 const itemNoun = prefs.appMode === 'idiom' ? '??' : '??';
 if (!english) {
   showToast(`??${prefs.appMode === 'idiom' ? '???' : '???'}???????`);
   $('#englishInput').focus();
   return;
 }
 if (!japanese) {
   showToast('????????????????????????');
   $('#japaneseInput').focus();
   return;
 }
 if (prefs.quickAddConfirm) {
   if (!confirm(`?${english}???${japanese}??${itemNoun}????????`)) return;
 }
 executeRegistration(english, japanese, example);
}

function openEdit(id) {
 const word = currentState().words.find((item) => item.id === id);
 if (!word) return;
 $('#editId').value = word.id;
 $('#editEnglish').value = word.english;
 $('#editJapanese').value = word.japanese;
 if ($('#editExample')) $('#editExample').value = word.example || '';
 $('#editDialog').showModal();
}

function saveEdit(event) {
 event.preventDefault();
 const st = currentState();
 const isIdiom = prefs.appMode === 'idiom';
 const itemNoun = isIdiom ? '??' : '??';
 const word = st.words.find((item) => item.id === $('#editId').value);
 const english = $('#editEnglish').value.trim();
 const japanese = $('#editJapanese').value.trim();
 const example = isIdiom ? ($('#editExample')?.value || '').trim() : (word.example || '');
 if (!word || !english || !japanese) return;
 const duplicate = st.words.find((item) => item.id !== word.id && normalizeEnglish(item.english) === normalizeEnglish(english));
 if (duplicate) {
   showToast(`??${itemNoun}?????????????`);
   return;
 }
 word.english = english;
 word.japanese = japanese;
 if (isIdiom) word.example = example;
 saveState();
 $('#editDialog').close();
 renderWords();
 showToast('?????????');
}

function handleWordAction(event) {
 const button = event.target.closest('button[data-action]');
 if (!button) return;
 const st = currentState();
 const itemNoun = prefs.appMode === 'idiom' ? '??' : '??';
 const { action, id } = button.dataset;
 const word = st.words.find((item) => item.id === id);
 if (!word) return;
 if (action === 'edit') openEdit(id);
 if (action === 'delete' && confirm(`?${word.english}???????????????????`)) {
   st.words = st.words.filter((item) => item.id !== id);
   saveState();
   renderWords();
   renderHome();
   renderHistory();
   showToast(`${itemNoun}???????`);
 }
 if (action === 'reactivate') {
   word.status = 'new';
   word.dueAt = null;
   word.intervalStep = -1;
   word.lastReviewedAt = null;
   saveState();
   renderWords();
   renderHome();
   showToast('??????????');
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
 if (!pool.length) return new Array();
 const key = exposureKeyForMode(mode);
 if (!st.exposure || typeof st.exposure !== 'object') st.exposure = { main: new Array(), review: new Array() };
 if (!Array.isArray(st.exposure[key])) st.exposure[key] = new Array();
 const eligibleIds = new Set(pool.map((word) => word.id));
 let seen = new Set(st.exposure[key].filter((id) => eligibleIds.has(id)));
 const threshold = Math.ceil(pool.length * 2 / 3);
 if (seen.size >= threshold) {
   seen = new Set();
   st.exposure[key] = new Array();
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
 const itemNoun = prefs.appMode === 'idiom' ? '??' : '??';
 const candidates = chooseStudyWords(mode);
 if (!candidates.length) {
   showToast(mode === 'review' ? `???????${itemNoun}?????` : `?????${itemNoun}?????`);
   return;
 }
 currentSession = {
   appMode: prefs.appMode,
   mode,
   wordIds: candidates.map((word) => word.id),
   index: 0,
   phase: 'first',
   retryIds: new Array(),
   results: new Array(),
   startedAt: new Date().toISOString()
 };
 renderQuestion();
 setView('study');
}

function renderQuestion() {
 if (!currentSession) return;
 const st = states[currentSession.appMode];
 const isIdiom = currentSession.appMode === 'idiom';
 const itemNoun = isIdiom ? '??' : '??';
 const word = st.words.find((item) => item.id === currentSession.wordIds[currentSession.index]);
 if (!word) { finishSession(); return; }

 if (currentSession.phase === 'first') {
   const key = exposureKeyForMode(currentSession.mode);
   if (!st.exposure || typeof st.exposure !== 'object') st.exposure = { main: new Array(), review: new Array() };
   if (!Array.isArray(st.exposure[key])) st.exposure[key] = new Array();
   if (!st.exposure[key].includes(word.id)) st.exposure[key].push(word.id);
   word.lastPresentedAt = new Date().toISOString();
   localStorage.setItem(STORAGE_KEYS[currentSession.appMode], JSON.stringify(st));
 }

 const current = currentSession.index + 1;
 const total = currentSession.wordIds.length;
 $('#studyModeLabel').textContent = currentSession.mode === 'review' ? '????' : currentSession.mode === 'test' ? `?${itemNoun}???` : '????';
 $('#questionPhaseLabel').textContent = currentSession.phase === 'retry' ? `????${itemNoun}????` : '???10?';
 $('#masteredRatingButton').classList.toggle('hidden', currentSession.mode === 'test' || currentSession.phase === 'retry');
 $('#selfCheckPrompt').textContent = currentSession.mode === 'test' ? '???????????????' : '????????????????';
 $('#questionNumber').textContent = `QUESTION ${current} / ${total}`;
 $('#remainingCount').textContent = `??${total - current + 1}?`;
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
 if (currentSession.mode === 'test' && !new Array('correct', 'wrong').includes(rating)) return;
 if (currentSession.phase === 'retry' && !new Array('correct', 'wrong').includes(rating)) return;

 const st = states[currentSession.appMode];
 const word = st.words.find((item) => item.id === currentSession.wordIds[currentSession.index]);
 if (!word) return;

 if (currentSession.phase === 'first') {
   const now = new Date();
   if (currentSession.mode !== 'test') {
     if (!Array.isArray(word.history)) word.history = new Array();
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
     currentSession.retryIds = new Array();
     currentSession.index = 0;
     currentSession.phase = 'retry';
     renderQuestion();
   } else finishSession();
 } else renderQuestion();
}

function finishSession() {
 if (!currentSession) return;
 const st = states[currentSession.appMode];
 const itemNoun = currentSession.appMode === 'idiom' ? '??' : '??';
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

 const modeName = record.mode === 'review' ? '????' : record.mode === 'test' ? `?${itemNoun}???` : '????';
 $('#resultModeText').textContent = `${modeName}???????`;
 $('#resultTotal').textContent = record.total;
 $('#resultCorrect').textContent = record.correct;
 $('#resultWrong').textContent = record.wrong;

 const groups = new Array(
   new Array('correct', '??', record.correct),
   new Array('wrong', '???', record.wrong),
   new Array('mastered', '?????', record.mastered)
 );
 $('#resultBreakdown').innerHTML = groups.map(([key, label, count]) => {
   const words = results.filter((item) => item.rating === key).map((item) => st.words.find((word) => word.id === item.wordId)).filter(Boolean);
   const list = words.length
     ? `<div class="result-word-list hidden" id="resultWords-${key}"><div class="result-word-heading"><span>??</span><span>???</span></div>${words.map((word) => `<div class="result-word-row"><span>${escapeHtml(word.english)}</span><span>${escapeHtml(word.japanese)}</span></div>`).join('')}</div>`
     : `<div class="result-word-list hidden" id="resultWords-${key}"><p>????${itemNoun}?????</p></div>`;
   return `<div class="result-line"><span>${label}</span><strong><button class="result-expand" type="button" data-result-group="${key}" aria-expanded="false" aria-label="${label}?${itemNoun}?????"><span class="word-filter-chevron" aria-hidden="true"></span></button> ${count}?</strong></div>${list}`;
 }).join('');
 currentSession = null;
 setView('result');
}

function csvEscape(value) {
 const text = String(value ?? '');
 return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function makeBackupCsv() {
 const st = currentState();
 const isIdiom = prefs.appMode === 'idiom';
 const itemType = isIdiom ? 'idiom' : 'word';
 const headers = new Array('record_type', 'id', 'english', 'japanese', 'status', 'created_at', 'due_at', 'interval_step', 'correct_count', 'wrong_count', 'last_reviewed_at', 'history_json', 'session_date', 'session_mode', 'session_total', 'session_correct', 'session_wrong', 'session_mastered', 'session_results_json', 'last_presented_at', 'exposure_json', 'example');
 const rows = new Array(headers);
 st.words.forEach((word) => rows.push(new Array(itemType, word.id, word.english, word.japanese, word.status, word.createdAt, word.dueAt, word.intervalStep, word.correctCount, word.wrongCount, word.lastReviewedAt, JSON.stringify(word.history || new Array()), '', '', '', '', '', '', '', word.lastPresentedAt || '', '', word.example || '')));
 st.sessions.forEach((session) => rows.push(new Array('session', session.id, '', '', '', '', '', '', '', '', '', '', session.date, session.mode, session.total, session.correct, session.wrong, session.mastered, JSON.stringify(session.results || new Array()), '', '', '')));
 rows.push(new Array('exposure', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', JSON.stringify(st.exposure || { main: new Array(), review: new Array() }), ''));
 return '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
}
function downloadBackup() {
 const isIdiom = prefs.appMode === 'idiom';
 const prefix = isIdiom ? 'my-idiom-book-backup' : 'my-word-book-backup';
 const blob = new Blob([makeBackupCsv()], { type: 'text/csv;charset=utf-8' });
 const url = URL.createObjectURL(blob);
 const anchor = document.createElement('a');
 anchor.href = url;
 anchor.download = `${prefix}-${todayKey()}.csv`;
 document.body.appendChild(anchor);
 anchor.click();
 anchor.remove();
 URL.revokeObjectURL(url);
 showToast(`${isIdiom ? '??' : '??'}?CSV??????????????`);
}

function parseCsv(text) {
 const rows = new Array(); let row = new Array(); let cell = ''; let quoted = false;
 for (let i = 0; i < text.length; i++) {
   const char = text[i];
   if (quoted) {
     if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
     else if (char === '"') quoted = false;
     else cell += char;
   } else if (char === '"' && cell === '') quoted = true;
   else if (char === ',') { row.push(cell); cell = ''; }
   else if (char === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = new Array(); cell = ''; }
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
 if (rows.length < 2) { showToast('CSV??????????????'); return; }
 const headers = rows[0].map((value) => value.trim().toLowerCase());
 const typeIndex = headers.indexOf('record_type');
 const isIdiom = prefs.appMode === 'idiom';
 const itemNoun = isIdiom ? '??' : '??';

 if (typeIndex >= 0) {
   const col = (name) => headers.indexOf(name);
   const dataRows = rows.slice(1);
   const hasWordRow = dataRows.some((r) => r[typeIndex] === 'word');
   const hasIdiomRow = dataRows.some((r) => r[typeIndex] === 'idiom');

   if (!isIdiom && hasIdiomRow && !hasWordRow) {
     showToast('????????????????CSV?????????????????????????');
     return;
   }
   if (isIdiom && hasWordRow && !hasIdiomRow) {
     showToast('????????????????CSV?????????????????????????');
     return;
   }

   const targetType = isIdiom ? 'idiom' : 'word';
   const exampleCol = col('example');
   const importedWords = new Array();
   const importedSessions = new Array();
   let importedExposure = { main: new Array(), review: new Array() };

   for (const row of dataRows) {
     if (row[typeIndex] === targetType) {
       const english = row[col('english')] || '';
       const japanese = row[col('japanese')] || '';
       if (!english.trim() || !japanese.trim()) continue;
       importedWords.push({
         id: row[col('id')] || makeId(),
         english,
         japanese,
         example: isIdiom && exampleCol >= 0 ? (row[exampleCol] || '') : '',
         status: new Array('new', 'learning', 'mastered').includes(row[col('status')]) ? row[col('status')] : 'new',
         createdAt: row[col('created_at')] || new Date().toISOString(),
         dueAt: row[col('due_at')] || null,
         intervalStep: Number(row[col('interval_step')] ?? -1),
         correctCount: Number(row[col('correct_count')] || 0),
         wrongCount: Number(row[col('wrong_count')] || 0),
         lastReviewedAt: row[col('last_reviewed_at')] || null,
         lastPresentedAt: (col('last_presented_at') >= 0 ? row[col('last_presented_at')] : '') || null,
         history: parseJsonOr(row[col('history_json')], new Array())
       });
     } else if (row[typeIndex] === 'exposure') {
       const parsedExposure = parseJsonOr(col('exposure_json') >= 0 ? row[col('exposure_json')] : '', null);
       if (parsedExposure && typeof parsedExposure === 'object') {
         importedExposure = {
           main: Array.isArray(parsedExposure.main) ? parsedExposure.main : new Array(),
           review: Array.isArray(parsedExposure.review) ? parsedExposure.review : new Array()
         };
       }
     } else if (row[typeIndex] === 'session') {
       importedSessions.push({
         id: row[col('id')] || makeId(),
         date: row[col('session_date')] || new Date().toISOString(),
         mode: new Array('normal', 'review', 'test').includes(row[col('session_mode')]) ? row[col('session_mode')] : 'normal',
         total: Number(row[col('session_total')] || 0),
         correct: Number(row[col('session_correct')] || 0),
         wrong: Number(row[col('session_wrong')] || 0),
         mastered: Number(row[col('session_mastered')] || 0),
         results: parseJsonOr(row[col('session_results_json')], new Array())
       });
     }
   }
   const currentCount = currentState().words.length;
   if (!confirm(`${itemNoun}????????????????????${currentCount}??${itemNoun}????????????????`)) return;
   states[prefs.appMode] = { version: 1, words: importedWords, sessions: importedSessions, exposure: importedExposure };
   saveState();
   renderAll();
   showToast(`${importedWords.length}??${itemNoun}????????????`);
   return;
 }

 const englishIndex = headers.findIndex((value) => new Array('english', 'word', 'idiom', '???', '???', '??').includes(value));
 const japaneseIndex = headers.findIndex((value) => new Array('japanese', 'translation', 'meaning', '????', '???', '??').includes(value));
 const exampleIndex = headers.findIndex((value) => new Array('example', 'sentence', '??').includes(value));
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
 showToast(`${added}??${itemNoun}??????${duplicates ? `(?? ${duplicates}??????)` : ''}?`);
}

function parseBatchText(raw) {
 const text = raw.replace(/^\uFEFF/, '').trim();
 if (!text) return new Array();
 let rows;
 if (text.includes('\t')) {
   rows = text.split(/\r?\n/).map((line) => line.split('\t').map((cell) => cell.trim()));
 } else {
   rows = parseCsv(text);
 }
 if (!rows.length) return new Array();
 const first = rows[0].map((value) => String(value || '').trim().toLowerCase());
 const hasHeader = first.some((value) => new Array('english', 'word', 'idiom', '???', '???', '??').includes(value)) || first.some((value) => new Array('japanese', 'translation', 'meaning', '????', '???', '??').includes(value));
 const eIndex = Math.max(0, first.findIndex((value) => new Array('english', 'word', 'idiom', '???', '???', '??').includes(value)));
 const jFound = first.findIndex((value) => new Array('japanese', 'translation', 'meaning', '????', '???', '??').includes(value));
 const jIndex = jFound >= 0 ? jFound : 1;
 const exFound = first.findIndex((value) => new Array('example', 'sentence', '??').includes(value));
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
 $('#batchPreviewCount').textContent = `${batchDraft.length}?`;
 $('#batchRows').innerHTML = batchDraft.map((item, index) => {
   const exampleField = isIdiom
     ? `<textarea class="batch-example" aria-label="?? ${index + 1}" rows="2" maxlength="500" placeholder="??(??)">${escapeHtml(item.example || '')}</textarea>`
     : '';
   return `<div class="batch-row ${isIdiom ? 'has-example' : ''}" data-index="${index}"><input class="batch-english" aria-label="?? ${index + 1}" value="${escapeHtml(item.english)}" maxlength="120"><textarea class="batch-japanese" aria-label="???? ${index + 1}" rows="2" maxlength="500">${escapeHtml(item.japanese)}</textarea>${exampleField}<button class="mini-button danger batch-remove" type="button" aria-label="${index + 1}?????">??</button></div>`;
 }).join('');
 $('#batchPreview').classList.toggle('hidden', batchDraft.length === 0);
}

function prepareBatchPreview() {
 const enNoun = prefs.appMode === 'idiom' ? '???' : '???';
 batchDraft = parseBatchText($('#batchPasteInput').value);
 if (!batchDraft.length) { showToast(`${enNoun}????????????????`); return; }
 const valid = batchDraft.filter((item) => item.english && item.japanese);
 const invalid = batchDraft.length - valid.length;
 batchDraft = valid;
 if (!batchDraft.length) { showToast(`${enNoun}??????????????????????`); return; }
 renderBatchPreview();
 if (invalid) showToast(`${invalid}??????????????????????`);
}

function commitBatchImport() {
 const isIdiom = prefs.appMode === 'idiom';
 const itemNoun = isIdiom ? '??' : '??';
 const rows = $$('#batchRows .batch-row').map((row) => ({
   english: row.querySelector('.batch-english').value.trim(),
   japanese: row.querySelector('.batch-japanese').value.trim(),
   example: isIdiom && row.querySelector('.batch-example') ? row.querySelector('.batch-example').value.trim() : ''
 })).filter((item) => item.english && item.japanese);
 if (!rows.length) { showToast(`?????${itemNoun}?????`); return; }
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
 if (!added) { showToast(`????????${itemNoun}??????(?? ${duplicates}?)?`); return; }
 saveState();
 renderAll();
 $('#batchPasteInput').value = '';
 batchDraft = new Array();
 renderBatchPreview();
 showToast(`${added}??${itemNoun}??????${duplicates ? `(?? ${duplicates}??????)` : ''}${invalid ? `(?? ${invalid}?)` : ''}?`);
}

function switchAppMode() {
 if (currentSession) {
   if (!confirm('?????????????????????????????????')) return;
   currentSession = null;
   setView('home');
 }
 prefs.appMode = prefs.appMode === 'word' ? 'idiom' : 'word';
 savePrefs();
 wordListMode = 'all';
 batchDraft = new Array();
 renderBatchPreview();
 $('#wordForm').reset();
 translationWasEdited = false;
 applyModeLabels();
 renderAll();
 showToast(prefs.appMode === 'idiom' ? '?????????????' : '?????????????');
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
const mainViewOrder = new Array('home', 'words', 'history');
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
$('#batchCancelButton').addEventListener('click', () => { batchDraft = new Array(); renderBatchPreview(); });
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
 if (confirm('???????????????????????????')) {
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
 const file = event.target.files ? event.target.files.item(0) : null;
 if (file) {
   try { await importCsv(file); } catch (error) { console.error(error); showToast('CSV????????????????????'); }
 }
 event.target.value = '';
});
$('#settingsButton').addEventListener('click', () => $('#settingsDialog').showModal());
$('#resetDataButton').addEventListener('click', () => {
 const itemNoun = prefs.appMode === 'idiom' ? '??' : '??';
 if (confirm(`???${itemNoun}???????????????????????????????????`)) {
   states[prefs.appMode] = freshState();
   saveState();
   $('#settingsDialog').close();
   renderAll();
   setView('home');
   showToast(`${itemNoun}??????????????`);
 }
});

renderAll();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
 window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js?v=13').catch((error) => console.warn('Service Worker????????????', error)));
}

