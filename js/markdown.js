// Безопасный рендер Markdown: формулы, изображения, таблицы.
// Нейросеть — недоверенный источник, поэтому HTML очищается через DOMPurify.

const IMAGE_RE = /\[\[\s*(?:IMAGE|ИЛЛЮСТРАЦИЯ)\s*:\s*([^|\]\n]+?)\s*(?:\|\s*([^\]\n]+?))?\s*\]\]/gi;

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/\n/g, ' ');
}

export function cleanModelOutput(text) {
  let out = String(text || '').replace(/\r\n/g, '\n').trim();
  const wrapped = out.match(/^```(?:markdown|md)?[ \t]*\n([\s\S]*?)\n```[ \t]*$/i);
  if (wrapped) out = wrapped[1].trim();
  return out;
}

export function prepareParagraph(text, { topic, images = true } = {}) {
  let markdown = cleanModelOutput(text);

  // Если модель начала с пояснения, отбрасываем всё до первого заголовка H1.
  const headingIndex = markdown.search(/^#\s+\S/m);
  if (headingIndex > 0) markdown = markdown.slice(headingIndex);

  let title = topic || 'Параграф';
  const titleMatch = markdown.match(/^#\s+(.+)$/m);
  if (titleMatch) {
    title = titleMatch[1].replace(/[*_`]/g, '').trim() || title;
    markdown = markdown.replace(/^#\s+.+\n?/m, '');
  }

  markdown = markdown.replace(/^\s*(?:---|\*\*\*|___)\s*\n/, '').trim();

  // Гарантируем хотя бы одну иллюстрацию, если они включены.
  if (images && !IMAGE_RE.test(markdown)) {
    IMAGE_RE.lastIndex = 0;
    const marker = `[[IMAGE: ${topic || title} | ${topic || title}]]`;
    const firstBreak = markdown.indexOf('\n\n');
    if (firstBreak > 0) {
      markdown = `${markdown.slice(0, firstBreak)}\n\n${marker}\n\n${markdown.slice(firstBreak + 2)}`;
    } else {
      markdown = `${marker}\n\n${markdown}`;
    }
  }
  IMAGE_RE.lastIndex = 0;

  return { title, markdown };
}

export function renderMarkdown(markdown, { images = true } = {}) {
  const math = [];
  const code = [];
  const prefix = `KX${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  let text = String(markdown || '').replace(/\r\n/g, '\n');

  // 1. Прячем код, чтобы формулы и маркеры картинок внутри него не трогались.
  text = text.replace(/```[\s\S]*?```/g, (block) => {
    const token = `${prefix}CODE${code.length}ZX`;
    code.push(block);
    return `\n\n${token}\n\n`;
  });
  text = text.replace(/`[^`\n]+`/g, (inline) => {
    const token = `${prefix}ICODE${code.length}ZX`;
    code.push(inline);
    return token;
  });

  // 2. Прячем формулы. Сначала выносные, потом строчные.
  const stash = (tex, display) => {
    const token = `${prefix}MATH${math.length}ZX`;
    math.push({ tex, display });
    return token;
  };

  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, tex) => stash(tex.trim(), true));
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, tex) => stash(tex.trim(), true));
  text = text.replace(/(?<!\\)\$(?!\$)([^$\n]+?)(?<!\\)\$(?!\$)/g, (_, tex) =>
    stash(tex.trim(), false)
  );
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, tex) => stash(tex.trim(), false));

  // 3. Маркеры иллюстраций превращаем в каркас figure — картинки подставит app.js.
  text = text.replace(IMAGE_RE, (_, query, caption) => {
    if (!images) return '';
    return `\n\n<figure class="doc-figure" data-query="${escapeAttr(query.trim())}" data-caption="${escapeAttr(
      (caption || '').trim()
    )}"><div class="figure-loading"><span class="figure-spinner" aria-hidden="true"></span><span>Подбираем иллюстрацию…</span></div></figure>\n\n`;
  });

  // 4. Возвращаем код на место — marked сам его отрендерит.
  code.forEach((value, index) => {
    text = text.replace(`${prefix}CODE${index}ZX`, () => value);
    text = text.replace(`${prefix}ICODE${index}ZX`, () => value);
  });

  let html = marked.parse(text, { gfm: true, breaks: false, headerIds: false, mangle: false });

  html = DOMPurify.sanitize(html, {
    ADD_ATTR: [
      'target',
      'data-query',
      'data-caption',
      'data-tex',
      'data-display',
      'loading',
      'decoding',
      'referrerpolicy'
    ],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick'],
    ADD_TAGS: ['figure', 'figcaption']
  });

  // 5. Возвращаем формулы уже как безопасные span'ы, их отрисует KaTeX.
  math.forEach((item, index) => {
    const replacement = `<span class="${item.display ? 'math-display' : 'math-inline'}" data-tex="${escapeAttr(
      item.tex
    )}" data-display="${item.display ? 'true' : 'false'}"></span>`;
    html = html.replace(`${prefix}MATH${index}ZX`, () => replacement);
  });

  return html;
}

export function extractPlainText(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/\[\[[^\]]+\]\]/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countWords(text) {
  const plain = extractPlainText(text);
  if (!plain) return 0;
  return plain.split(/\s+/).filter((word) => /[a-zа-яё0-9]/i.test(word)).length;
}

export function readingMinutes(words) {
  return Math.max(1, Math.round(words / 180));
}

export function plural(count, forms) {
  const n = Math.abs(count) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return forms[2];
  if (n1 > 1 && n1 < 5) return forms[1];
  if (n1 === 1) return forms[0];
  return forms[2];
}
