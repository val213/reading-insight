/**
 * reading-insight — AI 叙事生成器
 *
 * 将结构化洞察数据转化为文艺风格的个性化文字。
 * 通过 config.json 配置 LLM API。
 * 无 AI 配置时返回 null，外部应 fallback 到 hardcode。
 *
 * 定位：温和的读书伴侣，而非冷眼旁观的观察者。
 *       结合古今中外名人阅读心法，提供有启发性、哲学性的文字。
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

function loadConfig() {
  const cfgPath = path.join(__dirname, '..', 'config.json');
  if (!fs.existsSync(cfgPath)) return null;
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    if (!cfg.llm || !cfg.llm.apiKey) return null;
    return { provider: 'openai', ...cfg.llm };
  } catch { return null; }
}

// 调用 LLM API（支持 OpenAI 兼容接口和 Anthropic）
async function callLLM(apiKey, model, prompt, baseUrl, provider) {
  let body, headers, hostname, pathname;

  if (provider === 'anthropic') {
    body = JSON.stringify({
      model: model || 'claude-sonnet-4-6',
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }]
    });
    hostname = baseUrl || 'api.anthropic.com';
    pathname = '/v1/messages';
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Length': Buffer.byteLength(body)
    };
  } else {
    body = JSON.stringify({
      model: model || 'deepseek-chat',
      max_tokens: 2000,
      messages: [
        { role: 'system', content: '你是一位温和的读书伴侣。你了解古今中外名家的阅读心法，用文艺、有启发性的语言与读者对话。你从不评判或教育，只安静地叙述数据中浮现的阅读图景。' },
        { role: 'user', content: prompt }
      ]
    });
    const u = new URL(baseUrl || 'https://api.deepseek.com/v1/chat/completions');
    hostname = u.hostname;
    pathname = u.pathname === '/' ? '/v1/chat/completions' : u.pathname;
    headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + apiKey,
      'Content-Length': Buffer.byteLength(body)
    };
  }

  return new Promise((resolve, reject) => {
    const opt = { hostname, path: pathname, method: 'POST', headers, timeout: 30000 };
    const req = https.request(opt, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          if (j.error) reject(new Error(j.error.message));
          else if (provider === 'anthropic') resolve(j.content?.[0]?.text || '');
          else resolve(j.choices?.[0]?.message?.content || '');
        } catch (e) {
          reject(new Error('API 响应解析失败'));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('请求超时')); });
    req.write(body);
    req.end();
  });
}

/**
 * 构建带语义标注的数据上下文，供 LLM 分析使用。
 * 每个字段都注明口径含义，避免 LLM 误读。
 */
function buildDataContext(insights) {
  const ov = insights.overview;
  const co = insights.concentration;
  const rh = insights.readingRhythm;
  const cm = insights.categoryMix;
  const tr = insights.readingTrend;
  const no = insights.notes;
  const fi = insights.finishedBooks;

  const topPeriod = [...rh.periods].sort((a, b) => b.pct - a.pct)[0];
  const recentMonths = tr.months.filter(m => m.isComplete).slice(-4);
  const trendLine = recentMonths.length > 0
    ? recentMonths.map(m => `${m.label} ${m.minutes}min`).join(' → ')
    : '';
  const trendDirection = recentMonths.length >= 2
    ? (recentMonths[recentMonths.length - 1].minutes > recentMonths[0].minutes ? '上升' :
       recentMonths[recentMonths.length - 1].minutes < recentMonths[0].minutes ? '下降' : '持平')
    : '未知';

  const completionRate = ov.totalBooks > 0 ? Math.round(ov.finishedBooks / ov.totalBooks * 100) : 0;
  const avgDaily = ov.currentMonthDays > 0 ? Math.round(ov.currentMonthMinutes / ov.currentMonthDays) : 0;
  const avgNotesPerBook = no.booksWithNotes > 0 ? Math.round(no.totalNotes / no.booksWithNotes * 10) / 10 : 0;
  const noteRate = ov.totalBooks > 0 ? Math.round(no.booksWithNotes / ov.totalBooks * 100) : 0;

  return [
    `[account] 注册于 ${ov.registrationDate}，总藏书 ${ov.totalBooks} 本（加入书架的全部图书）。`,
    `[lifetime] 累计阅读 ${ov.totalMinutes} 分钟 / ${ov.totalDays} 天，平均每天 ${ov.totalDays > 0 ? Math.round(ov.totalMinutes / ov.totalDays) : 0} 分钟。`,
    `[currentMonth] 本月已读 ${ov.currentMonthMinutes} 分钟 / ${ov.currentMonthDays} 天，日均 ${avgDaily} 分钟。`,
    `[completion] 累计读完 ${ov.finishedBooks} 本，读完率 ${completionRate}%。`,
    `[streaks] 当前连续阅读 ${ov.currentStreak} 天，历史最长 ${ov.longestStreak} 天。`,
    `[concentration] 今年共阅读 ${co.yearTotalMinutes} 分钟，Top2 占 ${co.top2Percent}%：${co.topBooks[0]?.title || ''} ${co.topBooks[0]?.minutes || 0}min、${co.topBooks[1]?.title || ''} ${co.topBooks[1]?.minutes || 0}min。`,
    `[rhythm] 阅读高峰在 ${rh.peakHour}，${topPeriod?.name || ''} 占 ${topPeriod?.pct || 0}%。`,
    `[categories] 今年涉猎 ${cm.categories.length} 个品类：${cm.categories.slice(0, 4).map(c => `${c.name} ${c.minutes}min`).join('、')}。`,
    `[notes] 笔记总计 ${no.totalNotes} 条（含划线、想法、书签），分布在 ${no.booksWithNotes} 本书（占书架 ${noteRate}%），平均每本有笔记的书 ${avgNotesPerBook} 条。`,
    trendLine ? `[trend] 最近四个月趋势：${trendLine}，整体 ${trendDirection}。` : null,
    fi.length > 0 ? `[examples] 读完的书举例：${fi.slice(0, 5).map(b => `《${b.title}》${b.minutes > 0 ? `(${b.minutes}min)` : ''}${b.notes > 0 ? `[${b.notes}条笔记]` : ''}`).join('、')}` : null,
  ].filter(Boolean);
}

