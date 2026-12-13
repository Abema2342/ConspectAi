// Поиск иллюстраций в Wikimedia Commons и Википедии.
// Бесплатно, без ключа, с указанием автора и лицензии.
//
// Нейросеть присылает «сырые» запросы вроде «параболы y=x^2, y=3x^2».
// Здесь они очищаются, дополняются предметным контекстом и проверяются
// на очевидно нерелевантные результаты.

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const WIKI_API = 'https://ru.wikipedia.org/w/api.php';
const TIMEOUT = 15000;
const REQUEST_GAP = 280;
const CACHE_TTL = 1000 * 60 * 60 * 24;
const CACHE_KEY = 'konspektai.imagecache.v2';

const STOP_WORDS = new Set([
  'с', 'со', 'и', 'в', 'во', 'на', 'для', 'по', 'из', 'от', 'к', 'ко', 'о', 'об', 'у', 'как',
  'что', 'это', 'его', 'её', 'их', 'при', 'или', 'а', 'но', 'не', 'без', 'между', 'через',
  'над', 'под', 'перед', 'около', 'после', 'до', 'же', 'ли', 'бы', 'то', 'также', 'очень',
  'который', 'которая', 'которое', 'которые', 'они', 'она', 'он', 'мы', 'вы', 'ты', 'я',
  'все', 'весь', 'каждый', 'любой', 'можно', 'нужно', 'схема', 'рисунок', 'изображение',
  'фото', 'картинка', 'иллюстрация', 'пример', 'построение', 'показ', 'вид', 'влияние'
]);

const SUBJECT_HINTS = {
  algebra: 'математика',
  geometry: 'геометрия',
  physics: 'физика',
  chemistry: 'химия',
  biology: 'биология',
  history: 'история',
  world: 'история',
  social: 'общество',
  geography: 'география',
  russian: 'русский язык',
  literature: 'литература',
  informatics: 'информатика',
  english: 'английский язык',
  obzh: 'безопасность'
};

const BAD_TITLE_WORDS =
  /(commons-logo|wikipedia-logo|wiki-?logo|question[_ ]mark|no[_ ]image|disambig|icon[_ ]|[_ ]icon|logo\.|\.svg\.png$)/i;

const cache = new Map();
const pending = new Map();
let lastRequestAt = 0;
let persistentCache = loadPersistentCache();

export async function findImage(query, { subjectId = '', exclude = [], caption = '' } = {}) {
  const cleaned = cleanQuery(query);
  if (!cleaned) return null;

  const key = `${subjectId}|${cleaned}`;
  if (pending.has(key)) return pending.get(key);

  const promise = (async () => {
    const excluded = new Set(exclude);
    const queries = buildQueries(cleaned, subjectId);

    // 1. Commons: один основной запрос и, если результатов нет, один упрощённый.
    for (const searchQuery of queries.commons) {
      const results = await searchCommons(searchQuery);
      for (const image of results) {
        if (excluded.has(image.url) || excluded.has(image.pageUrl)) continue;
        if (!matchesQuery(image, cleaned)) continue;
        if (isIrrelevant(image, subjectId, cleaned, caption)) continue;
        return image;
      }
    }

    // 2. Википедия: страница с подходящим названием почти всегда имеет хорошую обложку.
    for (const searchQuery of queries.wiki) {
      const image = await searchWikipedia(searchQuery, cleaned);
      if (image && !excluded.has(image.url) && !excluded.has(image.pageUrl)) return image;
    }

    return null;
  })();

  pending.set(key, promise);
  try {
    return await promise;
  } finally {
    pending.delete(key);
  }
}

/* =========================================================
   Поиск в Commons
   ========================================================= */

