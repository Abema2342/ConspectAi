export const PROVIDERS = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    badge: 'бесплатный ключ',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash-lite',
    keyNeeded: true,
    simple: true,
    note: 'Нужен только бесплатный ключ: <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>. Модель подберётся автоматически.'
  },
  {
    id: 'pollinations',
    name: 'Pollinations',
    badge: 'бесплатно',
    baseUrl: 'https://text.pollinations.ai/openai',
    model: 'openai-fast',
    keyNeeded: false,
    note: 'Бесплатная нейросеть без ключа. Работает через локальный сервер или прокси — прямые запросы из браузера сервис блокирует.'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: 'ключ',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    keyNeeded: true,
    note: 'Один ключ — сотни моделей, есть бесплатные (например, deepseek/deepseek-chat-v3-0324:free). Ключ: openrouter.ai/keys'
  },
  {
    id: 'openai',
    name: 'OpenAI',
    badge: 'ключ',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyNeeded: true,
    note: 'Нужен ключ OpenAI. Подойдёт модель gpt-4o-mini или новее.'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    badge: 'ключ',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyNeeded: true,
    note: 'Недорогая модель с хорошим русским. Ключ: platform.deepseek.com'
  },
  {
    id: 'ollama',
    name: 'Ollama',
    badge: 'локально',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'llama3.1',
    keyNeeded: false,
    note: 'Локальные модели без интернета. Сначала запустите: ollama run llama3.1'
  },
  {
    id: 'custom',
    name: 'Свой API',
    badge: 'OpenAI-совместимый',
    baseUrl: '',
    model: '',
    keyNeeded: false,
    note: 'Любой OpenAI-совместимый endpoint: /chat/completions. Ключ не обязателен.'
  }
];

export const DEFAULT_SETTINGS = {
  provider: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  model: 'gemini-3.5-flash-lite',
  apiKey: '',
  temperature: 0.7,
  proxyUrl: ''
};

// Google регулярно отключает старые модели Gemini (например, gemini-2.0-flash
// уже недоступна). Если выбранная модель не найдена, пробуем следующие.
const GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-2.0-flash'
];

const GEMINI_LEGACY_MODELS = new Set([
  '',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite'
]);

const SETTINGS_KEY = 'konspektai.settings.v2';
const POLLINATIONS_MODELS = new Set([
  'openai',
  'openai-fast',
  'gpt-oss',
  'gpt-oss-20b',
  'ovh-reasoning'
]);

// У Pollinations алиас openai периодически указывает на несуществующую модель
// («openai/gpt-6-luna:classic»), поэтому используем рабочий openai-fast.
const POLLINATIONS_DEFAULT = 'openai-fast';

