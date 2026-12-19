import {
  SUBJECTS,
  POPULAR_TOPICS,
  getSubject,
  randomTopic,
  searchTopics
} from './data.js';
import {
  PROVIDERS,
  DEFAULT_SETTINGS,
  getProvider,
  loadSettings,
  saveSettings,
  resetSettings,
  providerReady,
  providerSummary,
  generateWithAI,
  testProvider,
  normalizeModel
} from './providers.js';
import { buildMessages, GENERATION_TIPS } from './prompt.js';
import {
  renderMarkdown,
  prepareParagraph,
  countWords,
  readingMinutes,
  plural,
  escapeHtml
} from './markdown.js';
import { findImage } from './images.js';
import { generateDemoParagraph } from './demo.js';

const THEME_KEY = 'konspektai.theme';
const HISTORY_KEY = 'konspektai.history.v1';
const OPTIONS_KEY = 'konspektai.options.v1';
const MAX_HISTORY = 30;
const DEFAULT_OPTIONS = { images: true, formulas: true, examples: true, quiz: true, level: 'base' };

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  settings: loadSettings(),
  history: [],
  currentDoc: null,
  generating: false,
  abort: null,
  cancelRequested: false,
  serverMode: false,
  search: '',
  openSubject: null,
  themeMode: 'auto',
  options: loadOptions(),
  statusTimer: null,
  tipIndex: 0,
  lastFocus: null
};

let dom = {};

document.addEventListener('DOMContentLoaded', init);

function init() {
  dom = {
    sidebar: $('#sidebar'),
    backdrop: $('#backdrop'),
    menuBtn: $('#menuBtn'),
    sidebarClose: $('#sidebarClose'),
    brandLink: $('#brandLink'),
    newBtn: $('#newBtn'),
    sidebarSearch: $('#sidebarSearch'),
    subjectNav: $('#subjectNav'),
    recentList: $('#recentList'),
    subjectCount: $('#subjectCount'),
    clearHistoryMini: $('#clearHistoryMini'),
    settingsBtn: $('#settingsBtn'),
    themeBtn: $('#themeBtn'),
    themeBtnTop: $('#themeBtnTop'),
    themeLabel: $('#themeLabel'),
    serverStatus: $('#serverStatus'),
    serverStatusText: $('#serverStatusText'),
    modelChip: $('#modelChip'),
    modelDot: $('#modelDot'),
    modelLabel: $('#modelLabel'),
    topbarCrumb: $('#topbarCrumb'),
    readingProgress: $('#readingProgress'),
    homeView: $('#homeView'),
    docView: $('#docView'),
    doc: $('#doc'),
    composer: $('#composer'),
    topicInput: $('#topicInput'),
    subjectSelect: $('#subjectSelect'),
    levelSelect: $('#levelSelect'),
    optionsGroup: $('#optionsGroup'),
    randomBtn: $('#randomBtn'),
    generateBtn: $('#generateBtn'),
    subjectChips: $('#subjectChips'),
    popularGrid: $('#popularGrid'),
    settingsModal: $('#settingsModal'),
    aboutModal: $('#aboutModal'),
    lightbox: $('#lightbox'),
    lightboxImg: $('#lightboxImg'),
    lightboxCaption: $('#lightboxCaption'),
    lightboxCredit: $('#lightboxCredit'),
    lightboxClose: $('#lightboxClose'),
    toastRegion: $('#toastRegion'),
    providerSelect: $('#providerSelect'),
    providerNote: $('#providerNote'),
    modelKeyRow: $('#modelKeyRow'),
    modelField: $('#modelField'),
    modelInput: $('#modelInput'),
    keyField: $('#keyField'),
    keyLabel: $('#keyLabel'),
    keyInput: $('#keyInput'),
    toggleKey: $('#toggleKey'),
    baseUrlField: $('#baseUrlField'),
    baseUrlInput: $('#baseUrlInput'),
    proxyUrlField: $('#proxyUrlField'),
    proxyUrlInput: $('#proxyUrlInput'),
    proxyNote: $('#proxyNote'),
    testBtn: $('#testBtn'),
    testStatus: $('#testStatus'),
    tempInput: $('#tempInput'),
    tempOutput: $('#tempOutput'),
    themeSegmented: $('#themeSegmented'),
    saveSettingsBtn: $('#saveSettingsBtn'),
    clearHistoryBtn: $('#clearHistoryBtn'),
    resetSettingsBtn: $('#resetSettingsBtn'),
    aboutBtn: $('#aboutBtn'),
    aboutBtnBottom: $('#aboutBtnBottom')
  };

  initTheme();
  loadHistory();
  fillProviderOptions();
  fillSubjectSelect();
  renderSubjectChips();
  renderPopular();
  renderSidebar();
  renderRecent();
  syncOptionButtons();
  updateModelChip();
  updatePlaceholder();
  bindEvents();
  refreshIcons();
  autosizeTopic();
  detectServerMode();
  updateScrollUI();

  // Провайдер сам подбирает рабочую модель (OpenRouter, Gemini), если сохранённая устарела.
  window.addEventListener('konspektai:model-changed', (event) => {
    const { provider, model } = event.detail || {};
    if (provider && model) {
      state.settings = { ...state.settings, provider, model };
      updateModelChip();
    }
  });

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.themeMode === 'auto') applyTheme('auto', false);
    });
  }

  setTimeout(() => dom.topicInput.focus(), 180);
}

/* =========================================================
   Тема
   ========================================================= */

function initTheme() {
  state.themeMode = localStorage.getItem(THEME_KEY) || 'auto';
  applyTheme(state.themeMode, false);
}

function applyTheme(mode, persist = true) {
  state.themeMode = ['light', 'dark', 'auto'].includes(mode) ? mode : 'auto';
  const dark =
    state.themeMode === 'dark' ||
    (state.themeMode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const resolved = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = state.themeMode;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#212121' : '#ffffff');
  if (persist) localStorage.setItem(THEME_KEY, state.themeMode);
  updateThemeUI();
}

function updateThemeUI() {
  const dark = document.documentElement.dataset.theme === 'dark';
  if (dom.themeLabel) dom.themeLabel.textContent = dark ? 'Светлая тема' : 'Тёмная тема';
  $$('[data-theme-set]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.themeSet === state.themeMode);
  });
}

function toggleTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  applyTheme(dark ? 'light' : 'dark');
}

/* =========================================================
   Настройки и данные
   ========================================================= */

function loadOptions() {
  try {
    const parsed = JSON.parse(localStorage.getItem(OPTIONS_KEY) || '{}');
    return {
      ...DEFAULT_OPTIONS,
      ...parsed,
      level: parsed.level === 'advanced' ? 'advanced' : 'base'
    };
  } catch {
    return { ...DEFAULT_OPTIONS };
  }
}

function saveOptions() {
  localStorage.setItem(OPTIONS_KEY, JSON.stringify(state.options));
}

function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    state.history = Array.isArray(parsed)
      ? parsed
          .filter((doc) => doc && doc.id && doc.title && doc.markdown)
          .slice(0, MAX_HISTORY)
      : [];
  } catch {
    state.history = [];
  }
}

function persistHistory() {
  let list = state.history.slice(0, MAX_HISTORY);
  while (list.length) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
      state.history = list;
      return;
    } catch {
      list = list.slice(0, Math.max(1, list.length - 5));
    }
  }
  state.history = [];
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {}
}