async function searchCommons(query) {
  const cacheKey = `commons:${query}`;
  const cached = getCached(cacheKey);
  if (cached !== undefined) return cached;

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrsearch: query,
    gsrlimit: '6',
    gsrnamespace: '6',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|size|mime',
    iiurlwidth: '1400'
  });

  const data = await requestJson(`${COMMONS_API}?${params}`);
  const pages = Object.values(data?.query?.pages || {}).sort(
    (a, b) => (a.index || 99) - (b.index || 99)
  );

  const images = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const mime = info.mime || '';
    if (!/^image\/(jpeg|png|webp|gif|svg\+xml)$/i.test(mime)) continue;
    if ((info.width || 0) < 220 || (info.height || 0) < 160) continue;

    const url = info.thumburl || info.url;
    if (!url) continue;

    const meta = info.extmetadata || {};
    const title = cleanCommonsTitle(
      stripHtml(meta.ObjectName?.value || page.title.replace(/^File:/i, ''))
    );
    const credit = stripHtml(meta.Artist?.value || 'Wikimedia Commons');
    const license = stripHtml(meta.LicenseShortName?.value || '');

    images.push({
      url,
      fullUrl: info.thumburl || info.url,
      pageUrl: info.descriptionurl || '',
      title: title || query,
      credit: credit || 'Wikimedia Commons',
      license,
      source: 'Wikimedia Commons'
    });
  }

  setCached(cacheKey, images);
  return images;
}

/* =========================================================
   Поиск в Википедии
   ========================================================= */

async function searchWikipedia(query, originalQuery) {
  const cacheKey = `wiki:${query}`;
  const cached = getCached(cacheKey);
  if (cached !== undefined) return cached;

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrsearch: query,
    gsrlimit: '5',
    gsrnamespace: '0',
    prop: 'pageimages',
    piprop: 'thumbnail',
    pithumbsize: '1200'
  });

  try {
    const data = await requestJson(`${WIKI_API}?${params}`);
    const pages = Object.values(data?.query?.pages || {}).sort(
      (a, b) => (a.index || 99) - (b.index || 99)
    );

    for (const page of pages) {
      const thumb = page.thumbnail?.source;
      if (!thumb) continue;
      if (!titleMatches(page.title, originalQuery)) continue;

      const image = {
        url: normalizeImageHost(thumb),
        fullUrl: normalizeImageHost(thumb),
        pageUrl: page.pageid ? `https://ru.wikipedia.org/?curid=${page.pageid}` : '',
        title: page.title || query,
        credit: 'Википедия',
        license: '',
        source: 'Википедия'
      };

      await enrichFromCommons(image, thumb);
      setCached(cacheKey, image);
      return image;
    }
  } catch {
    setCached(cacheKey, null);
    return null;
  }

  setCached(cacheKey, null);
  return null;
}

/* =========================================================
   Запросы и очистка
   ========================================================= */

function buildQueries(cleaned, subjectId) {
  const words = cleaned.split(' ').filter(Boolean);
  const hint = SUBJECT_HINTS[subjectId] || '';
  const isAlgebra = subjectId === 'algebra';

  let primary = words.slice(0, 4).join(' ');
  if (isAlgebra) {
    if (/парабол/i.test(cleaned)) primary = 'парабола график функции';
    else if (/квадратич/i.test(cleaned)) primary = 'квадратичная функция';
    else if (/график|функци/i.test(cleaned)) primary = 'график функции';
    else if (/вектор/i.test(cleaned)) primary = 'вектор геометрия';
  }

  const short = words.slice(0, 2).join(' ');
  const withHint =
    words.length <= 2 && hint && !cleaned.includes(hint) ? `${cleaned} ${hint}` : '';
  const firstWord = words[0] || '';

  const commons = unique([primary, short, withHint, firstWord]).filter(Boolean);
  const wiki = unique([cleaned, primary, short]).filter(Boolean);

  return { commons, wiki };
}

