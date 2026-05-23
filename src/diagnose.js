/**
 * reading-insight — 阅读诊断与名家荐读
 *
 * 基于 insights 数据提取六维证据，按信号匹配名家给出个性化阅读寄语。
 * 不是“你和谁最像”，而是“谁对你的阅读方式有话要说”。
 */

const fs = require('fs');
const path = require('path');

const DIM_LABELS = {
  breadth: '阅读广度',
  completion: '完成力',
  consistency: '持续性',
  depth: '深度',
  investment: '投入',
  rhythm: '节奏',
};
const DIM_KEYS = Object.keys(DIM_LABELS);

// ===== 证据提取 =====

function computeEvidence(insights) {
  const ov = insights.overview;
  const co = insights.concentration;
  const rh = insights.readingRhythm;
  const cm = insights.categoryMix;
  const tr = insights.readingTrend;
  const no = insights.notes;

  const categoryConcentration = cm.categories.length > 0
    ? Math.round((cm.categories[0]?.minutes || 0) / Math.max(co.yearTotalMinutes, 1) * 100)
    : 0;

  const sortedPeriods = [...rh.periods].sort((a, b) => b.pct - a.pct);
  const periodConcentration = sortedPeriods[0]?.pct || 0;

  const activeMonths = tr.months.filter(m => m.minutes > 0).length;

  return {
    breadth: {
      categoryCount: cm.categories.length,
      totalBooks: ov.totalBooks,
      categoryConcentration,
    },
    completion: {
      finishedCount: ov.finishedBooks,
      totalBooks: ov.totalBooks,
      completionRate: ov.totalBooks > 0 ? Math.round(ov.finishedBooks / ov.totalBooks * 100) : 0,
    },
    consistency: {
      currentStreak: ov.currentStreak,
      longestStreak: ov.longestStreak,
      totalDays: ov.totalDays,
      activeMonths,
      totalMonths: tr.months.length,
    },
    depth: {
      totalNotes: no.totalNotes,
      booksWithNotes: no.booksWithNotes,
      avgNotesPerBook: no.booksWithNotes > 0 ? Math.round(no.totalNotes / no.booksWithNotes * 10) / 10 : 0,
      noteRate: ov.totalBooks > 0 ? Math.round(no.booksWithNotes / ov.totalBooks * 100) : 0,
    },
    investment: {
      totalMinutes: ov.totalMinutes,
      totalDays: ov.totalDays,
      avgDailyMinutes: ov.totalDays > 0 ? Math.round(ov.totalMinutes / ov.totalDays) : 0,
      currentMonthMinutes: ov.currentMonthMinutes,
      yearTotalMinutes: co.yearTotalMinutes,
    },
    rhythm: {
      peakHour: rh.peakHour,
      peakPeriod: sortedPeriods[0]?.period || '',
      periodConcentration,
      hourlyDistribution: rh.hourlyMinutes,
    },
  };
}

// ===== 信号检测与名家荐读 =====

function findMethodology(methodologies, id) {
  return methodologies.find(m => m.id === id) || null;
}

function detectSignals(evidence, userCategories) {
  const signals = [];
  const ev = evidence;

  // 正面信号

  if (ev.depth.noteRate >= 40) {
    signals.push({
      label: '笔记',
      dimension: 'depth',
      tone: 'affirm',
      methodologyId: 'qian-zhongshu',
      data: { noteRate: ev.depth.noteRate, totalNotes: ev.depth.totalNotes, avgNotesPerBook: ev.depth.avgNotesPerBook },
      priority: 10,
    });
  }

  if (ev.breadth.categoryCount > 5 && ev.breadth.categoryConcentration < 40) {
    signals.push({
      label: '广博',
      dimension: 'breadth',
      tone: 'affirm',
      methodologyId: 'lu-xun',
      data: { categoryCount: ev.breadth.categoryCount, categoryConcentration: ev.breadth.categoryConcentration },
      priority: 9,
    });
  }

  if (ev.completion.completionRate > 60) {
    signals.push({
      label: '终卷',
      dimension: 'completion',
      tone: 'affirm',
      methodologyId: 'han-yu',
      data: { completionRate: ev.completion.completionRate, finishedCount: ev.completion.finishedCount, totalBooks: ev.completion.totalBooks },
      priority: 8,
    });
  }

  if (ev.consistency.currentStreak > 20) {
    signals.push({
      label: '坚持',
      dimension: 'consistency',
      tone: 'affirm',
      methodologyId: 'zhu-xi',
      data: { currentStreak: ev.consistency.currentStreak, longestStreak: ev.consistency.longestStreak },
      priority: 7,
    });
  }

  if (ev.investment.avgDailyMinutes > 30) {
    signals.push({
      label: '沉浸',
      dimension: 'investment',
      tone: 'affirm',
      methodologyId: 'su-shi',
      data: { avgDailyMinutes: ev.investment.avgDailyMinutes, totalMinutes: ev.investment.totalMinutes },
      priority: 6,
    });
  }

  // 可反思信号（低阈值 / 高极化）

  if (ev.breadth.categoryConcentration > 70 && ev.breadth.categoryCount <= 3) {
    signals.push({
      label: '深耕',
      dimension: 'breadth',
      tone: 'reflect',
      methodologyId: 'zhuge-liang',
      data: { categoryCount: ev.breadth.categoryCount, categoryConcentration: ev.breadth.categoryConcentration },
      priority: 5,
    });
  }

  if (ev.completion.completionRate < 30 && ev.completion.totalBooks >= 5) {
    signals.push({
      label: '漫游',
      dimension: 'completion',
      tone: 'reflect',
      methodologyId: 'bacon',
      data: { completionRate: ev.completion.completionRate, totalBooks: ev.completion.totalBooks },
      priority: 4,
    });
  }

  if (ev.depth.noteRate < 15 && ev.depth.totalNotes > 0) {
    signals.push({
      label: '留白',
      dimension: 'depth',
      tone: 'reflect',
      methodologyId: 'tao-yuanming',
      data: { noteRate: ev.depth.noteRate, totalNotes: ev.depth.totalNotes },
      priority: 3,
    });
  }

  // 去重：每位名家只出现一次
  const seen = new Set();
  const deduped = [];
  for (const s of signals.sort((a, b) => b.priority - a.priority)) {
    if (!seen.has(s.methodologyId)) {
      seen.add(s.methodologyId);
      deduped.push(s);
    }
  }
  return deduped;
}