function saveDoc(doc) {
  const clean = {
    id: doc.id,
    title: doc.title,
    topic: doc.topic,
    subjectId: doc.subjectId,
    createdAt: doc.createdAt,
    markdown: doc.markdown,
    mode: doc.mode || 'ai',
    model: doc.model || '',
    providerLabel: doc.providerLabel || '',
    level: doc.level || 'base',
    options: doc.options || { ...state.options },
    words: doc.words || countWords(doc.markdown)
  };
  state.history = [clean, ...state.history.filter((item) => item.id !== clean.id)].slice(0, MAX_HISTORY);
  persistHistory();
  renderRecent();
}

function clearHistory() {
  if (!state.history.length) {
    toast('История уже пуста');
    return;
  }
  if (!window.confirm('Удалить все сохранённые параграфы? Это действие нельзя отменить.')) return;
  state.history = [];
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {}
  renderRecent();
  toast('История очищена');
}

/* =========================================================
   Сайдбар
   ========================================================= */

function renderSidebar() {
  const query = state.search.trim();

  if (query) {
    const matches = searchTopics(query);
    const grouped = new Map();
    for (const match of matches) {
      if (!grouped.has(match.subjectId)) grouped.set(match.subjectId, []);
      grouped.get(match.subjectId).push(match.topic);
    }

    if (!grouped.size) {
      dom.subjectNav.innerHTML = `<div class="search-empty">По запросу «${escapeHtml(
        query
      )}» ничего не нашлось. Попробуйте другое слово или введите тему вручную.</div>`;
    } else {
      dom.subjectNav.innerHTML = [...grouped.entries()]
        .map(([subjectId, topics]) => {
          const subject = getSubject(subjectId);
          return `
            <div class="subject-row is-static" style="--subject-color:${subject.color}">
              ${subjectIcon(subject)}
              <span class="subject-name">${escapeHtml(subject.name)}</span>
              <span class="count">${topics.length}</span>
            </div>
            <div class="topic-list">
              ${topics
                .map(
                  (topic) => `
                <button class="topic-link" type="button" data-topic="${escapeHtml(
                  topic
                )}" data-subject="${subject.id}">${highlight(topic, query)}</button>`
                )
                .join('')}
            </div>`;
        })
        .join('');
    }
  } else {
    dom.subjectNav.innerHTML = SUBJECTS.map((subject) => {
      const open = state.openSubject === subject.id;
      return `
        <button class="subject-row ${open ? 'is-open' : ''}" type="button"
          data-subject-toggle="${subject.id}" aria-expanded="${open}"
          style="--subject-color:${subject.color}">
          ${subjectIcon(subject)}
          <span class="subject-name">${escapeHtml(subject.name)}</span>
          <i class="subject-chevron" data-lucide="chevron-right"></i>
        </button>
        ${
          open
            ? `<div class="topic-list">${subject.topics
                .map(
                  (topic) => `
                <button class="topic-link" type="button" data-topic="${escapeHtml(
                  topic
                )}" data-subject="${subject.id}">${escapeHtml(topic)}</button>`
                )
                .join('')}</div>`
            : ''
        }`;
    }).join('');
  }

  if (dom.subjectCount) dom.subjectCount.textContent = query ? 'поиск' : SUBJECTS.length;
  refreshIcons();
}

function renderRecent() {
  if (!state.history.length) {
    dom.recentList.innerHTML =
      '<div class="recent-empty">Здесь появятся ваши параграфы — можно будет вернуться к любому.</div>';
    return;
  }

  dom.recentList.innerHTML = state.history
    .slice(0, 14)
    .map((doc) => {
      const subject = getSubject(doc.subjectId);
      return `
        <button class="recent-item" type="button" data-doc-id="${escapeHtml(doc.id)}"
          style="--subject-color:${subject.color}" title="${escapeHtml(doc.title)}">
          ${subjectIcon(subject)}
          <span class="recent-main">
            <span class="recent-name">${escapeHtml(doc.title)}</span>
            <span class="recent-meta">${escapeHtml(subject.name)} · ${relativeTime(
        doc.createdAt
      )}${doc.mode === 'demo' ? ' · демо' : ''}</span>
          </span>
        </button>`;
    })
    .join('');
  refreshIcons();
}

function openSidebar() {
  dom.sidebar.classList.add('is-open');
  dom.backdrop.hidden = false;
  syncBodyLock();
}

function closeSidebar() {
  dom.sidebar.classList.remove('is-open');
  dom.backdrop.hidden = true;
  syncBodyLock();
}

/* =========================================================
   Главная и документ
   ========================================================= */

function goHome({ focus = true } = {}) {
  cancelGeneration({ silent: true });
  state.currentDoc = null;
  dom.homeView.hidden = false;
  dom.docView.hidden = true;
  dom.doc.innerHTML = '';
  dom.topbarCrumb.textContent = '9 класс · все предметы';
  document.title = 'КонспектAI — параграфы по всем темам 9 класса';
  closeSidebar();
  window.scrollTo({ top: 0, behavior: 'auto' });
  updateScrollUI();
  if (focus) setTimeout(() => dom.topicInput.focus(), 80);
}

function showDocView(doc, { scroll = true } = {}) {
  const subject = getSubject(doc.subjectId);
  dom.subjectSelect.value = subject.id;
  state.openSubject = subject.id;
  updatePlaceholder();
  renderSidebar();
  dom.homeView.hidden = true;
  dom.docView.hidden = false;
  dom.topbarCrumb.textContent = `${subject.name} · ${doc.title}`;
  document.title = `${doc.title} — КонспектAI`;
  closeSidebar();
  if (scroll) window.scrollTo({ top: 0, behavior: 'auto' });
  updateScrollUI();
}

function loadingHTML(doc, { heading = 'Нейросеть пишет параграф', message = '', cancellable = true } = {}) {
  const subject = getSubject(doc.subjectId);
  const level = (doc.level || state.options.level) === 'advanced' ? 'Углублённый уровень' : 'Базовый уровень';
  return `
    <div class="doc-head" style="--subject-color:${subject.color}">
      <div class="doc-kicker">
        <span class="subject-pill">${subjectIconInline(subject)}${escapeHtml(subject.name)}</span>
        <span>9 класс</span>
        <span class="sep">·</span>
        <span>${level}</span>
        <span class="doc-badge"><i data-lucide="loader-circle"></i> Генерация</span>
      </div>
      <h1 class="doc-title">${escapeHtml(doc.topic)}</h1>
      <div class="doc-meta">
        <span>${escapeHtml(doc.providerLabel || 'Нейросеть')}</span>
        <span class="dot-sep"></span>
        <span>Обычно 15–40 секунд</span>
      </div>
    </div>
    <div class="generation-status">
      <span class="status-ring" aria-hidden="true"></span>
      <div class="status-main">
        <h3>${escapeHtml(heading)}</h3>
        <p id="genStatusText">${escapeHtml(message || GENERATION_TIPS[0])}</p>
        <div class="status-progress" aria-hidden="true"><span></span></div>
        <div class="status-tips">
          <span>Можно переключить вкладку — генерация продолжится</span>
          ${cancellable ? '<button class="status-cancel" type="button" data-action="cancel">Отменить</button>' : ''}
        </div>
      </div>
    </div>
    <div class="doc-layout">
      <div class="doc-body doc-loading" aria-hidden="true">
        <div class="skeleton skeleton-line w-90"></div>
        <div class="skeleton skeleton-line w-75"></div>
        <div class="skeleton skeleton-line w-90"></div>
        <div class="skeleton skeleton-line w-60"></div>
        <div class="skeleton skeleton-heading"></div>
        <div class="skeleton skeleton-line w-90"></div>
        <div class="skeleton skeleton-line w-75"></div>
        <div class="skeleton skeleton-line w-90"></div>
        <div class="skeleton skeleton-line w-45"></div>
        <div class="skeleton skeleton-heading"></div>
        <div class="skeleton skeleton-line w-90"></div>
        <div class="skeleton skeleton-line w-75"></div>
        <div class="skeleton skeleton-line w-60"></div>
      </div>
    </div>`;
}

