'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');
const { URL } = require('node:url');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY = 2 * 1024 * 1024;
const AI_TIMEOUT = 115000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  res.on('finish', () => {
    console.log(`${req.method} ${req.url} → ${res.statusCode} (${Date.now() - started} ms)`);
  });

  setSecurityHeaders(res);

  try {
    if (req.url.startsWith('/api/')) {
      await handleApi(req, res);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Метод не поддерживается' });
      return;
    }

    serveStatic(req, res);
  } catch (error) {
    console.error('Ошибка сервера:', error);
    if (!res.headersSent) {
      sendJson(res, error.status || 500, {
        error: 'Внутренняя ошибка сервера',
        detail: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    } else {
      res.end();
    }
  }
});

/* =========================================================
   API
   ========================================================= */

async function handleApi(req, res) {
  const pathname = new URL(req.url, 'http://localhost').pathname;

  if (pathname === '/api/health') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Метод не поддерживается' });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      proxy: true,
      node: process.version,
      time: new Date().toISOString()
    });
    return;
  }

  if (pathname === '/api/ai') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Метод не поддерживается' });
      return;
    }
    await proxyAI(req, res);
    return;
  }

  sendJson(res, 404, { error: 'API-метод не найден' });
}

async function proxyAI(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (error) {
    sendJson(res, 400, { error: error.message || 'Некорректный JSON' });
    return;
  }

  const baseUrl = String(body.baseUrl || '').trim();
  const model = String(body.model || '').trim();
  const apiKey = String(body.apiKey || '').trim();
  const messages = body.messages;

  if (!baseUrl || !model || !Array.isArray(messages) || messages.length === 0) {
    sendJson(res, 400, {
      error: 'Нужны поля baseUrl, model и messages'
    });
    return;
  }

  let endpoint;
  try {
    endpoint = buildEndpoint(baseUrl);
  } catch (error) {
    sendJson(res, 400, { error: 'Некорректный Base URL', detail: error.message });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const payload = {
    model,
    messages,
    temperature: clamp(Number(body.temperature) || 0.7, 0, 1.2),
    max_tokens: clamp(Number(body.maxTokens) || 3200, 16, 8000),
    stream: false
  };

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'KonspektAI/1.0 (local study app)'
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (endpoint.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = `http://localhost:${PORT}`;
    headers['X-Title'] = 'KonspektAI';
  }

  const post = (modelName) =>
    fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, model: modelName }),
      signal: controller.signal
    });

  try {
    let upstream = await post(model);
    let raw = await upstream.text();
    let data = parseJson(raw);

    // Алиас openai у Pollinations иногда указывает на несуществующую модель
    // («openai/gpt-6-luna:classic»). Пробуем рабочий openai-fast.
    if (!upstream.ok && isBrokenModel(upstream.status, raw) && model !== 'openai-fast') {
      upstream = await post('openai-fast');
      raw = await upstream.text();
      data = parseJson(raw);
    }

    if (!upstream.ok && isBrokenModel(upstream.status, raw)) {
      const fallback = await pollinationsTextFallback(messages, controller.signal);
      if (fallback.text) {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        });
        res.end(JSON.stringify(openAiShape(fallback.text)));
        return;
      }
      if (fallback.status === 402) {
        // Отдаём лимит как есть, чтобы клиент дождался слота и повторил запрос.
        res.writeHead(402, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        });
        res.end(
          fallback.raw ||
            JSON.stringify({ error: { message: 'Лимит бесплатной модели', status: 402 } })
        );
        return;
      }
    }

    if (!upstream.ok) {
      const message =
        data?.error?.message ||
        data?.message ||
        (typeof data?.error === 'string' ? data.error : '') ||
        raw.slice(0, 400) ||
        `Провайдер ответил HTTP ${upstream.status}`;

      sendJson(res, upstream.status, {
        error: {
          message,
          status: upstream.status
        }
      });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(raw || JSON.stringify(data));
  } catch (error) {
    if (error.name === 'AbortError') {
      sendJson(res, 504, {
        error: 'Провайдер не ответил за отведённое время'
      });
      return;
    }
    sendJson(res, 502, {
      error: 'Не удалось связаться с провайдером',
      detail: error.message
    });
  } finally {
    clearTimeout(timer);
  }
}

function isBrokenModel(status, raw) {
  return status === 400 && /invalid model or alias/i.test(raw);
}

