// Резервный режим без нейросети: собирает учебный текст из статьи Википедии.
// Всегда явно помечается как демо-версия.

const TIPS = {
  algebra: [
    'Выпиши определение и формулу в тетрадь, затем подставь два-три своих числа.',
    'Построй график или схему — так зависимость запоминается быстрее.',
    'Проверь себя на простом примере, а потом усложни условие.'
  ],
  geometry: [
    'Сделай чертёж и подпиши все известные величины.',
    'Проговори, какие теоремы связывают данные и искомые элементы.',
    'Реши задачу двумя способами, если это возможно.'
  ],
  physics: [
    'Запиши дано, формулу и единицы измерения — это половина решения.',
    'Переведи все величины в СИ до подстановки в формулу.',
    'Проверь, что результат разумный по порядку величины.'
  ],
  chemistry: [
    'Запиши уравнение реакции и расставь коэффициенты.',
    'Отметь, какие вещества выпадают в осадок или выделяются газом.',
    'Повтори правила техники безопасности перед опытом.'
  ],
  biology: [
    'Нарисуй схему процесса или строения — так видно связи.',
    'Найди пример из жизни, который иллюстрирует правило.',
    'Сравни объект с похожим и выдели два-три отличия.'
  ],
  history: [
    'Составь хронологическую таблицу: дата — событие — значение.',
    'Определи причины, ход и последствия события.',
    'Свяжи событие с предыдущей и следующей темой курса.'
  ],
  literature: [
    'Читай не только сюжет, но и детали: портрет, речь, пейзаж.',
    'Выпиши две-три цитаты, которые подтверждают твою мысль.',
    'Сформулируй тему и идею произведения одним предложением.'
  ]
};

const GENERIC_TIPS = [
  'Сформулируй главное определение своими словами.',
  'Найди в теме причину, механизм и следствие.',
  'Придумай свой пример, который не встречался в тексте.'
];

export async function generateDemoParagraph({ subject, topic, images = true }) {
  const article = await fetchArticle(topic);
  const tips = TIPS[subject.id] || GENERIC_TIPS;
  const paragraphs = article?.extract ? splitParagraphs(article.extract) : [];
  const body = paragraphs.slice(0, 4);
  const intro = body.length ? body.shift() : '';

  const parts = [`# ${article?.title || topic}`, ''];

  parts.push(
    '> **Демо-версия.** Нейросеть сейчас недоступна, поэтому текст собран из открытой энциклопедической статьи. Подключите ИИ в настройках, чтобы получить полноценный параграф.',
    ''
  );

  if (intro) {
    parts.push(intro, '');
  } else {
    parts.push(
      `Эта страница — демонстрационный параграф по теме «${topic}». Он показывает, как выглядит готовый материал: с разделами, иллюстрацией, вопросами и блоком для запоминания.`,
      ''
    );
  }

  if (body.length) {
    parts.push('## Что важно понять', '');
    body.forEach((paragraph) => parts.push(paragraph, ''));
  }

  parts.push('## Как разобраться в теме', '');
  tips.forEach((tip, index) => parts.push(`${index + 1}. ${tip}`));
  parts.push('');

  if (images) {
    parts.push(`[[IMAGE: ${topic} | ${topic}]]`, '');
  }

  parts.push(
    '> **Запомнить**',
    `> - Главное в теме «${topic}» — понять определение, механизм и границы применимости.`,
    '> - Любое правило лучше работает вместе с примером.',
    '> - Проверяй себя вопросами, а не перечитыванием.',
    ''
  );

  parts.push(
    '## Проверь себя',
    '',
    `1. Сформулируй, что такое «${topic}», своими словами.`,
    '2. Приведи пример из жизни или из другой темы курса, где это пригодится.',
    '3. Что будет, если изменить одно из условий? Объясни последствия.',
    ''
  );

  return {
    markdown: parts.join('\n'),
    title: article?.title || topic,
    source: article?.pageUrl || ''
  };
}

async function fetchArticle(topic) {
  try {
    const direct = await queryWikipedia({
      action: 'query',
      format: 'json',
      origin: '*',
      prop: 'extracts|pageimages',
      exintro: '1',
      explaintext: '1',
      redirects: '1',
      titles: topic,
      piprop: 'thumbnail',
      pithumbsize: '1000'
    });
    const page = Object.values(direct?.query?.pages || {})[0];
    if (page?.extract) {
      return {
        title: page.title,
        extract: page.extract,
        pageUrl: page.pageid ? `https://ru.wikipedia.org/?curid=${page.pageid}` : ''
      };
    }

    const search = await queryWikipedia({
      action: 'query',
      format: 'json',
      origin: '*',
      generator: 'search',
      gsrsearch: topic,
      gsrlimit: '1',
      gsrnamespace: '0',
      prop: 'extracts|pageimages',
      exintro: '1',
      explaintext: '1',
      piprop: 'thumbnail',
      pithumbsize: '1000'
    });
    const found = Object.values(search?.query?.pages || {})[0];
    if (found?.extract) {
      return {
        title: found.title,
        extract: found.extract,
        pageUrl: found.pageid ? `https://ru.wikipedia.org/?curid=${found.pageid}` : ''
      };
    }
  } catch (error) {
    // Демо-режим не должен падать из-за сети.
  }
  return null;
}

async function queryWikipedia(params) {
  const url = `https://ru.wikipedia.org/w/api.php?${new URLSearchParams(params)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function firstSentences(text, count) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const sentences = clean.match(/[^.!?]+[.!?]+/g) || [clean];
  return sentences.slice(0, count).join(' ').trim();
}

function splitParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter((paragraph) => paragraph.length > 80)
    .map((paragraph) => (paragraph.length > 900 ? firstSentences(paragraph, 5) : paragraph))
    .slice(0, 5);
}