function cleanQuery(value) {
  let text = String(value || '')
    .toLowerCase()
    .replace(/\[\[[^\]]*\]\]/g, ' ')
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[=^_+*/<>≤≥≈→←↔]/g, ' ')
    .replace(/\b[xyzabc]\b/gi, ' ')
    .replace(/\b[a-z]\d+\b/gi, ' ')
    .replace(/[0-9]+(?:[.,][0-9]+)?/g, ' ')
    .replace(/[«»"'“”„]/g, ' ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = text
    .split(' ')
    .map((word) => word.replace(/^-+|-+$/g, ''))
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));

  // Оставляем осмысленные слова; для формул это обычно одно ключевое понятие.
  if (!words.length) {
    words.push(...text.split(' ').filter((word) => word.length >= 3).slice(0, 3));
  }
  return words.slice(0, 7).join(' ').trim();
}

function titleMatches(title, query) {
  const titleStems = stemWords(title);
  const queryStems = stemWords(query);
  if (!queryStems.length) return true;
  const matches = queryStems.filter((stem) => titleStems.some((titleStem) => titleStem.startsWith(stem)));
  return matches.length > 0;
}

// Проверяем, что найденный файл действительно пересекается с запросом.
// Английские названия отсеиваются — для них сработает запасной поиск по Википедии.
function matchesQuery(image, cleaned) {
  const words = cleaned.split(' ').filter((word) => word.length >= 3);
  if (!words.length) return true;

  const haystack = stemWords(`${image.title || ''} ${safeDecode(image.pageUrl || '')}`);
  const hits = words.filter((word) => {
    const base = stem(word);
    if (haystack.some((item) => item.startsWith(base))) return true;
    // «Парабола» и «квадратичная функция» — синонимы в контексте графиков.
    if (base.startsWith('парабол') && haystack.some((item) => item.startsWith('квадратич') || item.includes('parabol'))) {
      return true;
    }
    if (base.startsWith('квадратич') && haystack.some((item) => item.startsWith('парабол') || item.includes('parabol'))) {
      return true;
    }
    return false;
  }).length;

  if (hits === 0) return false;
  return words.length >= 2 ? hits >= 2 : true;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function stemWords(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/i)
    .filter((word) => word.length >= 4)
    .map(stem);
}

function stem(word) {
  if (word.length < 5) return word;
  return word.replace(
    /(ами|ями|ах|ях|ов|ев|ой|ей|ом|ем|ий|ый|ая|яя|ое|ее|ые|ие|ую|юю|ам|ям|ия|ию|ье|ья|ьи|ы|и|а|я|о|е|у|ю|ь)$/i,
    ''
  );
}

function isIrrelevant(image, subjectId, query, caption = '') {
  const text = `${image.title || ''} ${safeDecode(image.pageUrl || '')}`.toLowerCase();
  const context = `${query} ${caption}`.toLowerCase();
  if (BAD_TITLE_WORDS.test(text)) return true;

  // «Парабола» по-английски — parable. Для математики такие картинки не нужны.
  if (subjectId === 'algebra' && /parable|bible|bowyer|luke|jesus|church|saint/i.test(text)) {
    return true;
  }
  if (/парабол|квадратич/i.test(query) && /quartic|desert|sand|dune/i.test(text)) {
    return true;
  }
  // Кривая другого типа не должна выдаваться за параболу.
  if (/парабол|квадратич/i.test(context) && /линейн|linear/i.test(text)) {
    return true;
  }
  // Зонная структура уместна в теме полупроводников, но не в законе сохранения энергии.
  if (
    /энергетических зон|band structure|semiconductor/i.test(text) &&
    !/полупровод|зон(а|ы|у|ой|ами|ах)?\b/i.test(context)
  ) {
    return true;
  }
  // Земной шар из космоса — не схема фотосинтеза.
  if (/фотосинтез/i.test(context) && /biosphere|earth|planet|space|фотоэффект/i.test(text)) {
    return true;
  }
  // Для точных наук фотографии посёлков и панорамы улиц бесполезны.
  if (
    !['geography', 'history', 'world', 'social'].includes(subjectId) &&
    /panoramio|пос[её]лок|деревн|улиц|проспект|переулок|вокзал|платформ|станци|микрорайон|городск(ая|ой) свалк/i.test(
      text
    )
  ) {
    return true;
  }
  if (/пушкин|толстой|достоевский|лермонтов|гоголь|чехов/i.test(query) && /калипсо|статуя|памятник/i.test(text)) {
    return true;
  }
  return false;
}