function parseJson(raw) {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// Pollinations иногда ломает OpenAI-совместимый эндпоинт, но обычный текстовый
// GET-эндпоинт продолжает работать. Используем его как резерв.
async function pollinationsTextFallback(messages, signal) {
  const list = Array.isArray(messages) ? messages : [];
  const system = list
    .filter((item) => item.role === 'system' && item.content)
    .map((item) => String(item.content))
    .join('\n\n');
  const user = [...list].reverse().find((item) => item.role === 'user' && item.content);
  let prompt = user ? String(user.content) : '';
  if (!prompt) return {};

  if (prompt.length > 12000) prompt = prompt.slice(0, 12000);
  const url = new URL(`https://text.pollinations.ai/${encodeURIComponent(prompt)}`);
  // Не задаём model: алиасы у Pollinations периодически указывают на
  // несуществующую модель, а модель по умолчанию работает стабильнее.
  if (system) url.searchParams.set('system', system.slice(0, 2000));

  try {
    let response = await fetch(url, {
      signal,
      headers: { 'User-Agent': 'KonspektAI/1.0 (study app)' }
    });

    // У бесплатного тарифа GET-эндпоинт делит лимит с POST: 1 ответ в 45 с.
    // Если слот занят, ждём и пробуем ещё раз.
    if (response.status === 402) {
      const body = await response.text();
      const wait = retryAfterMs(body);
      if (wait > 0 && !signal.aborted) {
        await sleep(wait);
        if (signal.aborted) return { status: 0 };
        response = await fetch(url, {
          signal,
          headers: { 'User-Agent': 'KonspektAI/1.0 (study app)' }
        });
      } else {
        return { status: 402, raw: body };
      }
    }

    if (!response.ok) {
      return { status: response.status, raw: (await response.text()).slice(0, 400) };
    }
    return { text: (await response.text()).trim() };
  } catch {
    return { status: 0 };
  }
}

function retryAfterMs(text) {
  const value = String(text || '');
  const match =
    value.match(/retry after\s+(\d+)\s*s/i) || value.match(/wait\s+(\d+)\s+seconds?/i);
  if (!match) return 0;
  return Math.min(Number(match[1]) * 1000 + 1500, 55000);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function openAiShape(text) {
  return {
    id: `konspektai-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'openai',
    choices: [
      { index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }
    ],
    usage: {}
  };
}

function buildEndpoint(baseUrl) {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Разрешены только http:// и https://');
  }

  if (url.hostname === 'text.pollinations.ai') {
    if (!url.pathname || url.pathname === '/') url.pathname = '/openai';
    return url.toString();
  }

  let pathname = url.pathname.replace(/\/+$/, '');
  if (!/\/chat\/completions$/.test(pathname)) pathname += '/chat/completions';
  url.pathname = pathname;
  return url.toString();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Слишком большой запрос'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (error) {
        reject(new Error('Некорректный JSON в теле запроса'));
      }
    });

    req.on('error', reject);
  });
}

/* =========================================================
   Статика
   ========================================================= */

function serveStatic(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    sendText(res, 400, 'Некорректный адрес');
    return;
  }

  if (pathname === '/') pathname = '/index.html';

  const relative = pathname.replace(/^[/\\]+/, '');
  let filePath = path.resolve(ROOT, relative);

  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    sendText(res, 403, 'Доступ запрещён');
    return;
  }

  fs.stat(filePath, (error, stats) => {
    if (!error && stats.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }

    fs.stat(filePath, (statError, fileStats) => {
      if (statError || !fileStats.isFile()) {
        sendText(res, 404, 'Файл не найден');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const cache =
        ext === '.html' || ext === '.css' || ext === '.js'
          ? 'no-cache'
          : 'public, max-age=3600';

      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': fileStats.size,
        'Cache-Control': cache,
        'Last-Modified': fileStats.mtime.toUTCString()
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const stream = fs.createReadStream(filePath);
      stream.on('error', () => {
        if (!res.headersSent) sendText(res, 500, 'Ошибка чтения файла');
        else res.end();
      });
      stream.pipe(res);
    });
  });
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(text);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/* =========================================================
   Запуск
   ========================================================= */

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\nПорт ${PORT} уже занят.`);
    console.error(`Закройте другой процесс или запустите: set PORT=5174 && node server.js\n`);
    process.exit(1);
  }
  console.error(error);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  КонспектAI — параграфы для 9 класса');
  console.log(`  Открыть: http://localhost:${PORT}`);
  console.log('  Бесплатная модель работает без ключа.');
  console.log('  Остановка: Ctrl+C');
  console.log('');

  if (process.argv.includes('--open')) {
    setTimeout(() => openBrowser(`http://localhost:${PORT}`), 350);
  }
});

function openBrowser(url) {
  let command;
  if (process.platform === 'win32') {
    command = `start "" "${url}"`;
  } else if (process.platform === 'darwin') {
    command = `open "${url}"`;
  } else {
    command = `xdg-open "${url}"`;
  }
  exec(command, (error) => {
    if (error) console.log(`Откройте вручную: ${url}`);
  });
}
