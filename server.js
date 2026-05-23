/**
 * reading-insight — Web 服务
 *
 * 启动本地 Web 服务器，浏览器中即可生成阅读报告。
 *
 * 用法:
 *   node server.js                    # http://localhost:3000
 *   node server.js --port 8080        # 指定端口
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fetchAll } = require('./src/fetch');
const { analyze } = require('./src/analyze');
const { generateNarrations, loadConfig } = require('./src/narrate');
const { diagnose, loadMethodologies } = require('./src/diagnose');

const portIdx = process.argv.indexOf('--port');
const PORT = parseInt(
  process.argv.find(a => a.startsWith('--port='))?.split('=')[1]
  || (portIdx !== -1 && process.argv[portIdx + 1])
  || '3000'
);

const reportCache = new Map();
const pendingGenerations = new Map();

const LANDING = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>reading-insight · 阅读深度洞察</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@300;400;500;600;700;900&family=Noto+Sans+SC:wght@300;400;500;700&family=IBM+Plex+Mono:wght@300;400;500&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{
  background:#f7f3eb;
  color:#2c2416;
  font-family:"Noto Sans SC",sans-serif;
  min-height:100vh;
  display:flex;
  flex-direction:column;
  align-items:center;
  -webkit-font-smoothing:antialiased;
}
body::before{
  content:'';
  position:fixed;
  inset:0;
  background:
    radial-gradient(ellipse at 20% 10%,rgba(180,160,130,.06),transparent 60%),
    radial-gradient(ellipse at 80% 90%,rgba(160,140,110,.05),transparent 50%);
  pointer-events:none;
  z-index:0;
}
.page{
  flex:1;
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  padding:6vh 4vw;
  max-width:600px;
  width:100%;
  margin:0 auto;
  position:relative;
  z-index:1;
}

/* 装饰线 */
.page::before{
  content:'﹏﹏﹏';
  font-family:"Noto Serif SC",serif;
  font-size:1.1rem;
  color:#5c4f3a;
  opacity:.35;
  letter-spacing:.3em;
  margin-bottom:5vh;
}

.kicker{
  font-family:"IBM Plex Mono",monospace;
  font-size:11px;
  letter-spacing:.4em;
  text-transform:uppercase;
  color:#5c4f3a;
  margin-bottom:3vh;
  text-align:center;
}

h1{
  font-family:"Noto Serif SC",serif;
  font-weight:700;
  font-size:clamp(1.6rem,4.5vw,3rem);
  line-height:1.25;
  letter-spacing:.04em;
  text-align:center;
  color:#1e1810;
}

.lead{
  font-family:"Noto Serif SC",serif;
  font-weight:400;
  font-size:clamp(.85rem,1vw,1rem);
  color:#3d3222;
  opacity:.8;
  margin-top:2.5vh;
  line-height:1.7;
  text-align:center;
  max-width:28em;
}

.form-wrap{margin-top:5vh;width:100%}

.input-group{display:flex;gap:8px;width:100%}
.input-group input{
  flex:1;
  padding:14px 18px;
  border:1px solid rgba(44,36,22,.15);
  border-radius:3px;
  font-size:14px;
  font-family:"IBM Plex Mono",monospace;
  background:#fff;
  color:#2c2416;
  outline:none;
  transition:border-color .2s,box-shadow .2s;
}
.input-group input:focus{
  border-color:#b8860b;
  box-shadow:0 0 0 3px rgba(184,134,11,.07);
}

