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

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const raw = await upstream.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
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