/**
 * 构建方法论上下文，为 AI 提供匹配的阅读心法素材。
 */
function buildMethodologyContext(diagnosis) {
  if (!diagnosis || !diagnosis.hasProfileMatches || !diagnosis.topMatch) return null;

  const lines = [
    `这位读者的阅读风格数据最接近「${diagnosis.topMatch.methodology.name}」（${diagnosis.topMatch.methodology.author}），匹配度 ${diagnosis.topMatch.matchScore}%。`,
  ];
  if (diagnosis.topMatch.description) {
    lines.push(`该方法论的核心理念：${diagnosis.topMatch.description}`);
  }
  if (diagnosis.topMatch.quote) {
    lines.push(`相关引文：${diagnosis.topMatch.quote}`);
  }
  if (diagnosis.profileMatches && diagnosis.profileMatches.length > 1) {
    const others = diagnosis.profileMatches.slice(1)
      .map(m => `${m.methodology.name}（${m.methodology.author}，${m.matchScore}% 匹配）`).join('、');
    lines.push(`其次接近的阅读风格：${others}`);
  }

  return lines.join('\n');
}

/**
 * 生成所有段落的个性化叙事文字。
 */
async function generateNarrations(insights, diagnosis) {
  const config = loadConfig();
  if (!config) return null;

  const dataBlock = buildDataContext(insights).join('\n');
  const methodCtx = buildMethodologyContext(diagnosis);

  const prompt = `你是一位温和的读书伴侣。你不是冷眼旁观的"观察者"，而是与读者并肩翻看阅读记录的友人。
你了解古今中外三十余位名人大家的阅读心法——你知道陶渊明的会意、诸葛亮的观其大略、苏轼的八面受敌、钱钟书的笔记内化，也熟悉培根、蒙田、爱默生的读书智慧。

请你根据下面的阅读数据，写 8 段文字。不要编号、不要前缀、不要 markdown，纯文本输出，每段之间用空行分隔。
每段 60–100 字，文艺而有质感，像散落在书页间的批注。

风格要求：
- 不评判、不说教、不比较、不指责。你手里没有尺子。
- 叙事要有厚度——数据是表，心法是里。当数据特征与某位名家的阅读主张吻合时，自然地、不着痕迹地提及，像想起一位老朋友的话。
- 语言要有文学感：可以是一句诗意的概括，也可以是一个温柔的洞见。避免"你应该"、"推荐你"、"你的问题是"这类表达。
- 偶尔可以用一个问句收尾——不是为了考问读者，而是留一扇半开的门。

数据说明（每个字段标注了含义和口径，请仔细区分"累计"和"当月"）：
${dataBlock}

${methodCtx ? '\n以下是与这位读者的阅读风格最接近的名家方法论，请在合适的段落中自然引用，点到为止：\n' + methodCtx : ''}

8 段分别对应以下主题（你可以自由发挥，不必严格按顺序，但确保每个主题都被覆盖）：

1. 卷首语 — 一幅整体阅读肖像。用一句有哲理感的话勾勒读者的阅读气质。不提具体数字。
2. 阅读节奏 — 从阅读高峰时段和时段分布，看读者的阅读生物钟。像是描述一个人与书独处的时光。
3. 阅读日历 — 从连续阅读天数和坚持的长度，看习惯的力量。小小的坚持如何累积成河。
4. 阅读精力 — 从时长排行和集中度，看精力的流向。人把时间投在哪里，哪里就长出自己的轮廓。
5. 读完的书 — 从已完成的书目，看一段段阅读旅程。不求读完是种态度，坚持读完也是。
6. 阅读趋势 — 从月度数据的起伏，看阅读节奏的季节感。读书也像呼吸，有深有浅。
7. 品类版图 — 从品类构成，看阅读兴趣的疆域。专精如掘井，广博如观海，各有其美。
8. 阅读足迹 — 从笔记和划线数据，看阅读的沉淀。划过的是句子，留下的是思想的折痕。`;

  try {
    const text = await callLLM(config.apiKey, config.model, prompt, config.baseUrl, config.provider);
    const sections = text.split('\n').filter(l => l.trim().length > 10);

    const stripMD = (s) => s
      ? s.replace(/[*#`>_~]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim()
      : null;

    return {
      hero: stripMD(sections[0]),
      rhythm: stripMD(sections[1]),
      calendar: stripMD(sections[2]),
      ranking: stripMD(sections[3]),
      finished: stripMD(sections[4]),
      trend: stripMD(sections[5]),
      category: stripMD(sections[6]),
      notes: stripMD(sections[7]),
    };
  } catch (e) {
    console.error('  [narrate] AI 生成失败:', e.message);
    return null;
  }
}

module.exports = { generateNarrations, loadConfig };