function generateMessage(signal, methodology, ev) {
  const d = signal.data;
  const tone = signal.tone;

  switch (signal.methodologyId) {
    case 'qian-zhongshu':
      return '你 ' + d.noteRate + '% 的书留下了笔记（共 ' + d.totalNotes + ' 条），平均每本 ' + d.avgNotesPerBook + ' 条。钱钟书的笔记读书法认为做一遍笔记的时间约为读这本书的一倍——你已在这条路上了。';

    case 'lu-xun':
      return '你涉猎了 ' + d.categoryCount + ' 个品类，且分布相当均匀。鲁迅说“爱看书的青年，大可以看看本分以外的书”——你已经在这么做了，阅读的疆域没有围墙。';

    case 'han-yu':
      return '读完率 ' + d.completionRate + '%（' + d.finishedCount + '/' + d.totalBooks + ' 本）。韩愈主张“纪事者必提其要，纂言者必钩其玄”——直奔主题、去粗取精，你的阅读有始有终。';

    case 'zhu-xi':
      return '连续阅读 ' + d.currentStreak + ' 天（最长 ' + d.longestStreak + ' 天）。朱熹的“循序渐进、熟读精思”六条读书法，核心正是这份日复一日的功夫。';

    case 'su-shi':
      return '日均阅读 ' + d.avgDailyMinutes + ' 分钟，累计 ' + d.totalMinutes + ' 分钟。苏轼读书“每次作一意求之”——不求一次穷尽，但求每次深入一境。你的沉浸，恰是这种姿态。';

    case 'zhuge-liang':
      return '你专注在 ' + d.categoryCount + ' 个品类，深度极高。但诸葛亮“观其大略”提醒我们，偶尔跳出深耕的领域环顾四周，或许能发现意外的连接。';

    case 'bacon':
      return '读完率 ' + d.completionRate + '%，很多书翻了一部分就放下了。培根说“书有可浅尝者，有可吞食者，少数则需咀嚼消化”——与其均匀浅尝，不如挑一本真正咀嚼到底。';

    case 'tao-yuanming':
      return '笔记不多，但陶渊明说“好读书，不求甚解；每有会意，便欣然忘食”。不记笔记也是一种读法——不过偶尔写下一笔，日后回看会有惊喜。';

    default:
      return '';
  }
}

// ===== 主函数 =====

function diagnose(insights, methodologies) {
  const evidence = computeEvidence(insights);

  const dimensions = {};
  for (const k of DIM_KEYS) {
    dimensions[k] = {
      evidence: evidence[k],
      label: DIM_LABELS[k],
    };
  }

  const userCategories = insights.categoryMix ? insights.categoryMix.categories || [] : [];

  let signals = [];
  let recommendations = [];

  if (methodologies && methodologies.length > 0) {
    signals = detectSignals(evidence, userCategories);
    recommendations = signals.slice(0, 3).map(s => {
      const m = findMethodology(methodologies, s.methodologyId);
      return {
        label: s.label,
        tone: s.tone,
        methodology: m ? { id: m.id, name: m.name, author: m.author, sigil: m.sigil || null, sigilColor: m.sigilColor || null } : null,
        quote: (m && m.quotes && m.quotes.length > 0) ? m.quotes[0].replace(/——.*$/, '').trim() : null,
        message: m ? generateMessage(s, m, evidence) : '',
      };
    }).filter(r => r.methodology && r.message);

    // 无强信号时，按品类亲和选一条兜底寄语
    if (recommendations.length === 0 && userCategories.length > 0) {
      const topCat = userCategories[0].name;
      const fallback = methodologies.find(m => {
        const aff = m.categoryAffinity;
        return aff && aff.keywords && aff.keywords.some(k => topCat.includes(k));
      }) || methodologies.find(m => m.id === 'su-shi');
      if (fallback) {
        recommendations.push({
          label: '随性',
          tone: 'affirm',
          methodology: { id: fallback.id, name: fallback.name, author: fallback.author, sigil: fallback.sigil || null, sigilColor: fallback.sigilColor || null },
          quote: (fallback.quotes && fallback.quotes.length > 0) ? fallback.quotes[0].replace(/——.*$/, '').trim() : null,
          message: '你的阅读节奏自成一格。' + fallback.author + '的“' + fallback.name + '”或许能给你一些新的视角——阅读没有标准答案，每个人的轨迹都是独特的。',
        });
      }
    }
  }

  return {
    generatedAt: insights.generatedAt,
    dimensions,
    recommendations,
  };
}

function loadMethodologies() {
  const fp = path.join(__dirname, '..', 'methodologies.json');
  if (!fs.existsSync(fp)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(fp, 'utf-8'));
    return raw.methodologies || null;
  } catch { return null; }
}

module.exports = {
  diagnose, loadMethodologies, computeEvidence, DIM_LABELS,
};