function renderDocument(doc) {
  const subject = getSubject(doc.subjectId);
  const words = doc.words || countWords(doc.markdown);
  const minutes = readingMinutes(words);
  const level = (doc.level || 'base') === 'advanced' ? 'Углублённый уровень' : 'Базовый уровень';
  const isDemo = doc.mode === 'demo';
  const modelText = doc.model
    ? doc.providerLabel === 'Pollinations'
      ? 'Pollinations'
      : doc.model
    : '';
  const body = safeRenderMarkdown(doc.markdown, { images: doc.options?.images !== false });
  const badge = isDemo
    ? '<span class="doc-badge is-demo"><i data-lucide="file-text"></i> Демо</span>'
    : '<span class="doc-badge"><i data-lucide="sparkles"></i> Сгенерировано ИИ</span>';

  dom.doc.style.setProperty('--subject-color', subject.color);
  dom.doc.innerHTML = `
    <div class="doc-head" style="--subject-color:${subject.color}">
      <div class="doc-kicker">
        <span class="subject-pill">${subjectIconInline(subject)}${escapeHtml(subject.name)}</span>
        <span>9 класс</span>
        <span class="sep">·</span>
        <span>${level}</span>
        ${badge}
      </div>
      <h1 class="doc-title">${escapeHtml(doc.title)}</h1>
      <div class="doc-meta">
        <span>${words} ${plural(words, ['слово', 'слова', 'слов'])}</span>
        <span class="dot-sep"></span>
        <span>${minutes} ${plural(minutes, ['минута', 'минуты', 'минут'])} чтения</span>
        <span class="dot-sep"></span>
        <span>${formatDate(doc.createdAt)}</span>
        ${
          modelText
            ? `<span class="dot-sep"></span><span>${escapeHtml(modelText)}</span>`
            : ''
        }
      </div>
      <div class="doc-actions">
        <button class="action-btn" type="button" data-action="copy">
          <i data-lucide="copy"></i><span>Копировать</span>
        </button>
        <button class="action-btn" type="button" data-action="download">
          <i data-lucide="download"></i><span>Скачать .md</span>
        </button>
        <button class="action-btn" type="button" data-action="print">
          <i data-lucide="printer"></i><span>Печать</span>
        </button>
        <span class="action-spacer"></span>
        <button class="action-btn" type="button" data-action="regenerate">
          <i data-lucide="refresh-cw"></i><span>Перегенерировать</span>
        </button>
      </div>
    </div>
    <div class="doc-layout">
      <article class="doc-body" id="docBody">${body}</article>
      <aside class="doc-toc" id="docToc" aria-label="Содержание">
        <div class="toc-title">Содержание</div>
        <nav></nav>
      </aside>
    </div>
    <div class="doc-footer">
      <i data-lucide="triangle-alert"></i>
      <span>
        <strong>Это черновик от нейросети.</strong>
        Проверяйте факты, даты и решения по учебнику. Иллюстрации — Wikimedia Commons,
        авторство и лицензия указаны под каждым изображением.
      </span>
    </div>`;

  renderMath(dom.doc);
  wrapTables(dom.doc);
  prepareLinks(dom.doc);
  buildToc(dom.doc);
  hydrateFigures(dom.doc, doc);
  refreshIcons();
  showDocView(doc);
  updateScrollUI();
}

function safeRenderMarkdown(markdown, options) {
  if (window.marked && window.DOMPurify) {
    try {
      return renderMarkdown(markdown, options);
    } catch (error) {
      console.error('Markdown render failed', error);
    }
  }
  return `<pre>${escapeHtml(markdown)}</pre>`;
}

function renderMath(root) {
  $$('.math-inline, .math-display', root).forEach((element) => {
    const tex = element.dataset.tex || '';
    const displayMode = element.dataset.display === 'true';
    if (window.katex?.render) {
      try {
        window.katex.render(tex, element, {
          displayMode,
          throwOnError: false,
          strict: 'ignore',
          trust: false
        });
        return;
      } catch {}
    }
    element.textContent = displayMode ? `$$${tex}$$` : `$${tex}$`;
  });
}

function wrapTables(root) {
  $$('table', root).forEach((table) => {
    if (table.parentElement?.classList.contains('table-wrap')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'table-wrap';
    table.parentNode.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  });
}

function prepareLinks(root) {
  $$('a[href]', root).forEach((link) => {
    const href = link.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  });
}

function buildToc(root) {
  const toc = $('.doc-toc', root);
  if (!toc) return;
  const headings = $$('.doc-body h2, .doc-body h3', root).filter(
    (heading) => heading.textContent.trim().length > 0
  );
  const nav = $('nav', toc);

  if (!headings.length) {
    toc.remove();
    return;
  }

  headings.forEach((heading, index) => {
    const id = `section-${index + 1}`;
    heading.id = id;
    const link = document.createElement('a');
    link.className = `toc-link${heading.tagName === 'H3' ? ' is-sub' : ''}`;
    link.href = `#${id}`;
    link.textContent = heading.textContent.trim();
    nav.appendChild(link);
  });

  nav.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (!link) return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

async function hydrateFigures(root, doc) {
  const allFigures = $$('figure.doc-figure[data-query]', root);
  if (!allFigures.length) return;

  // Две иллюстрации — достаточно для параграфа и бережнее к бесплатным API.
  allFigures.slice(2).forEach((figure) => figure.remove());
  const used = [];

  for (const figure of allFigures.slice(0, 2)) {
    const query = figure.dataset.query;
    try {
      const image = await findImage(query, {
        subjectId: doc?.subjectId || '',
        exclude: used,
        caption: figure.dataset.caption || ''
      });
      if (!image || !document.body.contains(figure)) {
        figure.remove();
        continue;
      }
      used.push(image.url, image.pageUrl);
      const aiCaption = (figure.dataset.caption || '').trim();
      const russianTitle = /[А-Яа-яЁё]/.test(image.title) && image.title.length <= 95;
      const caption = (russianTitle ? image.title : aiCaption) || image.title || query;
      const author = /^wikimedia/i.test(image.credit || '') ? '' : image.credit || '';
      const credit = [image.source, image.license, author ? truncate(author, 45) : '']
        .filter(Boolean)
        .join(' · ');
      figure.classList.add('is-loaded');
      figure.innerHTML = `
        <button class="figure-btn" type="button"
          data-img="${escapeHtml(image.fullUrl)}"
          data-caption="${escapeHtml(caption)}"
          data-credit="${escapeHtml(credit)}"
          data-page="${escapeHtml(image.pageUrl || '')}"
          aria-label="Открыть иллюстрацию: ${escapeHtml(caption)}">
          <img src="${escapeHtml(image.url)}" alt="${escapeHtml(caption)}"
            loading="lazy" decoding="async" referrerpolicy="no-referrer">
          <span class="figure-zoom" aria-hidden="true"><i data-lucide="maximize-2"></i></span>
        </button>
        <figcaption>
          <span>${escapeHtml(caption)}</span>
          ${
            image.pageUrl
              ? `<a href="${escapeHtml(image.pageUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                  credit || 'Wikimedia Commons'
                )}</a>`
              : `<span>${escapeHtml(credit)}</span>`
          }
        </figcaption>`;
      const img = figure.querySelector('img');
      img?.addEventListener('error', () => figure.remove(), { once: true });
      // Если файл уже не загрузился (битая ссылка), убираем блок сразу.
      if (img?.complete && img.naturalWidth === 0) figure.remove();
    } catch {
      figure.remove();
    }
  }

  refreshIcons();
  updateScrollUI();
}

