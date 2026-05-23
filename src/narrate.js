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

  // 笔记正文（用于叙事个性化）
  const excerpts = insights.noteExcerpts || [];
  const excerptBlock = excerpts.length > 0
    ? excerpts.slice(0, 2).map(e => {
        const lines = [
          `书名：《${e.title}》${e.author ? ' — ' + e.author : ''}`,
        ];
        if (e.notes && e.notes.length > 0) {
          lines.push('划线：' + e.notes.map(n => '「' + n.replace(/\n/g, ' ').slice(0, 80) + '」').join('；'));
        }
        if (e.reviews && e.reviews.length > 0) {
          lines.push('想法：' + e.reviews.map(r => r.replace(/\n/g, ' ').slice(0, 100)).join('；'));
        }
        return lines.join('\n');
      }).join('\n---\n')
    : '';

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
    excerptBlock ? `\n[你的笔记片段] 以下是你在书页间留下的真实痕迹：\n${excerptBlock}` : null,
  ].filter(Boolean);
}

/**
 * 构建方法论上下文，为 AI 提供匹配的阅读心法素材。
 */
function buildMethodologyContext(diagnosis) {
  if (!diagnosis || !diagnosis.recommendations || diagnosis.recommendations.length === 0) return null;

  const top = diagnosis.recommendations[0];
  const m = top.methodology;
  if (!m) return null;

  const lines = [
    `针对这位读者的阅读方式，${m.author}的「${m.name}」值得一读。`,
  ];
  if (top.quote) {
    lines.push(`相关引文：${top.quote}`);
  }
  if (top.message) {
    lines.push(`寄语：${top.message}`);
  }
  if (diagnosis.recommendations.length > 1) {
    const others = diagnosis.recommendations.slice(1)
      .map(r => `${r.methodology.name}（${r.methodology.author}）`).join('、');
    lines.push(`其他名家寄语：${others}`);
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

  const prompt = `你是一位温热的读书伴侣。与读者并肩翻看他的阅读记录。
你了解古今中外十余位名家阅读心法——陶渊明、诸葛亮、苏轼、钱钟书、培根、蒙田、爱默生……

要求：写 8 段文字，每段 60–100 字。不要 markdown 格式标记，不要编号。每段开头用小字标注主题（如"【卷首语】""【阅读节奏】"……），段落之间空行。

写作风格：
- 感受第一，数据第二。看到具体的笔记内容时，先感受，再点一下数据。
- 叙事要有呼吸感，不要堆砌数字。数据是骨架，感悟是血肉。
- 如果给了你的笔记片段，请认真读它——这是读者真实留下的痕迹，选一句来回应，让它成为段落的灵魂。
- 不要用"你应该"、"推荐你"、"你的问题是"这类语气。你不是老师，是友人。
- 可以用问句结尾，留一扇门。不要考问读者，而是轻轻叩问。

数据：
${dataBlock}

8 段主题（必须全部覆盖，每段开头用【】标注）：

1. 【卷首语】用一句有哲理感的话勾勒他的阅读气质。不要数字。像介绍一位朋友。
2. 【阅读节奏】他在什么时辰读书。那段时间，他与书独处得如何。
3. 【阅读日历】连续天数和坚持的长度。小小的坚持如何累积成河。
4. 【阅读精力】时间流向哪些书。他把精力投在哪里，哪里就长出自己的轮廓。
5. 【读完的书】每一本读完的书，都是一段完成的旅程。
6. 【阅读趋势】月度起伏，看阅读节奏的季节感。有深有浅，像呼吸。
7. 【品类版图】涉猎的边界。专精如掘井，广博如观海，各有其美。
8. 【阅读足迹】如果给了笔记片段，认真读它——这是整篇最有温度的地方。用一句话回应他划下的句子。`;

  try {
    const text = await callLLM(config.apiKey, config.model, prompt, config.baseUrl, config.provider);
    const sections = text.split('\n').filter(l => l.trim().length > 10);

    const stripMD = (s) => s
      ? s.replace(/[*#`>_~]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim()
      : null;

    // 通过【】主题标签匹配，防止模型标题输出不稳定导致错位
    const KEY_MAP = {
      hero:     ['卷首', '肖像', '气质', '书架', '读者'],
      rhythm:   ['节奏', '时辰', '生物钟', '七点', '晚间'],
      calendar: ['日历', '坚持', '连续', '脚印', '脚印'],
      ranking:  ['精力', '流向', '排行', '达·芬奇', '密码'],
      finished: ['读完', '旅程', '驿站', '斗罗'],
      trend:    ['趋势', '呼吸', '起伏', '空白'],
      category: ['品类', '版图', '疆域', '惊悚', '文学'],
      notes:    ['足迹', '笔记', '划线', '沉淀', '散列表'],
    };

    const result = {};
    sections.forEach(s => {
      const clean = stripMD(s);
      if (!clean) return;
      const labelMatch = clean.match(/【([^】]+)】/);
      const label = labelMatch ? labelMatch[1] : '';
      for (const [key, keywords] of Object.entries(KEY_MAP)) {
        if (!result[key] && keywords.some(k => label.includes(k))) {
          result[key] = clean;
        }
      }
    });

    // 兜底：用顺序补没匹配到的
    const order = ['hero','rhythm','calendar','ranking','finished','trend','category','notes'];
    let idx = 0;
    order.forEach(key => {
      if (!result[key] && idx < sections.length) {
        result[key] = stripMD(sections[idx]);
      }
      idx++;
    });

    return result;
  } catch (e) {
    console.error('  [narrate] AI 生成失败:', e.message);
    return null;
  }
}

module.exports = { generateNarrations, loadConfig };