.btn{
  padding:14px 28px;
  background:#2c2416;
  color:#f7f3eb;
  border:none;
  border-radius:3px;
  font-size:14px;
  font-family:"Noto Serif SC",serif;
  font-weight:500;
  letter-spacing:.05em;
  cursor:pointer;
  transition:all .2s;
  white-space:nowrap;
  display:inline-flex;
  align-items:center;
  gap:8px;
  text-decoration:none;
}
.btn:hover{background:#4a3f2f}
.btn:disabled{opacity:.35;cursor:not-allowed}
.btn-outline{
  background:transparent;
  color:#2c2416;
  border:1px solid rgba(44,36,22,.18);
}
.btn-outline:hover{background:rgba(44,36,22,.04)}

.guide{
  margin-top:2.5vh;
  padding:2.5vh 2.5vw;
  background:rgba(44,36,22,.03);
  border-radius:3px;
  font-size:13px;
  line-height:1.8;
  color:#5c4f3a;
}
.guide strong{color:#3d3222}
.guide a{color:#9e7208;text-decoration:none}
.guide a:hover{text-decoration:underline}
.guide code{
  font-family:"IBM Plex Mono",monospace;
  background:rgba(44,36,22,.06);
  padding:2px 6px;
  border-radius:2px;
  font-size:11px;
  color:#3d3222;
}

/* Loading */
#loading{display:none;width:100%;margin-top:3vh}
.loading-dots{display:flex;gap:8px;justify-content:center;margin-bottom:2.5vh}
.loading-dots .dot{
  width:8px;height:8px;
  border-radius:50%;
  background:#b8860b;
  animation:pulse 1.2s ease-in-out infinite;
  opacity:.25;
}
.loading-dots .dot:nth-child(2){animation-delay:.2s}
.loading-dots .dot:nth-child(3){animation-delay:.4s}
@keyframes pulse{
  0%,100%{opacity:.25;transform:scale(1)}
  50%{opacity:.7;transform:scale(1.4)}
}
#loadingText{
  font-family:"Noto Serif SC",serif;
  font-size:clamp(.9rem,1.1vw,1.05rem);
  color:#3d3222;
  text-align:center;
  transition:opacity .3s;
  min-height:5vh;
}
.loading-step{
  font-family:"IBM Plex Mono",monospace;
  font-size:10px;
  letter-spacing:.2em;
  text-transform:uppercase;
  color:#5c4f3a;
  text-align:center;
  margin-top:1.5vh;
  transition:opacity .3s;
}

/* Result */
#result{display:none;width:100%;margin-top:3vh;text-align:center}
#result .success-icon{font-size:2.5rem;opacity:.5;margin-bottom:1.5vh}
#result h2{
  font-family:"Noto Serif SC",serif;
  font-weight:600;
  font-size:1.2rem;
  color:#2c2416;
}
#result .actions{display:flex;gap:10px;justify-content:center;margin-top:2.5vh;flex-wrap:wrap}

/* Error */
#error{
  display:none;
  margin-top:3vh;
  padding:2.5vh 2.5vw;
  border-left:3px solid #c0504d;
  background:rgba(192,80,77,.05);
  width:100%;
  text-align:left;
}
#error .msg{
  font-size:13px;
  line-height:1.7;
  color:#4a3f2f;
  opacity:.75;
}

/* Preview hint */
.preview-hint{
  margin-top:5vh;
  text-align:center;
  font-family:"Noto Serif SC",serif;
  font-size:clamp(.75rem,.85vw,.85rem);
  line-height:1.7;
  padding:2.5vh 2.5vw;
  border:1px dashed rgba(44,36,22,.12);
  border-radius:3px;
  color:#5c4f3a;
}
.preview-hint .ph-icon{
  display:flex;
  justify-content:center;
  gap:4px;
  margin-bottom:1.2vh;
}
.preview-hint .ph-icon span{
  width:5px;height:5px;
  border-radius:50%;
  background:rgba(44,36,22,.1);
}
.preview-hint .ph-icon span:nth-child(2){background:rgba(44,36,22,.18)}

/* Share panel */
.share-panel{
  display:none;
  margin-top:2vh;
  padding:2vh 2vw;
  border:1px dashed rgba(44,36,22,.12);
  border-radius:3px;
  width:100%;
}
.share-panel .label{
  font-family:"IBM Plex Mono",monospace;
  font-size:10px;
  letter-spacing:.2em;
  text-transform:uppercase;
  color:#5c4f3a;
  margin-bottom:1vh;
}
.share-url{display:flex;gap:6px}
.share-url input{
  flex:1;
  padding:10px 14px;
  border:1px solid rgba(44,36,22,.1);
  border-radius:3px;
  font-family:"IBM Plex Mono",monospace;
  font-size:11px;
  background:#fff;
  color:#2c2416;
  outline:none;
}
.share-url .btn{padding:10px 16px;font-size:12px}