/* =========================================================
   Генерация
   ========================================================= */

async function startGeneration(topicArg, subjectIdArg) {
  if (state.generating) {
    toast('Дождитесь окончания текущей генерации');
    return;
  }

  const topic = String(typeof topicArg === 'string' ? topicArg : dom.topicInput.value).trim();
  if (!topic) {
    toast('Введите тему параграфа', 'error');
    dom.topicInput.focus();
    return;
  }

  const subject = getSubject(
    subjectIdArg || dom.subjectSelect.value || getSubjectIdForTopic(topic)
  );
  dom.topicInput.value = topic;
  dom.subjectSelect.value = subject.id;
  updatePlaceholder();

  if (!providerReady(state.settings)) {
    const preset = getProvider(state.settings.provider);
    toast(
      preset.simple
        ? `Вставьте бесплатный ключ ${preset.name} — остальное уже настроено`
        : 'Настройте нейросеть: укажите API-ключ',
      'error'
    );
    openSettings();
    return;
  }

  const summary = providerSummary(state.settings);
  const doc = {
    id: makeId(),
    topic,
    subjectId: subject.id,
    title: topic,
    createdAt: Date.now(),
    markdown: '',
    mode: 'ai',
    status: 'loading',
    level: state.options.level,
    options: { ...state.options },
    model: summary.model,
    providerLabel: summary.name
  };

  state.currentDoc = doc;
  state.cancelRequested = false;
  dom.doc.innerHTML = loadingHTML(doc);
  showDocView(doc);
  refreshIcons();
  setGenerating(true);
  startTips();

  const controller = new AbortController();
  state.abort = controller;

  createScrollSkeleton();

  try {
    const text = await generateWithAI({
      settings: state.settings,
      messages: buildMessages({
        subject,
        topic,
        level: state.options.level,
        options: state.options
      }),
      serverMode: state.serverMode,
      proxyUrl: state.settings.proxyUrl,
      signal: controller.signal
    });

    if (state.currentDoc?.id !== doc.id) return;

    const prepared = prepareParagraph(text, {
      topic,
      images: state.options.images
    });
    const finalDoc = {
      ...doc,
      status: 'done',
      title: prepared.title || topic,
      markdown: prepared.markdown,
      words: countWords(prepared.markdown)
    };

    state.currentDoc = finalDoc;
    saveDoc(finalDoc);
    renderDocument(finalDoc);
    saveOptions();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast('Параграф готов');
  } catch (error) {
    if (error.name === 'AbortError') {
      if (state.cancelRequested) {
        state.cancelRequested = false;
        return;
      }
      return;
    }
    if (state.currentDoc?.id !== doc.id) return;
    renderError(doc, error);
  } finally {
    if (state.abort === controller) {
      state.abort = null;
      setGenerating(false);
      stopTips();
    }
  }
}

function renderError(doc, error) {
  const subject = getSubject(doc.subjectId);
  const detail = error.detail
    ? `<details class="error-detail"><summary>Технические подробности</summary><pre>${escapeHtml(
        error.detail
      )}</pre></details>`
    : '';
  let serverHint = '';
  if (state.settings.provider === 'pollinations') {
    if (error.code === 'rate-limit') {
      serverHint = `<p class="field-note" style="margin-top:12px">Это ограничение бесплатной модели: один запрос в 45 секунд. Подождите немного или подключите свой ключ в настройках.</p>`;
    } else if (['model', 'turnstile', 'pollinations-cors', 'auth'].includes(error.code)) {
      serverHint = `<p class="field-note" style="margin-top:12px">Pollinations сейчас сбоит или требует прокси. Надёжная замена — <strong>OpenRouter</strong>: возьмите бесплатный ключ на <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>, в настройках выберите «OpenRouter» и вставьте ключ.</p>`;
    } else if (!state.serverMode) {
      serverHint = `<p class="field-note" style="margin-top:12px">Если браузер блокирует прямые запросы, укажите адрес прокси в настройках или запустите сайт через <code>npm start</code>.</p>`;
    }
  } else if (state.settings.provider === 'openrouter') {
    if (error.code === 'auth') {
      serverHint = `<p class="field-note" style="margin-top:12px">Скопируйте ключ целиком на <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a> — он начинается на <code>sk-or-v1-…</code>. Если ключ создан только что, подождите минуту и нажмите «Проверить подключение» ещё раз.</p>`;
    } else if (error.code === 'rate-limit') {
      serverHint = `<p class="field-note" style="margin-top:12px">Бесплатные модели OpenRouter ограничены по частоте и дневному лимиту. Подождите пару минут и попробуйте снова — или откройте настройки и нажмите «Проверить подключение», чтобы сайт перебрал доступные модели.</p>`;
    } else if (error.code === 'not-found' || error.code === 'model') {
      serverHint = `<p class="field-note" style="margin-top:12px">Список бесплатных моделей OpenRouter периодически меняется. Попробуйте ещё раз через несколько минут или выберите провайдера «Google Gemini» (работает через VPN).</p>`;
    }
  } else if (state.settings.provider === 'gemini') {
    if (error.code === 'region') {
      serverHint = `<p class="field-note" style="margin-top:12px">Google блокирует Gemini из Беларуси и России. Включите VPN или переключитесь на <strong>OpenRouter</strong> — в настройках выберите «OpenRouter», вставьте бесплатный ключ с <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>, и всё заработает без VPN.</p>`;
    } else if (error.code === 'auth') {
      serverHint = `<p class="field-note" style="margin-top:12px">Новые ключи Google (начинаются на <code>AQ.</code>) иногда активируются до минуты. Подождите 60 секунд и нажмите «Проверить подключение» ещё раз. Ключ можно заново скопировать на <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>.</p>`;
    }
  }

  dom.doc.innerHTML = `
    <div class="doc-head" style="--subject-color:${subject.color}">
      <div class="doc-kicker">
        <span class="subject-pill">${subjectIconInline(subject)}${escapeHtml(subject.name)}</span>
        <span>9 класс</span>
        <span class="sep">·</span>
        <span>${(doc.level || 'base') === 'advanced' ? 'Углублённый уровень' : 'Базовый уровень'}</span>
      </div>
      <h1 class="doc-title">${escapeHtml(doc.topic)}</h1>
    </div>
    <div class="error-card">
      <div class="error-card-head">
        <i data-lucide="cloud-off"></i>
        <h3>Не удалось сгенерировать параграф</h3>
      </div>
      <p>${escapeHtml(error.message || 'Неизвестная ошибка.')}</p>
      ${serverHint}
      ${detail}
      <div class="error-actions">
        <button class="primary-btn" type="button" data-action="retry">
          <i data-lucide="refresh-cw"></i><span>Попробовать снова</span>
        </button>
        <button class="secondary-btn" type="button" data-action="settings">
          <i data-lucide="settings-2"></i><span>Настроить ИИ</span>
        </button>
        <button class="secondary-btn" type="button" data-action="demo">
          <i data-lucide="file-text"></i><span>Демо-версия</span>
        </button>
      </div>
    </div>`;
  refreshIcons();
  updateScrollUI();
}