function normalizeImageHost(url) {
  return String(url || '').replace('//thumb.wikimedia.org/', '//upload.wikimedia.org/');
}

function cleanCommonsTitle(value) {
  const text = String(value || '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\.(jpe?g|png|gif|webp|svg)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const russian = text.match(/label QS:Lru,"([^"]+)"/i);
  if (russian) return russian[1].trim();
  if (text.length <= 110) return text;
  return `${text.slice(0, 100).replace(/[\s,;:.]+$/, '')}…`;
}

async function enrichFromCommons(image, thumbUrl) {
  try {
    const fileName = commonsFileName(thumbUrl);
    if (!fileName) return;
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      origin: '*',
      titles: `File:${fileName}`,
      prop: 'imageinfo',
      iiprop: 'extmetadata|url'
    });
    const data = await requestJson(`${COMMONS_API}?${params}`);
    const page = Object.values(data?.query?.pages || {})[0];
    const info = page?.imageinfo?.[0];
    if (!info) return;
    const meta = info.extmetadata || {};
    const author = stripHtml(meta.Artist?.value || '');
    const license = stripHtml(meta.LicenseShortName?.value || '');
    const title = cleanCommonsTitle(stripHtml(meta.ObjectName?.value || ''));
    if (author) image.credit = author;
    if (license) image.license = license;
    if (title) image.title = title;
    if (info.descriptionurl) image.pageUrl = info.descriptionurl;
    image.source = 'Wikimedia Commons';
  } catch {
    // Метаданные необязательны: картинка уже найдена.
  }
}

function commonsFileName(url) {
  try {
    const raw = decodeURIComponent(String(url).split('?')[0]);
    let name = raw.split('/').pop() || '';
    name = name.replace(/^\d+px-/, '');
    if (/\.svg\.png$/i.test(name)) name = name.replace(/\.png$/i, '');
    return name || '';
  } catch {
    return '';
  }
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

/* =========================================================
   Сеть, кэш и таймауты
   ========================================================= */

async function requestJson(url) {
  const wait = Math.max(0, REQUEST_GAP - (Date.now() - lastRequestAt));
  if (wait) await delay(wait);
  lastRequestAt = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });

    if (response.status === 429) {
      await delay(1200);
      const retry = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (!retry.ok) throw new Error(`HTTP ${retry.status}`);
      return await retry.json();
    }

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getCached(key) {
  const item = cache.get(key);
  if (item && Date.now() - item.time < CACHE_TTL) return item.value;

  const stored = persistentCache[key];
  if (stored && Date.now() - stored.time < CACHE_TTL) {
    cache.set(key, stored);
    return stored.value;
  }
  return undefined;
}

function setCached(key, value) {
  const item = { time: Date.now(), value };
  cache.set(key, item);
  persistentCache[key] = item;
  prunePersistentCache();
}

function prunePersistentCache() {
  const keys = Object.keys(persistentCache);
  if (keys.length <= 80) {
    savePersistentCache();
    return;
  }
  keys
    .sort((a, b) => (persistentCache[a]?.time || 0) - (persistentCache[b]?.time || 0))
    .slice(0, keys.length - 60)
    .forEach((key) => delete persistentCache[key]);
  savePersistentCache();
}

function loadPersistentCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function savePersistentCache() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(persistentCache));
  } catch {
    persistentCache = {};
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {}
  }
}

function stripHtml(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