footer{
  text-align:center;
  padding:3vh 4vw;
  font-family:"Noto Serif SC",serif;
  font-size:12px;
  color:#5c4f3a;
  letter-spacing:.15em;
  width:100%;
  position:relative;
  z-index:1;
}

@keyframes fadeUp{
  from{opacity:0;transform:translateY(10px)}
  to{opacity:1;transform:translateY(0)}
}
#loading,#result,#error{animation:fadeUp .4s ease}
</style>
</head>
<body>
<div class="page" id="page">
  <div class="kicker">reading-insight</div>
  <h1>你的阅读<br>自有其形状</h1>
  <div class="lead">数据不说话，但排列在一起就有了轮廓。</div>
  <div class="lead">好读书，也懂读书。</div>
  <div class="preview-hint">
    <div class="ph-icon"><span></span><span></span><span></span></div>
    输入微信读书 API Key，生成你的专属阅读洞见
  </div>

  <div class="form-wrap" id="formWrap">
    <div class="input-group">
      <input type="text" id="keyInput" placeholder="wrk-xxxxxxxx" autocomplete="off">
      <button class="btn" id="genBtn" onclick="generate()">生成报告</button>
    </div>
    <div class="guide">
      <strong>如何获取 API Key：</strong><br>
      ① App → 我 → 设置 → 微信读书 Skill → 复制 Key<br>
      ② 或在 PC 访问 <a href="https://weread.qq.com/r/weread-skills" target="_blank">微信读书 Skill</a> 获取<br>
      ③ 复制以 <code>wrk-</code> 开头的密钥，粘贴到上方输入框
    </div>
  </div>

  <div id="loading" style="display:none">
    <div class="loading-dots"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>
    <div id="loadingText">正在采集你的书架数据……</div>
    <div class="loading-step" id="loadingStep">STEP 1/3</div>
  </div>

  <div id="result" style="display:none">
    <div class="success-icon">&#128214;</div>
    <h2>报告已生成</h2>
    <div class="actions">
      <a class="btn" id="openBtn" target="_blank">打开报告</a>
      <button class="btn btn-outline" onclick="showShare()">复制链接</button>
    </div>
    <div class="share-panel" id="sharePanel">
      <div class="label">分享链接（同网络下可访问）</div>
      <div class="share-url">
        <input type="text" id="shareUrl" readonly onclick="this.select();navigator.clipboard.writeText(this.value)">
        <button class="btn btn-outline" onclick="navigator.clipboard.writeText(document.getElementById('shareUrl').value);this.textContent='已复制'">复制</button>
      </div>
    </div>
  </div>

  <div id="error" style="display:none"></div>
</div>
<footer>数据直接与微信读书和 LLM 服务通信 · 不经过第三方服务器</footer>

<script>
const LOADING_STEPS = [
  { text: '正在采集你的书架数据……', step: 'STEP 1/3 · 书架' },
  { text: '正在分析阅读记录……', step: 'STEP 2/3 · 统计' },
  { text: '正在生成深度洞见……', step: 'STEP 3/3 · 洞见' },
  { text: '快要完成了……', step: '' },
];