async function startDemo(doc) {
  if (state.generating) return;
  const sourceDoc = doc || state.currentDoc;
  if (!sourceDoc) return;

  const subject = getSubject(sourceDoc.subjectId);
  const demoDoc = {
    ...sourceDoc,
    id: makeId(),
    mode: 'demo',
    status: 'loading',
    createdAt: Date.now(),
    title: sourceDoc.topic,
    markdown: '',
    level: sourceDoc.level || state.options.level,
    options: { ...state.options },
    model: '',
    providerLabel: 'Демо-режим'
  };

  state.currentDoc = demoDoc;
  dom.doc.innerHTML = loadingHTML(demoDoc, {
    heading: 'Собираем демо-версию',
    message: 'Ищем открытую статью и структурируем материал…',
    cancellable: false
  });
  showDocView(demoDoc);
  refreshIcons();
  setGenerating(true);

  try {
    const result = await generateDemoParagraph({
      subject,
      topic: demoDoc.topic,
      images: state.options.images
    });
    if (state.currentDoc?.id !== demoDoc.id) return;
    const prepared = prepareParagraph(result.markdown, {
      topic: demoDoc.topic,
      images: state.options.images
    });
    const finalDoc = {
      ...demoDoc,
      status: 'done',
      title: prepared.title || demoDoc.topic,
      markdown: prepared.markdown,
      words: countWords(prepared.markdown)
    };
    state.currentDoc = finalDoc;
    saveDoc(finalDoc);
    renderDocument(finalDoc);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast('Демо-версия готова. Подключите ИИ для полного параграфа.');
  } catch (error) {
    if (state.currentDoc?.id !== demoDoc.id) return;
    renderError(demoDoc, error);
  } finally {
    setGenerating(false);
    stopTips();
  }
}

function cancelGeneration({ silent = false } = {}) {
  if (!state.generating) return;
  state.cancelRequested = true;
  state.abort?.abort();
  setGenerating(false);
  stopTips();
  if (!silent) toast('Генерация отменена');
}

function setGenerating(value) {
  state.generating = value;
  if (!dom.generateBtn) return;
  dom.generateBtn.disabled = value;
  const label = dom.generateBtn.querySelector('span');
  if (label) label.textContent = value ? 'Генерируем…' : 'Сгенерировать';
}

function startTips() {
  stopTips();
  state.tipIndex = 0;
  state.statusTimer = setInterval(() => {
    state.tipIndex = (state.tipIndex + 1) % GENERATION_TIPS.length;
    const target = $('#genStatusText');
    if (target) target.textContent = GENERATION_TIPS[state.tipIndex];
  }, 3000);
}

function stopTips() {
  if (state.statusTimer) clearInterval(state.statusTimer);
  state.statusTimer = null;
}

function createScrollSkeleton() {
  // Небольшая задержка нужна, чтобы скелетон не «прыгал» до отрисовки.
  requestAnimationFrame(() => {
    const skeleton = $('.doc-loading');
    if (!skeleton) return;
    skeleton.style.opacity = '1';
  });
}

/* =========================================================
   Действия с документом
   ========================================================= */

function documentMarkdown(doc) {
  return `# ${doc.title}\n\n${doc.markdown}`.trim() + '\n';
}

async function copyCurrentDoc(button) {
  const doc = state.currentDoc;
  if (!doc) return;
  const text = documentMarkdown(doc);
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = fallbackCopy(text);
  }
  if (ok) {
    toast('Параграф скопирован в буфер обмена');
    if (button) {
      button.classList.add('is-success');
      setTimeout(() => button.classList.remove('is-success'), 1600);
    }
  } else {
    toast('Не удалось скопировать. Выделите текст вручную.', 'error');
  }
}

function fallbackCopy(text) {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function downloadCurrentDoc() {
  const doc = state.currentDoc;
  if (!doc) return;
  const blob = new Blob([documentMarkdown(doc)], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileSlug(doc.title)}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast('Файл Markdown скачан');
}

/* =========================================================
   События
   ========================================================= */

function bindEvents() {
  dom.brandLink.addEventListener('click', (event) => {
    event.preventDefault();
    goHome();
  });

  dom.newBtn.addEventListener('click', () => goHome());
  dom.menuBtn.addEventListener('click', openSidebar);
  dom.sidebarClose.addEventListener('click', closeSidebar);
  dom.backdrop.addEventListener('click', closeSidebar);

  dom.themeBtn.addEventListener('click', toggleTheme);
  dom.themeBtnTop.addEventListener('click', toggleTheme);

  dom.settingsBtn.addEventListener('click', openSettings);
  dom.modelChip.addEventListener('click', openSettings);
  dom.aboutBtn.addEventListener('click', openAbout);
  dom.aboutBtnBottom.addEventListener('click', openAbout);

  dom.sidebarSearch.addEventListener('input', () => {
    state.search = dom.sidebarSearch.value;
    renderSidebar();
  });

  dom.clearHistoryMini.addEventListener('click', clearHistory);
  dom.clearHistoryBtn.addEventListener('click', clearHistory);

  dom.subjectNav.addEventListener('click', handleSidebarClick);
  dom.recentList.addEventListener('click', (event) => {
    const item = event.target.closest('[data-doc-id]');
    if (!item) return;
    openHistoryDoc(item.dataset.docId);
  });

  dom.subjectSelect.addEventListener('change', () => {
    state.openSubject = dom.subjectSelect.value;
    updatePlaceholder();
    renderSidebar();
  });

  dom.subjectChips.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-subject]');
    if (!chip) return;
    dom.subjectSelect.value = chip.dataset.subject;
    state.openSubject = chip.dataset.subject;
    renderSidebar();
    updatePlaceholder();
    dom.topicInput.focus();
  });

  dom.popularGrid.addEventListener('click', (event) => {
    const card = event.target.closest('[data-topic]');
    if (!card) return;
    startGeneration(card.dataset.topic, card.dataset.subject);
  });

  dom.randomBtn.addEventListener('click', () => {
    const item = randomTopic();
    dom.subjectSelect.value = item.subjectId;
    dom.topicInput.value = item.topic;
    state.openSubject = item.subjectId;
    renderSidebar();
    updatePlaceholder();
    autosizeTopic();
    dom.topicInput.focus();
  });

  dom.topicInput.addEventListener('input', autosizeTopic);
  dom.topicInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      dom.composer.requestSubmit();
    }
  });

  dom.composer.addEventListener('submit', (event) => {
    event.preventDefault();
    startGeneration();
  });

  dom.optionsGroup.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-opt]');
    if (!chip) return;
    const option = chip.dataset.opt;
    state.options[option] = !state.options[option];
    chip.setAttribute('aria-pressed', String(state.options[option]));
    saveOptions();
  });

  dom.levelSelect.addEventListener('change', () => {
    state.options.level = dom.levelSelect.value;
    saveOptions();
  });

  dom.doc.addEventListener('click', async (event) => {
    const figure = event.target.closest('.figure-btn');
    if (figure) {
      openLightbox(figure.dataset);
      return;
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action) return;

    if (action === 'copy') copyCurrentDoc(event.target.closest('[data-action]'));
    if (action === 'download') downloadCurrentDoc();
    if (action === 'print') window.print();
    if (action === 'regenerate') {
      const doc = state.currentDoc;
      if (doc) startGeneration(doc.topic, doc.subjectId);
    }
    if (action === 'cancel') {
      goHome();
    }
    if (action === 'retry') {
      const doc = state.currentDoc;
      if (doc) startGeneration(doc.topic, doc.subjectId);
    }
    if (action === 'settings') openSettings();
    if (action === 'demo') {
      const doc = state.currentDoc;
      if (doc) startDemo(doc);
    }
  });

  dom.lightboxClose.addEventListener('click', closeLightbox);
  dom.lightbox.addEventListener('click', (event) => {
    if (event.target === dom.lightbox) closeLightbox();
  });

  bindSettingsEvents();
  bindModals();
  bindShortcuts();
  bindScroll();
}