// Pollinations принимает только короткие алиасы. Приводим случайные варианты
// вроде «openai/gpt-6-luna-classic» к рабочему значению.
export function normalizeModel(providerId, model) {
  const value = String(model || '').trim();
  if (providerId !== 'pollinations') return value;
  if (!value) return POLLINATIONS_DEFAULT;
  const alias = value.includes('/') ? value.split('/').pop() : value;
  if (alias === 'openai') return POLLINATIONS_DEFAULT;
  return POLLINATIONS_MODELS.has(alias) ? alias : POLLINATIONS_DEFAULT;
}
const MAX_TOKENS = 6000;
const REQUEST_TIMEOUT = 120000;

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || PROVIDERS[0];
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    const provider = getProvider(parsed.provider);
    const savedKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
    const savedModel = typeof parsed.model === 'string' ? parsed.model.trim() : '';

    // Старые настройки с анонимной Pollinations (без ключа) переводим на Gemini:
    // бесплатный доступ Pollinations сейчас сломан, а Gemini нужен только ключ.
    if (provider.id === 'pollinations' && !savedKey) {
      return {
        ...DEFAULT_SETTINGS,
        temperature: clamp(Number(parsed.temperature) || DEFAULT_SETTINGS.temperature, 0, 1.2)
      };
    }

    return {
      provider: provider.id,
      baseUrl: provider.simple
        ? provider.baseUrl || DEFAULT_SETTINGS.baseUrl
        : typeof parsed.baseUrl === 'string'
          ? parsed.baseUrl
          : provider.baseUrl || DEFAULT_SETTINGS.baseUrl,
      model:
        provider.id === 'gemini' && GEMINI_LEGACY_MODELS.has(savedModel)
          ? provider.model
          : normalizeModel(provider.id, savedModel || provider.model || DEFAULT_SETTINGS.model),
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      temperature: clamp(Number(parsed.temperature) || DEFAULT_SETTINGS.temperature, 0, 1.2),
      proxyUrl:
        !provider.simple && typeof parsed.proxyUrl === 'string' ? parsed.proxyUrl.trim() : ''
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function resetSettings() {
  localStorage.removeItem(SETTINGS_KEY);
}

export function providerReady(settings) {
  const preset = getProvider(settings.provider);
  if (preset.id === 'custom') return Boolean(settings.baseUrl && settings.model);
  if (!preset.keyNeeded) return true;
  return Boolean(settings.apiKey && settings.apiKey.trim());
}

export function providerSummary(settings) {
  const preset = getProvider(settings.provider);
  return {
    name: preset.name,
    model: settings.model || preset.model,
    free: preset.id === 'pollinations',
    local: preset.id === 'ollama',
    ready: providerReady(settings)
  };
}

export class AIError extends Error {
  constructor(message, { status = 0, detail = '', code = '' } = {}) {
    super(message);
    this.name = 'AIError';
    this.status = status;
    this.detail = detail;
    this.code = code;
  }
}

export async function generateWithAI({
  settings,
  messages,
  serverMode,
  signal,
  maxTokens = MAX_TOKENS,
  temperature = settings.temperature,
  allowShort = false,
  proxyUrl = ''
}) {
  const preset = getProvider(settings.provider);
  const baseUrl = (preset.simple ? preset.baseUrl : settings.baseUrl || preset.baseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  let model = normalizeModel(preset.id, settings.model || preset.model);

  if (!baseUrl || !model) {
    throw new AIError('Не заполнены адрес API или модель.', {
      code: 'config',
      detail: 'Откройте настройки и укажите base URL и название модели.'
    });
  }

  const proxyBase = serverMode || preset.simple ? '' : (proxyUrl || '').trim().replace(/\/+$/, '');

  const payload = {
    model,
    messages,
    temperature: clamp(Number(temperature) || 0.7, 0, 1.2),
    max_tokens: Math.min(Math.max(Number(maxTokens) || MAX_TOKENS, 16), 8000),
    stream: false
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  const sendRequest = () => {
    if (serverMode || proxyBase) {
      return fetch(proxyApiEndpoint(proxyBase), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl,
          model,
          apiKey: settings.apiKey || '',
          messages,
          temperature: payload.temperature,
          maxTokens: payload.max_tokens
        }),
        signal: controller.signal
      });
    }

    const endpoint = chatEndpoint(baseUrl);
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
    if (baseUrl.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = location.origin;
      headers['X-Title'] = 'KonspektAI';
    }
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  };

  try {
    let response;
    let raw = '';

    let switchedModel = false;
    let waitedForSlot = false;

    // У Gemini список моделей меняется: при «модель не найдена» перебираем
    // актуальные варианты, пока какой-нибудь не ответит.
    const geminiCandidates =
      preset.id === 'gemini'
        ? [model, ...GEMINI_FALLBACK_MODELS.filter((name) => name !== model)]
        : [];
    let geminiIndex = 0;
    const maxAttempts = preset.id === 'gemini' ? geminiCandidates.length + 2 : 4;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      response = await sendRequest();
      raw = await response.text();

      if (
        preset.id === 'gemini' &&
        geminiIndex + 1 < geminiCandidates.length &&
        isGeminiModelMissing(response.status, raw)
      ) {
        geminiIndex += 1;
        model = geminiCandidates[geminiIndex];
        payload.model = model;
        continue;
      }

      // У Pollinations алиас openai иногда ведёт на несуществующую модель.
      // Переключаемся на рабочий openai-fast и пробуем ещё раз.
      if (
        response.status === 400 &&
        preset.id === 'pollinations' &&
        !switchedModel &&
        model !== 'openai-fast' &&
        /invalid model or alias/i.test(raw)
      ) {
        switchedModel = true;
        model = 'openai-fast';
        payload.model = model;
        continue;
      }

      // Бесплатная модель пускает один запрос в 45 секунд. Дожидаемся слота и пробуем ещё раз.
      if (response.status === 402 && preset.id === 'pollinations' && !waitedForSlot) {
        waitedForSlot = true;
        const seconds = Number((/Retry after (\d+)\s*s/i.exec(raw) || [])[1] || 45);
        await delay(Math.min(Math.max(seconds, 1), 50) * 1000, controller.signal);
        continue;
      }

      break;
    }
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      throw errorFromResponse(response.status, data, raw, preset);
    }

    // Запоминаем модель, которая реально ответила, чтобы не перебирать снова.
    if (preset.id === 'gemini' && model !== settings.model) {
      try {
        saveSettings({ ...settings, provider: 'gemini', baseUrl: preset.baseUrl, model, proxyUrl: '' });
        if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('konspektai:model-changed', { detail: { model } }));
        }
      } catch {
        /* localStorage может быть недоступен — не критично */
      }
    }

    const content = extractContent(data);
    if (!content) {
      throw new AIError('Нейросеть вернула пустой ответ.', {
        status: response.status,
        detail: raw.slice(0, 500),
        code: 'empty'
      });
    }
    if (!allowShort && content.trim().length < 80) {
      throw new AIError('Ответ получился слишком коротким. Попробуйте ещё раз или выберите другую модель.', {
        detail: content.slice(0, 300),
        code: 'short'
      });
    }
    return content.trim();
  } catch (error) {
    if (error.name === 'AbortError') {
      if (signal?.aborted) {
        const abort = new Error('Генерация отменена');
        abort.name = 'AbortError';
        throw abort;
      }
      throw new AIError('Нейросеть не ответила за 2 минуты. Попробуйте ещё раз или выберите другую модель.', {
        code: 'timeout'
      });
    }
    if (error instanceof AIError) throw error;
    if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
      if (preset.id === 'pollinations' && !serverMode) {
        throw new AIError(
          'Не удалось связаться с бесплатной моделью. Проверьте интернет или укажите адрес прокси в настройках.',
          {
            detail: `${error.message}\n\nМожно запустить сайт командой npm start, указать адрес прокси или подключить провайдера с API-ключом (OpenRouter, OpenAI, DeepSeek).`,
            code: 'pollinations-cors'
          }
        );
      }
      throw new AIError('Не удалось связаться с нейросетью. Проверьте интернет и адрес API.', {
        detail: error.message,
        code: 'network'
      });
    }
    throw new AIError('Ошибка при обращении к нейросети.', {
      detail: error.message,
      code: 'unknown'
    });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export async function testProvider(settings, serverMode, proxyUrl = '') {
  const text = await generateWithAI({
    settings,
    serverMode,
    maxTokens: 24,
    temperature: 0,
    allowShort: true,
    proxyUrl,
    messages: [
      { role: 'system', content: 'Отвечай предельно коротко.' },
      { role: 'user', content: 'Ответь одним словом: работает' }
    ]
  });
  return text.trim();
}

