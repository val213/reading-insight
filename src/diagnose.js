/**
 * reading-insight — 阅读风格匹配引擎
 *
 * 基于 insights 数据，提取六维证据，匹配 14 种古今中外阅读方法论。
 * 不做评分——阅读没有标准答案，只有不同的气质。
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

// ===== 阅读风格匹配 =====
// 将用户的六维证据与每种方法论的特征倾向做相似度比对。
// 不评判高低，只找气质最相近的。
// 匹配分数 = 六维相似度(85%) + 品类亲和力(15%)

function matchTendency(ev, tendency, dimKey) {
  const evObj = ev[dimKey];
  if (!evObj) return 0.5;

  switch (dimKey) {
    case 'breadth': {
      const n = evObj.categoryCount;
      if (tendency === 'broad') {
        const catScore = Math.min(1, n / 8);
        const concScore = evObj.categoryConcentration < 40 ? 1
          : Math.max(0, 1 - (evObj.categoryConcentration - 40) / 60);
        return catScore * 0.6 + concScore * 0.4;
      }
      if (tendency === 'focused') {
        const catScore = n <= 3 ? 1 : Math.max(0, 1 - (n - 3) / 7);
        const concScore = evObj.categoryConcentration > 60 ? evObj.categoryConcentration / 100 : 0.4;
        return catScore * 0.4 + concScore * 0.6;
      }
      return 0.5;
    }
    case 'completion': {
      const rate = evObj.completionRate;
      if (tendency === 'high') return Math.min(1, rate / 60);
      if (tendency === 'flexible') return rate <= 30 ? 1 : Math.max(0, 1 - (rate - 30) / 70);
      return 0.5;
    }
    case 'consistency': {
      const streak = evObj.currentStreak;
      if (tendency === 'very_high') return Math.min(1, streak / 100);
      if (tendency === 'high') return Math.min(1, streak / 30);
      if (tendency === 'medium') return streak >= 3 && streak <= 20 ? 0.8 : 0.3;
      return 0.5;
    }
    case 'depth': {
      const avg = evObj.avgNotesPerBook;
      if (tendency === 'high') return Math.min(1, avg / 10) * 0.5 + Math.min(1, evObj.noteRate / 60) * 0.5;
      if (tendency === 'low') return avg <= 2 ? 1 : Math.max(0, 1 - (avg - 2) / 8);
      if (tendency === 'medium') return avg >= 2 && avg <= 6 ? 0.8 : 0.3;
      return 0.5;
    }
    case 'investment': {
      const daily = evObj.avgDailyMinutes;
      if (tendency === 'high') return Math.min(1, daily / 45);
      if (tendency === 'consistent') return daily >= 10 && daily <= 30 ? 1 : Math.max(0, 1 - Math.abs(daily - 20) / 40);
      if (tendency === 'flexible') return daily <= 15 ? 1 : Math.max(0, 1 - (daily - 15) / 35);
      return 0.5;
    }
    case 'rhythm': {
      const pc = evObj.periodConcentration;
      if (tendency === 'concentrated') return pc >= 60 ? pc / 100 : pc / 120;
      if (tendency === 'distributed') return pc <= 40 ? 1 : Math.max(0, 1 - (pc - 40) / 60);
      return 0.5;
    }
    default:
      return 0.5;
  }
}

function computeCategoryAffinity(userCategories, methodology) {
  const aff = methodology.categoryAffinity;
  if (!aff || !aff.keywords || aff.keywords.length === 0 || aff.weight === 0) return 0.5;
  const kw = aff.keywords;
  let hits = 0;
  for (const cat of userCategories) {
    for (const k of kw) {
      if (cat.name && cat.name.includes(k)) { hits++; break; }
    }
  }
  const score = Math.min(1, hits / Math.max(1, kw.length));
  return 0.3 + score * 0.7;
}

function computeProfileMatches(evidence, methodologies, userCategories) {
  if (!methodologies || methodologies.length === 0) return [];

  const matches = [];

  for (const m of methodologies) {
    const chars = m.characteristics;
    if (!chars || Object.keys(chars).length === 0) continue;

    let totalScore = 0;
    let dimCount = 0;
    const matchedTraits = [];
    const dimScores = {};

    for (const k of DIM_KEYS) {
      const char = chars[k];
      if (!char || !char.tendency) continue;
      const evForDim = {};
      evForDim[k] = evidence[k];
      const score = matchTendency(evForDim, char.tendency, k);
      dimScores[k] = Math.round(score * 100);
      totalScore += score;
      dimCount++;
      if (score >= 0.6) matchedTraits.push(k);
    }

    if (dimCount === 0) continue;

    const dimAvg = totalScore / dimCount;
    const catAffinity = userCategories ? computeCategoryAffinity(userCategories, m) : 0.5;
    const matchScore = Math.round((dimAvg * 0.85 + catAffinity * 0.15) * 100);

    matches.push({
      methodology: { id: m.id, name: m.name, author: m.author, tags: m.tags || [], sigil: m.sigil || null, sigilColor: m.sigilColor || null, sigilDesc: m.sigilDesc || null },
      matchScore,
      matchedTraits,
      dimScores,
      quote: (m.quotes && m.quotes.length > 0) ? m.quotes[0] : null,
      description: m.description || '',
    });
  }

  matches.sort((a, b) => b.matchScore - a.matchScore);
  return matches;
}

// ===== 证据文字生成 =====

function generateEvidenceTexts(evidence, methodology) {
  const texts = [];
  const ev = evidence;
  const m = methodology;

  // 广度
  if (ev.breadth) {
    if (ev.breadth.categoryCount >= 5) {
      texts.push('涉猎 ' + ev.breadth.categoryCount + ' 个品类' + (ev.breadth.categoryConcentration < 40 ? '，阅读疆域相当开阔' : '') + '——' + m.author + '的阅读姿态，恰是一种对知识版图的探索。');
    } else if (ev.breadth.categoryCount <= 2) {
      texts.push('专注在 ' + ev.breadth.categoryCount + ' 个品类' + (ev.breadth.categoryConcentration > 70 ? '，高度聚焦' : '') + '——' + m.author + '也相信，深入一处比浅尝百处更有力量。');
    }
  }

  // 完成力
  if (ev.completion && ev.completion.totalBooks > 0) {
    if (ev.completion.completionRate >= 60) {
      texts.push('读完率 ' + ev.completion.completionRate + '%（' + ev.completion.finishedCount + '/' + ev.completion.totalBooks + ' 本）——不轻易半途而废，这是你和 ' + m.author + ' 共有的阅读纪律。');
    } else if (ev.completion.completionRate <= 30) {
      texts.push('读完率 ' + ev.completion.completionRate + '%——并非每本书都要走到终点，' + m.author + '也明白，有些书翻开几页就够了。');
    }
  }

  // 持续性
  if (ev.consistency) {
    if (ev.consistency.currentStreak >= 14) {
      texts.push('连续阅读 ' + ev.consistency.currentStreak + ' 天——这份持续，和 ' + m.author + ' 对阅读的坚持如出一辙。');
    }
  }

  // 深度
  if (ev.depth && ev.depth.booksWithNotes > 0) {
    if (ev.depth.noteRate >= 50) {
      texts.push(ev.depth.noteRate + '% 的书留下了笔记（共 ' + ev.depth.totalNotes + ' 条），平均每本 ' + ev.depth.avgNotesPerBook + ' 条——' + m.author + '式的阅读，笔从不离手。');
    }
  }

  // 投入
  if (ev.investment) {
    if (ev.investment.avgDailyMinutes >= 25) {
      texts.push('日均阅读 ' + ev.investment.avgDailyMinutes + ' 分钟，累计 ' + ev.investment.totalMinutes + ' 分钟——时间花在哪里，人就长成什么样子。');
    }
  }

  // 节奏
  if (ev.rhythm) {
    if (ev.rhythm.periodConcentration >= 50) {
      texts.push('阅读高峰集中在 ' + ev.rhythm.peakPeriod + '（占 ' + ev.rhythm.periodConcentration + '%），有自己偏爱的阅读时段——一种和 ' + m.author + ' 相似的节奏感。');
    }
  }

  return texts.slice(0, 3);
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

  let profileMatches, topMatch;
  const userCategories = insights.categoryMix ? insights.categoryMix.categories || [] : [];

  if (methodologies && methodologies.length > 0) {
    profileMatches = computeProfileMatches(evidence, methodologies, userCategories);
    topMatch = profileMatches && profileMatches.length > 0 ? profileMatches[0] : null;
    if (topMatch) {
      topMatch.evidenceTexts = generateEvidenceTexts(evidence, topMatch.methodology);
    }
  }

  return {
    generatedAt: insights.generatedAt,
    dimensions,
    hasProfileMatches: !!topMatch,
    profileMatches: profileMatches || [],
    topMatch: topMatch || null,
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
  diagnose, loadMethodologies, computeEvidence,
  computeProfileMatches, generateEvidenceTexts, DIM_LABELS,
};