function handleSidebarClick(event) {
  const subjectButton = event.target.closest('[data-subject-toggle]');
  if (subjectButton) {
    const id = subjectButton.dataset.subjectToggle;
    state.openSubject = state.openSubject === id ? null : id;
    renderSidebar();
    return;
  }

  const topicButton = event.target.closest('[data-topic]');
  if (!topicButton) return;
  const topic = topicButton.dataset.topic;
  const subjectId = topicButton.dataset.subject;
  dom.topicInput.value = topic;
  dom.subjectSelect.value = subjectId;
  state.openSubject = subjectId;
  if (dom.sidebarSearch.value) {
    dom.sidebarSearch.value = '';
    state.search = '';
  }
  autosizeTopic();
  goHome({ focus: false });
  renderSidebar();
  updatePlaceholder();
  dom.topicInput.focus();
  dom.topicInput.setSelectionRange(topic.length, topic.length);
  closeSidebar();
}

function openHistoryDoc(id) {
  const doc = state.history.find((item) => item.id === id);
  if (!doc) {
    toast('Параграф не найден', 'error');
    return;
  }
  cancelGeneration({ silent: true });
  state.currentDoc = doc;
  renderDocument(doc);
  window.scrollTo({ top: 0, behavior: 'auto' });
  closeSidebar();
}

/* =========================================================
   Настройки
   ========================================================= */

function bindSettingsEvents() {
  dom.providerSelect.addEventListener('change', () => updateProviderFields(true));
  dom.saveSettingsBtn.addEventListener('click', saveSettingsForm);
  dom.testBtn.addEventListener('click', runConnectionTest);
  dom.toggleKey.addEventListener('click', toggleKeyVisibility);
  dom.tempInput.addEventListener('input', () => {
    dom.tempOutput.textContent = Number(dom.tempInput.value).toFixed(1);
  });
  dom.themeSegmented.addEventListener('click', (event) => {
    const button = event.target.closest('[data-theme-set]');
    if (!button) return;
    applyTheme(button.dataset.themeSet);
  });
  dom.resetSettingsBtn.addEventListener('click', () => {
    if (!window.confirm('Вернуть настройки нейросети по умолчанию?')) return;
    resetSettings();
    state.settings = loadSettings();
    populateSettingsForm();
    updateModelChip();
    updateServerStatus();
    toast('Настройки сброшены');
  });
}

function fillProviderOptions() {
  dom.providerSelect.innerHTML = PROVIDERS.map(
    (provider) =>
      `<option value="${provider.id}">${escapeHtml(provider.name)}${
        provider.badge ? ` · ${escapeHtml(provider.badge)}` : ''
      }</option>`
  ).join('');
}

function openSettings() {
  populateSettingsForm();
  openModal(dom.settingsModal);
}

function populateSettingsForm() {
  dom.providerSelect.value = state.settings.provider;
  dom.modelInput.value = state.settings.model;
  dom.baseUrlInput.value = state.settings.baseUrl;
  dom.proxyUrlInput.value = state.settings.proxyUrl || '';
  dom.keyInput.value = state.settings.apiKey || '';
  dom.tempInput.value = state.settings.temperature;
  dom.tempOutput.textContent = Number(state.settings.temperature).toFixed(1);
  dom.testStatus.className = 'test-status';
  dom.testStatus.textContent = '';
  updateProviderFields(false);
  updateThemeUI();
}

function updateProviderFields(reset) {
  const preset = getProvider(dom.providerSelect.value);
  const simple = Boolean(preset.simple);
  const providerId = dom.providerSelect.value;

  if (simple) {
    dom.providerNote.innerHTML = preset.note;
  } else {
    dom.providerNote.textContent = preset.note;
  }

  dom.keyField.hidden = !(preset.keyNeeded || providerId === 'custom');
  dom.keyLabel.textContent =
    providerId === 'gemini'
      ? 'Ключ Google Gemini'
      : providerId === 'openrouter'
        ? 'Ключ OpenRouter'
        : 'API-ключ';
  dom.keyInput.placeholder =
    providerId === 'gemini' ? 'AQ.Ab… или AIza…' : providerId === 'openrouter' ? 'sk-or-v1-…' : 'sk-…';

  // Для OpenRouter и Google Gemini нужен только ключ: модель, адрес API и прокси скрыты.
  dom.modelField.hidden = simple;
  dom.baseUrlField.hidden = simple;
  dom.proxyUrlField.hidden = simple;
  dom.proxyNote.hidden = simple;
  dom.modelKeyRow.classList.toggle('is-single', simple);

  if (reset) {
    dom.modelInput.value = preset.model || '';
    dom.baseUrlInput.value = preset.baseUrl || '';
    dom.keyInput.value = '';
    dom.testStatus.className = 'test-status';
    dom.testStatus.textContent = '';
    if (simple) dom.proxyUrlInput.value = '';
  }

  if (providerId === 'custom') {
    dom.baseUrlInput.placeholder = 'https://api.example.com/v1';
    dom.modelInput.placeholder = 'Название модели';
  } else {
    dom.baseUrlInput.placeholder = preset.baseUrl || 'https://...';
    dom.modelInput.placeholder = preset.model || 'Название модели';
  }
}

