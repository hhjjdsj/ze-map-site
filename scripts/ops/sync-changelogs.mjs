#!/usr/bin/env node
/**
 * 同步 Steam 创意工坊「改动说明」到 data/workshop-changelog/<workshopId>.json。
 *
 * 用法：
 *   node scripts/ops/sync-changelogs.mjs --slug ze_devil_may_cry --force
 *   node scripts/ops/sync-changelogs.mjs --limit 200 --max-age-days 7
 *   node scripts/ops/sync-changelogs.mjs --limit 200 --sort slug
 *   node scripts/ops/sync-changelogs.mjs --only-existing --all-pages --force
 *
 * 设计：
 *   - 只读公开页面，带上正常 UA；请求间 sleep，避免被 Steam 限流；
 *   - 已经有数据且 fetchedAt 在 max-age-days 内的地图默认跳过（增量刷新）；
 *   - 地图清单来自 data/workshop/*.json（覆盖全站），research 补漏，不依赖生成后的 MDX；
 *   - 默认按工坊 timeUpdated 倒序，先补最近有动作的图；--sort slug 可回到按名字处理；
 *   - 默认抓 2 页（约 20 条）；--all-pages 会一直翻到空页，用于补全历史；
 *   - 新结果会与旧记录合并，抓取异常返回空页时不会清空已有历史。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RESEARCH = path.join(ROOT, 'data/research');
const WORKSHOP = path.join(ROOT, 'data/workshop');
const OUT_DIR = path.join(ROOT, 'data/workshop-changelog');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(name);
const LIMIT = Number(arg('--limit', '0')) || 0;
const MAX_AGE_DAYS = Number(arg('--max-age-days', '7'));
const SLUG = arg('--slug');
const FORCE = has('--force');
const PAGES = Math.max(1, Number(arg('--pages', '2')));
const SORT = arg('--sort', 'updated');
const ALL_PAGES = has('--all-pages');
const ONLY_EXISTING = has('--only-existing');
const ONLY_EMPTY = has('--only-empty');
const EMPTY_RETRY_DAYS = Number(arg('--empty-retry-days', '3'));
const DELAY = Math.max(400, Number(arg('--delay', '1200')));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const strip = (html) => html
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/\r/g, '')
  .trim();

function parseDate(text) {
  const m = /Update:\s*(\d{1,2})\s+(\w{3})[^@]*@\s*(\d{1,2}):(\d{2})\s*(am|pm)/i.exec(text);
  if (!m) return { label: text.replace(/^Update:\s*/, ''), iso: null };
  const month = MONTHS[m[2].toLowerCase()];
  if (!month) return { label: text.replace(/^Update:\s*/, ''), iso: null };
  const day = Number(m[1]);
  let hour = Number(m[3]) % 12;
  if (m[5].toLowerCase() === 'pm') hour += 12;
  const now = new Date();
  let year = now.getUTCFullYear();
  const candidate = Date.UTC(year, month - 1, day, hour, Number(m[4]));
  if (candidate > now.getTime() + 86400000) year -= 1;
  const iso = new Date(Date.UTC(year, month - 1, day, hour, Number(m[4]))).toISOString();
  const label = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${m[4]}`;
  return { label, iso };
}

function parsePage(html) {
  const entries = [];
  const re = /<div class="detailBox workshopAnnouncement noFooter changeLogCtn">([\s\S]*?)<div class="commentsLink changeLog">/g;
  let m;
  while ((m = re.exec(html))) {
    const block = m[1];
    const headline = strip(/<div class="changelog headline">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? '');
    const author = strip(/<div class="changelog author">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? '').replace(/^by\s*/i, '');
    const body = strip(/<p[^>]*>([\s\S]*?)<\/p>/.exec(block)?.[1] ?? '');
    if (!headline || !body) continue;
    const { label, iso } = parseDate(headline);
    entries.push({ date: label, iso, author, text: body });
  }
  return entries;
}

const COOKIE_JAR = path.join(os.tmpdir(), 'ze-steam-cookies.txt');
let cookieHeader = '';
let cookieReady = false;

/** 先访问社区首页拿 session cookie；Steam 对无 cookie 的工坊页经常直接 429。
 *  固定复用同一个 cookie 文件，避免每次进程都新建会话反而更容易被限流。 */
async function ensureCookies() {
  if (cookieReady) return;
  cookieReady = true;
  try {
    if (fs.existsSync(COOKIE_JAR) && fs.readFileSync(COOKIE_JAR, 'utf8').includes('sessionid')) return;
  } catch {
    /* 读不到就重新拿 */
  }
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || '';
  try {
    if (proxy) {
      execFileSync('curl.exe', ['-sS', '--ssl-no-revoke', '--compressed', '--max-time', '30', '--proxy', proxy, '-A', UA, '-c', COOKIE_JAR, '-b', COOKIE_JAR, '-o', 'NUL', 'https://steamcommunity.com/'], { encoding: 'utf8' });
    } else {
      const res = await fetch('https://steamcommunity.com/', { headers: { 'user-agent': UA } });
      const setCookies = res.headers.getSetCookie?.() ?? [];
      cookieHeader = setCookies.map((line) => line.split(';')[0]).join('; ');
    }
  } catch {
    /* 拿不到 cookie 也继续，页面本身可能仍可访问 */
  }
}

async function fetchPage(id, page) {
  const url = `https://steamcommunity.com/sharedfiles/filedetails/changelog/${id}${page > 1 ? `?p=${page}` : ''}`;
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || '';
  await ensureCookies();
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      if (proxy) {
        /* 本地调试走代理：Windows 上 curl 需要 --ssl-no-revoke 绕过代理证书吊销检查；
           --fail 让 429/5xx 直接失败，避免把限流页当成「没有改动」写进数据 */
        return execFileSync('curl.exe', ['-sS', '--fail', '--compressed', '--ssl-no-revoke', '--max-time', '60', '--proxy', proxy, '-A', UA, '-c', COOKIE_JAR, '-b', COOKIE_JAR, '-H', 'accept-language: zh-CN,zh;q=0.9,en;q=0.8', '-H', 'referer: https://steamcommunity.com/', url], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
      }
      const res = await fetch(url, {
        headers: {
          'user-agent': UA,
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          referer: 'https://steamcommunity.com/',
          ...(cookieHeader ? { cookie: cookieHeader } : {}),
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      /* 429 是短时限流：等一分钟再试，不写空数据，也不立刻放弃整批 */
      if (message.includes('429')) {
        console.warn(`Steam 429，等待 60 秒后重试（${attempt}/3）`);
        await sleep(60000);
        continue;
      }
      await sleep(5000 * attempt);
    }
  }
  throw lastError;
}

function mapList() {
  const byId = new Map();
  const add = (id, slug, updated) => {
    const key = String(id ?? '').trim();
    if (!/^\d+$/.test(key)) return;
    const name = String(slug ?? key).trim() || key;
    const row = byId.get(key) ?? { id: key, slug: name, aliases: [], updated: 0 };
    if (!row.aliases.includes(name)) row.aliases.push(name);
    if (row.slug === row.id || !row.slug) row.slug = name;
    row.updated = Math.max(row.updated, Number(updated) || 0);
    byId.set(key, row);
  };

  /* 工坊元数据覆盖全站地图；research 作为补充，二者按 workshopId 去重 */
  if (fs.existsSync(WORKSHOP)) {
    for (const file of fs.readdirSync(WORKSHOP)) {
      if (!file.endsWith('.json')) continue;
      let json;
      try { json = JSON.parse(fs.readFileSync(path.join(WORKSHOP, file), 'utf8')); } catch { continue; }
      add(json?.id ?? file.replace(/\.json$/, ''), json?.title, Date.parse(json?.timeUpdated ?? '') || 0);
    }
  }
  for (const file of fs.readdirSync(RESEARCH)) {
    if (!file.endsWith('.json')) continue;
    let json;
    try { json = JSON.parse(fs.readFileSync(path.join(RESEARCH, file), 'utf8')); } catch { continue; }
    add(json?.workshopId, json?.slug ?? file.replace(/\.json$/, ''), 0);
  }

  let rows = [...byId.values()];
  if (SLUG) {
    const wanted = SLUG.toLowerCase();
    rows = rows.filter((row) =>
      row.id === SLUG ||
      row.aliases.some((name) => name.toLowerCase() === wanted)
    );
  }
  if (SORT === 'updated') {
    rows.sort((a, b) => b.updated - a.updated || a.slug.localeCompare(b.slug));
  } else {
    rows.sort((a, b) => a.slug.localeCompare(b.slug));
  }
  return rows;
}

const fresh = (file) => {
  if (FORCE || !fs.existsSync(file)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const at = Date.parse(data?.fetchedAt ?? '');
    return Number.isFinite(at) && (Date.now() - at) < MAX_AGE_DAYS * 86400000;
  } catch { return false; }
};

fs.mkdirSync(OUT_DIR, { recursive: true });
const maps = mapList();
let done = 0;
let skipped = 0;
let failed = 0;

for (const map of maps) {
  if (LIMIT && done >= LIMIT) break;
  const outFile = path.join(OUT_DIR, `${map.id}.json`);
  if (fresh(outFile)) { skipped += 1; continue; }
  const previous = (() => {
    try { return fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : null; } catch { return null; }
  })();
  if (ONLY_EMPTY) {
    if (!(previous && Array.isArray(previous.entries) && previous.entries.length === 0)) { skipped += 1; continue; }
    const checkedAt = Date.parse(previous?.checkedAt ?? '');
    if (Number.isFinite(checkedAt) && Date.now() - checkedAt < EMPTY_RETRY_DAYS * 86400000) { skipped += 1; continue; }
  } else if (ONLY_EXISTING && !(previous?.entries?.length > 0)) { skipped += 1; continue; }

  try {
    const collected = [];
    const maxPages = ALL_PAGES ? 50 : PAGES;
    for (let page = 1; page <= maxPages; page += 1) {
      const html = await fetchPage(map.id, page);
      const entries = parsePage(html);
      if (!entries.length) break;
      collected.push(...entries);
      await sleep(DELAY);
    }
    const seen = new Set();
    let entries = collected.filter((entry) => {
      const key = `${entry.date}|${entry.text.slice(0, 40)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => String(b.iso).localeCompare(String(a.iso)));

    /* 抓取到 0 条时不要用空结果覆盖已有历史（Steam 偶尔返回空页/限流） */
    const previousEntries = Array.isArray(previous?.entries) ? previous.entries : [];
    if (!entries.length && previousEntries.length) {
      entries = previousEntries;
    } else if (entries.length) {
      /* 分页有限时，把这次没翻到的旧记录接在后面，避免历史被截断 */
      const keys = new Set(entries.map((entry) => `${entry.date}|${entry.text.slice(0, 40)}`));
      for (const old of previousEntries) {
        const key = `${old.date}|${old.text.slice(0, 40)}`;
        if (!keys.has(key)) { keys.add(key); entries.push(old); }
      }
      entries.sort((a, b) => String(b.iso).localeCompare(String(a.iso)));
    }

    const next = {
      workshopId: map.id,
      fetchedAt: new Date().toISOString(),
      ...(entries.length ? {} : { checkedAt: new Date().toISOString() }),
      entries,
    };
    const changed = JSON.stringify(previous?.entries ?? []) !== JSON.stringify(entries);
    const needMark = !entries.length && !previous?.checkedAt;
    if (changed || !previous || needMark) fs.writeFileSync(outFile, JSON.stringify(next, null, 2) + '\n');
    done += 1;
    console.log(`${changed ? '更新' : '无变化'} ${map.slug} (${map.id}) ${entries.length} 条`);
    await sleep(DELAY);
  } catch (error) {
    failed += 1;
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`失败 ${map.slug} (${map.id})：${message}`);
    if (message.includes('429')) {
      console.warn('Steam 返回 429，停止本次任务，避免整个 IP 被封更久。');
      break;
    }
  }
}

console.log(`完成：更新 ${done}，跳过 ${skipped}，失败 ${failed}`);
