/**
 * val-reading — 数据采集器
 *
 * 从微信读书 Agent Gateway 采集所有原始数据，缓存到 .val-reading/cache/
 * 如缓存未过期则跳过请求，避免重复拉取。
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const GATEWAY = 'https://i.weread.qq.com/api/agent/gateway';
const SKILL_VER = '1.0.3';
const CACHE_TTL = 10 * 60 * 1000; // 10 分钟缓存
const crypto = require('crypto');
const keyHash = (k) => crypto.createHash('md5').update(k).digest('hex').slice(0, 8);

function makeCall(API_KEY) {
  return function callAPI(api_name, params = {}) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ api_name, skill_version: SKILL_VER, ...params });
      const url = new URL(GATEWAY);
      const opt = {
        hostname: url.hostname,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${API_KEY}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        }
      };
      const req = https.request(opt, res => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          try {
            const j = JSON.parse(data);
            if (j.errcode && j.errcode !== 0) {
              reject(new Error(`${api_name}: ${j.errmsg || '错误码 ' + j.errcode}`));
            } else resolve(j);
          } catch (e) {
            reject(new Error(`响应解析失败: ${data.slice(0, 200)}`));
          }
        });
      });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  };
}

function cachedFetch(name, fetcher) {
  const dir = path.join(__dirname, '..', '.val-reading', 'cache');
  const file = path.join(dir, name + '.json');
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < CACHE_TTL) {
    console.log(`  [缓存] ${name}`);
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  }
  return fetcher().then(data => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
    return data;
  });
}

async function fetchAll(apiKey, progressCb) {
  const callAPI = makeCall(apiKey);
  const tick = (msg) => { if (progressCb) progressCb(msg); else console.log('  ' + msg); };
  const kh = keyHash(apiKey);
  const c = (name, fetcher) => cachedFetch(name + '_' + kh, fetcher);

  // 1. 书架
  tick('采集书架...');
  const shelf = await c('shelf', () => callAPI('/shelf/sync'));
  tick(`书架: ${shelf.books?.length || 0} 本电子书`);

  // 2. 笔记本概览
  tick('采集笔记本概览...');
  let allNotebooks = [];
  let lastSort = undefined;
  do {
    const params = { count: 100 };
    if (lastSort !== undefined) params.lastSort = lastSort;
    const nb = await callAPI('/user/notebooks', params);
    const books = nb.books || [];
    allNotebooks = allNotebooks.concat(books);
    lastSort = nb.hasMore ? books[books.length - 1]?.sort : undefined;
  } while (lastSort);
  await c('notebooks', () => Promise.resolve(allNotebooks));
  const totalNotes = allNotebooks.reduce((s, b) => s + (b.reviewCount || 0) + (b.noteCount || 0) + (b.bookmarkCount || 0), 0);
  tick(`笔记: ${allNotebooks.length} 本书有笔记, 共 ${totalNotes} 条`);

  // 3. 采集部分笔记正文内容（用于叙事）
  const booksWithNotes = allNotebooks
    .filter(b => (b.reviewCount || 0) + (b.noteCount || 0) + (b.bookmarkCount || 0) > 0)
    .sort((a, b) => ((b.reviewCount || 0) + (b.noteCount || 0)) - ((a.reviewCount || 0) + (a.noteCount || 0)))
    .slice(0, 3);

  const noteExcerpts = [];
  for (const book of booksWithNotes) {
    const bid = book.bookId;
    const bk = book.book || {};
    const item = { bookId: bid, title: bk.title || '未知', author: bk.author || '', notes: [] };
    const bl = await c('bl_' + bid, () => callAPI('/book/bookmarklist', { bookId: bid }));
    const marks = (bl.updated || []).map(u => u.markText).filter(Boolean).slice(0, 3);
    if (marks.length > 0) item.notes = marks;

    const rl = await c('rl_' + bid, () => callAPI('/review/list/mine', { bookid: bid, count: 5 }));
    const reviews = (rl.reviews || [])
      .map(r => r.review?.content)
      .filter(Boolean)
      .slice(0, 3);
    item.reviews = reviews;

    if (item.notes.length > 0 || item.reviews.length > 0) {
      noteExcerpts.push(item);
    }
  }
  await c('noteExcerpts', () => Promise.resolve(noteExcerpts));

  // 4. 阅读统计
  tick('采集阅读统计...');
  const stats = {};
  const modes = [
    { mode: 'monthly', baseTime: 0, key: 'monthly' },
    { mode: 'annually', baseTime: 0, key: 'annually' },
    { mode: 'overall', baseTime: 0, key: 'overall' },
  ];
  for (const m of modes) {
    stats[m.key] = await c('stats_' + m.key, () => callAPI('/readdata/detail', { mode: m.mode, baseTime: m.baseTime }));
  }
  // 拉全量历史月份（从注册月到上月）
  const now = new Date();
  const registTime = (stats.overall && stats.overall.registTime) ? stats.overall.registTime * 1000 : null;
  const startDate = registTime ? new Date(registTime) : new Date(now.getFullYear(), now.getMonth() - 6, 1);
  const prevMonths = [];
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
  const endMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  while (cursor.getTime() <= endMonth.getTime()) {
    const key = `monthly_${cursor.getFullYear()}${String(cursor.getMonth() + 1).padStart(2, '0')}`;
    if (!stats[key]) prevMonths.push({ key, ts: Math.floor(cursor.getTime() / 1000) });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  for (const m of prevMonths) {
    stats[m.key] = await c(m.key, () => callAPI('/readdata/detail', { mode: 'monthly', baseTime: m.ts }));
  }
  await c('stats', () => Promise.resolve(stats));

  // 4. 推荐书籍
  tick('采集推荐...');
  const rec = await c('recommend', () => callAPI('/book/recommend', { count: 12 }));

  return { shelf, notebooks: allNotebooks, stats, recommend: rec, noteExcerpts };
}

module.exports = { fetchAll };