function draftSettingsFromForm() {
  const provider = dom.providerSelect.value;
  const preset = getProvider(provider);
  if (preset.simple) {
    return {
      provider,
      baseUrl: preset.baseUrl,
      model: preset.model,
      apiKey: dom.keyInput.value.trim(),
      temperature: Number(dom.tempInput.value) || 0.7,
      proxyUrl: ''
    };
  }
  return {
    provider,
    baseUrl: dom.baseUrlInput.value.trim() || preset.baseUrl || '',
    model: normalizeModel(provider, dom.modelInput.value.trim() || preset.model || ''),
    apiKey: dom.keyInput.value.trim(),
    temperature: Number(dom.tempInput.value) || 0.7,
    proxyUrl: dom.proxyUrlInput.value.trim()
  };
}

function validateDraft(draft) {
  const preset = getProvider(draft.provider);
  if (!preset.simple) {
    if (!draft.baseUrl || !draft.model) {
      toast('Укажите Base URL и модель', 'error');
      return false;
    }
    if (draft.proxyUrl) {
      try {
        const url = new URL(draft.proxyUrl);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
      } catch {
        toast('Адрес прокси должен начинаться с http:// или https://', 'error');
        return false;
      }
    }
    try {
      const url = new URL(draft.baseUrl);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
    } catch {
      toast('Base URL должен начинаться с http:// или https://', 'error');
      dom.baseUrlInput.focus();
      return false;
    }
  }
  if (preset.keyNeeded && !draft.apiKey) {
    toast(
      preset.id === 'gemini'
        ? 'Вставьте бесплатный ключ Google Gemini'
        : preset.id === 'openrouter'
          ? 'Вставьте бесплатный ключ OpenRouter'
          : 'Вставьте API-ключ провайдера',
      'error'
    );
    dom.keyInput.focus();
    return false;
  }
  return true;
}

function saveSettingsForm() {
  const draft = draftSettingsFromForm();
  if (!validateDraft(draft)) return;

  if (dom.modelInput.value.trim() !== draft.model) {
    dom.modelInput.value = draft.model;
  }
  state.settings = draft;
  saveSettings(draft);
  updateModelChip();
  updateServerStatus();
  closeModal(dom.settingsModal);
  const preset = getProvider(draft.provider);
  if (preset.keyNeeded && !draft.apiKey) {
    toast('Настройки сохранены, но API-ключ не указан', 'error');
  } else {
    toast('Настройки сохранены');
  }
}

async function runConnectionTest() {
  const draft = draftSettingsFromForm();
  if (!validateDraft(draft)) return;

  dom.testBtn.disabled = true;
  dom.testStatus.className = 'test-status';
  dom.testStatus.innerHTML = '<span class="spinner"></span><span>Проверяем подключение…</span>';

  try {
    const answer = await testProvider(draft, state.serverMode, draft.proxyUrl);
    dom.testStatus.className = 'test-status is-ok';
    dom.testStatus.innerHTML = `<i data-lucide="check-circle-2"></i><span>Подключение работает${
      answer ? ` · ${escapeHtml(truncate(answer, 40))}` : ''
    }</span>`;
    refreshIcons();
  } catch (error) {
    dom.testStatus.className = 'test-status is-error';
    dom.testStatus.innerHTML = `<i data-lucide="circle-alert"></i><span>${escapeHtml(
      error.message || 'Ошибка подключения'
    )}</span>`;
    refreshIcons();
  } finally {
    dom.testBtn.disabled = false;
  }
}

function toggleKeyVisibility() {
  const show = dom.keyInput.type === 'password';
  dom.keyInput.type = show ? 'text' : 'password';
  dom.toggleKey.setAttribute('aria-label', show ? 'Скрыть ключ' : 'Показать ключ');
  dom.toggleKey.innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}"></i>`;
  refreshIcons();
}

/* =========================================================
   Модальные окна и лайтбокс
   ========================================================= */

function bindModals() {
  $$('[data-close-modal]').forEach((element) => {
    element.addEventListener('click', () => {
      const modal = element.closest('.modal');
      if (modal) closeModal(modal);
    });
  });

  $('.modal-backdrop', dom.settingsModal)?.addEventListener('click', () =>
    closeModal(dom.settingsModal)
  );
  $('.modal-backdrop', dom.aboutModal)?.addEventListener('click', () =>
    closeModal(dom.aboutModal)
  );

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const modal = $$('.modal').find((item) => !item.hidden);
    if (!modal) return;
    const panel = $('.modal-panel', modal);
    if (!panel) return;
    const focusable = $$(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      panel
    ).filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
}

function openModal(modal) {
  state.lastFocus = document.activeElement;
  modal.hidden = false;
  syncBodyLock();
  setTimeout(() => {
    const target = $('input:not([type="hidden"]), select, button.primary-btn', modal);
    target?.focus();
  }, 40);
}

function closeModal(modal) {
  modal.hidden = true;
  syncBodyLock();
  if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
    state.lastFocus.focus();
  }
}

function openAbout() {
  openModal(dom.aboutModal);
}

function openLightbox(data) {
  if (!data?.img) return;
  state.lastFocus = document.activeElement;
  dom.lightboxImg.src = data.img;
  dom.lightboxImg.alt = data.caption || '';
  dom.lightboxCaption.textContent = data.caption || '';
  if (data.page) {
    dom.lightboxCredit.hidden = false;
    dom.lightboxCredit.href = data.page;
    dom.lightboxCredit.textContent = data.credit || 'Источник';
  } else {
    dom.lightboxCredit.hidden = true;
    dom.lightboxCredit.removeAttribute('href');
    dom.lightboxCredit.textContent = '';
  }
  dom.lightbox.hidden = false;
  syncBodyLock();
  setTimeout(() => dom.lightboxClose.focus(), 30);
}

function closeLightbox() {
  dom.lightbox.hidden = true;
  dom.lightboxImg.src = '';
  syncBodyLock();
  if (state.lastFocus && typeof state.lastFocus.focus === 'function') state.lastFocus.focus();
}

function syncBodyLock() {
  const modalOpen = $$('.modal').some((modal) => !modal.hidden);
  const lightboxOpen = dom.lightbox && !dom.lightbox.hidden;
  const sidebarOpen = window.innerWidth <= 980 && dom.sidebar?.classList.contains('is-open');
  document.body.style.overflow = modalOpen || lightboxOpen || sidebarOpen ? 'hidden' : '';
}

/* =========================================================
   Горячие клавиши и прокрутка
   ========================================================= */

function bindShortcuts() {
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (dom.lightbox && !dom.lightbox.hidden) {
        closeLightbox();
        return;
      }
      const modal = $$('.modal').find((item) => !item.hidden);
      if (modal) {
        closeModal(modal);
        return;
      }
      closeSidebar();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (window.innerWidth <= 980) openSidebar();
      setTimeout(() => {
        dom.sidebarSearch.focus();
        dom.sidebarSearch.select();
      }, 60);
      return;
    }

    if (isTyping(event.target)) return;
    if ($$('.modal').some((item) => !item.hidden) || !dom.lightbox.hidden) return;

    const key = event.key.toLowerCase();
    if (key === 'd') {
      event.preventDefault();
      toggleTheme();
    }
    if (key === 'n') {
      event.preventDefault();
      goHome();
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 980) {
      dom.sidebar.classList.remove('is-open');
      dom.backdrop.hidden = true;
    }
    syncBodyLock();
  });
}

function bindScroll() {
  window.addEventListener('scroll', updateScrollUI, { passive: true });
}