async function generate(){
  const key = document.getElementById('keyInput').value.trim();
  if(!key) return;
  const btn = document.getElementById('genBtn');
  const loading = document.getElementById('loading');
  const result = document.getElementById('result');
  const error = document.getElementById('error');
  const loadingText = document.getElementById('loadingText');
  const loadingStep = document.getElementById('loadingStep');

  btn.disabled = true;
  error.style.display = 'none';
  result.style.display = 'none';
  loading.style.display = 'block';

  let stepIdx = 0;
  const stepInterval = setInterval(() => {
    stepIdx = (stepIdx + 1) % LOADING_STEPS.length;
    loadingText.textContent = LOADING_STEPS[stepIdx].text;
    loadingStep.textContent = LOADING_STEPS[stepIdx].step;
  }, 4000);

  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ key })
    });
    clearInterval(stepInterval);
    loadingText.textContent = '分析完成';

    if(!res.ok) {
      const err = await res.text();
      throw new Error(err);
    }

    const data = await res.json();
    const reportUrl = data.url + '?t=' + Date.now();

    loading.style.display = 'none';
    result.style.display = 'block';
    document.getElementById('openBtn').href = reportUrl;

    const win = window.open(reportUrl, '_blank');
    if (!win) {
      window.location.href = reportUrl;
    }

  } catch(e) {
    clearInterval(stepInterval);
    loading.style.display = 'none';
    error.style.display = 'block';
    error.innerHTML = '<div class="msg"><strong>出错了</strong><br>' + e.message + '</div>';
  } finally {
    btn.disabled = false;
  }
}

function showShare(){
  const panel = document.getElementById('sharePanel');
  const url = document.getElementById('openBtn').href;
  if (url) {
    document.getElementById('shareUrl').value = window.location.origin + url;
  }
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

document.getElementById('keyInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') generate();
});
</script>
</body>
</html>`;

// ===== Server =====

function cacheReport(html) {
  const id = crypto.randomBytes(8).toString('hex');
  reportCache.set(id, html);
  setTimeout(() => reportCache.delete(id), 10 * 60 * 1000);
  return id;
}

async function generateReport(key) {
  const raw = await fetchAll(key, () => {});
  const insights = analyze(raw);

  const methodologies = loadMethodologies();
  const diagnosis = diagnose(insights, methodologies);

  let narrations = null;
  const llmCfg = loadConfig();
  if (llmCfg) {
    narrations = await generateNarrations(insights, diagnosis);
  }

  const tpl = fs.readFileSync(path.join(__dirname, 'templates', 'report.html'), 'utf-8');
  const escJson = (data) => JSON.stringify(data).replace(/<\//g, '<\\/');
  return tpl
    .replace('__REPORT_DATA__', escJson(insights))
    .replace('__NARRATIONS__', escJson(narrations))
    .replace('__DIAGNOSIS__', escJson(diagnosis))
    .replace('__METHODOLOGIES__', escJson(methodologies || []));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET');

  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(LANDING);
  }

  const viewMatch = req.url.match(/^\/view\/([a-f0-9]+)(?:\?.*)?$/);
  if (req.method === 'GET' && viewMatch) {
    const html = reportCache.get(viewMatch[1]);
    const noCache = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' };
    if (!html) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end('报告已过期或不存在，请重新生成');
    }
    res.writeHead(200, noCache);
    return res.end(html);
  }

  if (req.method === 'POST' && req.url === '/api/generate') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      try {
        const { key } = JSON.parse(body);
        if (!key || !key.startsWith('wrk-')) throw new Error('API Key 格式不正确，应以 wrk- 开头');

        if (pendingGenerations.has(key)) {
          const id = await pendingGenerations.get(key);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ url: '/view/' + id }));
        }

        const promise = (async () => {
          const html = await generateReport(key);
          return cacheReport(html);
        })();

        pendingGenerations.set(key, promise);
        try {
          const id = await promise;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ url: '/view/' + id }));
        } finally {
          pendingGenerations.delete(key);
        }
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(e.message);
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════╗');
  console.log('  ║     reading-insight  v2.0.0      ║');
  console.log('  ║            阅读深度洞察           ║');
  console.log('  ╚══════════════════════════════════╝');
  console.log('');
  console.log('  打开浏览器:');
  console.log('  →  http://localhost:' + PORT);
  console.log('');
  console.log('  数据分析和报告生成在你本地完成，API 调用直接与微信读书和 LLM 服务通信');
  console.log('');
});