function extractContent(data) {
  const message = data?.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('')
      .trim();
  }
  if (typeof data?.output_text === 'string') return data.output_text;
  if (typeof data?.response === 'string') return data.response;
  return '';
}

function isGeminiModelMissing(status, raw) {
  if (status === 404) return true;
  return (
    status === 400 &&
    /is not found|not supported for generatecontent|unknown model|invalid model/i.test(raw)
  );
}

function errorFromResponse(status, data, raw, preset) {
  const providerMessage =
    data?.error?.message || data?.message || data?.error || (raw || '').slice(0, 300);
  const detail = typeof providerMessage === 'string' ? providerMessage : JSON.stringify(providerMessage);

  if (status === 400 && preset.id === 'gemini' && /api key|api_key|invalid.*key/i.test(detail)) {
    return new AIError(
      'Google Gemini не принял ключ. Скопируйте ключ из aistudio.google.com/apikey целиком (он начинается на AQ. или AIza…) и вставьте в поле «Ключ Google Gemini».',
      { status, detail, code: 'auth' }
    );
  }
  if (status === 401 || status === 403) {
    if (preset.id === 'pollinations') {
      if (/turnstile/i.test(detail)) {
        return new AIError(
          'Pollinations больше не принимает прямые запросы из браузера. Нужен прокси: запустите сайт через npm start или укажите адрес прокси в настройках.',
          { status, detail, code: 'turnstile' }
        );
      }
      return new AIError(
        'Бесплатная модель отклонила запрос. Попробуйте позже или укажите адрес прокси в настройках.',
        { status, detail, code: 'pollinations-cors' }
      );
    }
    if (preset.id === 'gemini') {
      if (status === 401 || /unauthenticated|api_key_invalid|api key not valid|api key expired/i.test(detail)) {
        return new AIError(
          'Google Gemini пока не принял ключ. Если ключ создан только что (начинается на AQ.), подождите около минуты и нажмите «Проверить подключение» ещё раз. Если не поможет — проверьте, что ключ скопирован целиком.',
          { status, detail, code: 'auth' }
        );
      }
      return new AIError(
        'Google Gemini запретил доступ. Проверьте, что ключ активен, не ограничен и Generative Language API включён в его проекте (aistudio.google.com/apikey).',
        { status, detail, code: 'auth' }
      );
    }
    return new AIError('Провайдер отклонил ключ или доступ. Проверьте API-ключ в настройках.', {
      status,
      detail,
      code: 'auth'
    });
  }
  if (status === 402 && preset.id !== 'pollinations') {
    return new AIError(
      preset.id === 'gemini'
        ? 'Квота Google Gemini закончилась. Подождите до следующего дня или создайте новый ключ в другом проекте на aistudio.google.com/apikey.'
        : 'На балансе провайдера недостаточно средств.',
      { status, detail, code: preset.id === 'gemini' ? 'rate-limit' : 'payment' }
    );
  }
  if (status === 402) {
    if (preset.id === 'pollinations') {
      const seconds = (/Retry after (\d+)\s*s/i.exec(detail) || [])[1];
      return new AIError(
        seconds
          ? `Бесплатная модель принимает один запрос в 45 секунд. Подождите ${seconds} с и попробуйте снова.`
          : 'Бесплатная модель принимает один запрос в 45 секунд. Подождите немного и попробуйте снова.',
        { status, detail, code: 'rate-limit' }
      );
    }
    return new AIError('На балансе провайдера недостаточно средств.', { status, detail, code: 'payment' });
  }
  if (status === 400 && /invalid model|not a valid model|model.*not found/i.test(detail)) {
    return new AIError(
      preset.id === 'pollinations'
        ? 'Бесплатная Pollinations сломалась на стороне сервиса. Подключите бесплатный ключ Google Gemini в настройках или попробуйте позже.'
        : 'Модель не найдена. Проверьте название модели в настройках.',
      { status, detail, code: 'model' }
    );
  }
  if (status === 404) {
    if (preset.id === 'gemini') {
      return new AIError(
        'Google Gemini не нашёл доступную модель для вашего ключа. Проверьте, что ключ создан на aistudio.google.com/apikey и активен.',
        { status, detail, code: 'not-found' }
      );
    }
    return new AIError('Модель или адрес API не найдены. Проверьте название модели и base URL.', {
      status,
      detail,
      code: 'not-found'
    });
  }
  if (status === 429) {
    return new AIError('Слишком много запросов. Подождите минуту и попробуйте снова.', {
      status,
      detail,
      code: 'rate-limit'
    });
  }
  if (status >= 500) {
    return new AIError('Нейросеть временно недоступна. Попробуйте ещё раз через минуту.', {
      status,
      detail,
      code: 'server'
    });
  }
  return new AIError('Провайдер вернул ошибку. Попробуйте ещё раз или смените модель.', {
    status,
    detail,
    code: 'provider'
  });
}

function proxyApiEndpoint(proxyBase) {
  if (!proxyBase) return '/api/ai';
  return `${proxyBase}/api/ai`;
}

function chatEndpoint(baseUrl) {
  if (/\/chat\/completions$/.test(baseUrl)) return baseUrl;
  if (baseUrl.includes('text.pollinations.ai')) return baseUrl;
  return `${baseUrl}/chat/completions`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (!signal) return;
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        const error = new Error('Генерация отменена');
        error.name = 'AbortError';
        reject(error);
      },
      { once: true }
    );
  });
}