function updateScrollUI() {
  const scrolled = window.scrollY || document.documentElement.scrollTop;
  $('.topbar')?.classList.toggle('is-scrolled', scrolled > 4);

  if (!dom.readingProgress) return;
  if (dom.docView.hidden) {
    dom.readingProgress.classList.remove('is-active');
    return;
  }

  dom.readingProgress.classList.add('is-active');
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const percent = max > 0 ? Math.min(100, Math.max(0, (scrolled / max) * 100)) : 0;
  dom.readingProgress.firstElementChild.style.width = `${percent}%`;

  const headings = $$('.doc-body h2, .doc-body h3', dom.doc);
  let current = null;
  for (const heading of headings) {
    if (heading.getBoundingClientRect().top <= 130) current = heading;
    else break;
  }
  $$('.toc-link', dom.doc).forEach((link) => {
    link.classList.toggle('is-active', Boolean(current && link.hash === `#${current.id}`));
  });
}

/* =========================================================
   Вспомогательные функции
   ========================================================= */

function fillSubjectSelect() {
  dom.subjectSelect.innerHTML = SUBJECTS.map(
    (subject) => `<option value="${subject.id}">${escapeHtml(subject.name)}</option>`
  ).join('');
  dom.subjectSelect.value = 'algebra';
}

function renderSubjectChips() {
  dom.subjectChips.innerHTML = SUBJECTS.map(
    (subject) => `
      <button class="subject-chip" type="button" data-subject="${subject.id}"
        style="--subject-color:${subject.color}">
        <i data-lucide="${subject.icon}"></i>${escapeHtml(subject.name)}
      </button>`
  ).join('');
}

function renderPopular() {
  dom.popularGrid.innerHTML = POPULAR_TOPICS.map((item) => {
    const subject = getSubject(item.subjectId);
    return `
      <button class="popular-card" type="button" data-subject="${subject.id}"
        data-topic="${escapeHtml(item.topic)}" style="--subject-color:${subject.color}">
        <span class="popular-top">
          ${subjectIcon(subject)}
          <span class="popular-subject">${escapeHtml(subject.name)}</span>
          <i class="popular-arrow" data-lucide="arrow-up-right"></i>
        </span>
        <span class="popular-title">${escapeHtml(item.topic)}</span>
      </button>`;
  }).join('');
}

function subjectIcon(subject) {
  return `<span class="subject-ico" style="--subject-color:${subject.color}"><i data-lucide="${subject.icon}"></i></span>`;
}

function subjectIconInline(subject) {
  return `<i data-lucide="${subject.icon}"></i>`;
}

function highlight(text, query) {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return escapeHtml(text);
  return `${escapeHtml(text.slice(0, index))}<mark>${escapeHtml(
    text.slice(index, index + query.length)
  )}</mark>${escapeHtml(text.slice(index + query.length))}`;
}

function updatePlaceholder() {
  const subject = getSubject(dom.subjectSelect.value);
  const example = subject.topics[Math.floor(Math.random() * Math.min(4, subject.topics.length))];
  dom.topicInput.placeholder = `Например: ${example}`;
}

function autosizeTopic() {
  dom.topicInput.style.height = 'auto';
  dom.topicInput.style.height = `${Math.min(dom.topicInput.scrollHeight, 132)}px`;
}

function syncOptionButtons() {
  $$('[data-opt]', dom.optionsGroup).forEach((button) => {
    button.setAttribute('aria-pressed', String(Boolean(state.options[button.dataset.opt])));
  });
  dom.levelSelect.value = state.options.level;
}

function updateModelChip() {
  const summary = providerSummary(state.settings);
  let label = `${summary.name} · ${summary.model}`;
  if (summary.free) {
    label =
      state.settings.proxyUrl && !state.serverMode
        ? 'Pollinations · бесплатно (прокси)'
        : 'Pollinations · бесплатно';
  } else if (!summary.ready) {
    label = `${summary.name} · вставьте ключ`;
  }
  dom.modelLabel.textContent = label;
  const warn = !summary.ready;
  dom.modelDot.classList.toggle('is-warn', warn);
  dom.modelDot.classList.toggle('is-off', !summary.ready);
  dom.modelChip.title = `${summary.name} · ${summary.model}${
    summary.ready ? '' : ' · не настроено: нажмите и вставьте ключ'
  }`;
}

async function detectServerMode() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const response = await fetch('/api/health', {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    clearTimeout(timer);
    if (!response.ok) throw new Error('no server');
    const data = await response.json();
    state.serverMode = data?.proxy === true;
  } catch {
    state.serverMode = false;
  }
  updateServerStatus();
  updateModelChip();
}

function updateServerStatus() {
  if (!dom.serverStatus) return;
  const onPages = /(^|\.)github\.io$/i.test(location.hostname);
  const viaProxy = !state.serverMode && Boolean(state.settings.proxyUrl);
  dom.serverStatus.classList.toggle('is-static', !state.serverMode && !viaProxy);
  dom.serverStatus.classList.remove('is-error');
  dom.serverStatusText.textContent = state.serverMode
    ? 'Локальный сервер · прокси'
    : viaProxy
      ? 'Прокси · ' + state.settings.proxyUrl
      : onPages
        ? 'GitHub Pages · нужен прокси'
        : 'Прямые запросы к ИИ';
  dom.serverStatus.title = state.serverMode
    ? 'Запросы к нейросети идут через локальный сервер — это обходит ограничения браузера.'
    : viaProxy
      ? 'Запросы к нейросети идут через указанный прокси.'
      : 'Pollinations больше не принимает прямые запросы из браузера. Запустите сайт через npm start или укажите адрес прокси в настройках.';
}

function refreshIcons() {
  if (window.lucide?.createIcons) {
    window.lucide.createIcons({ attrs: { 'stroke-width': 1.8 } });
  }
}

function toast(message, type = 'success') {
  const element = document.createElement('div');
  element.className = `toast${type === 'error' ? ' is-error' : ''}`;
  element.innerHTML = `<i data-lucide="${type === 'error' ? 'circle-alert' : 'check-circle-2'}"></i><span>${escapeHtml(
    message
  )}</span>`;
  dom.toastRegion.appendChild(element);
  refreshIcons();
  setTimeout(() => {
    element.classList.add('is-hiding');
    setTimeout(() => element.remove(), 220);
  }, type === 'error' ? 5200 : 3200);
}

function formatDate(timestamp) {
  const date = new Date(timestamp || Date.now());
  if (date.toDateString() === new Date().toDateString()) {
    return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

function relativeTime(timestamp) {
  const diff = Date.now() - Number(timestamp || 0);
  if (!Number.isFinite(diff) || diff < 60000) return 'только что';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} мин назад`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} ч назад`;
  if (diff < 172800000) return 'вчера';
  return new Date(timestamp).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function makeId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function fileSlug(title) {
  return (
    String(title || '')
      .replace(/[\\/:*?"<>|]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'paragraf'
  );
}

function truncate(text, length) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

function isTyping(target) {
  if (!target) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

function getSubjectIdForTopic(topic) {
  const q = String(topic || '').toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const subject of SUBJECTS) {
    let score = 0;
    for (const item of subject.topics) {
      const words = item.toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((word) => word.length > 3);
      for (const word of words) {
        if (q.includes(word)) score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = subject.id;
    }
  }
  return best || dom.subjectSelect.value || SUBJECTS[0].id;
}
