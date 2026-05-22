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

function computeProfileMatches(evidence, methodologies) {
  if (!methodologies || methodologies.length === 0) return [];

  const matches = [];

  for (const m of methodologies) {
    const chars = m.characteristics;
    if (!chars || Object.keys(chars).length === 0) continue;

    let totalScore = 0;
    let dimCount = 0;
    const matchedTraits = [];

    for (const k of DIM_KEYS) {
      const char = chars[k];
      if (!char || !char.tendency) continue;
      const evForDim = {};
      evForDim[k] = evidence[k];
      const score = matchTendency(evForDim, char.tendency, k);
      totalScore += score;
      dimCount++;
      if (score >= 0.6) matchedTraits.push(k);
    }

    if (dimCount === 0) continue;

    const matchScore = Math.round((totalScore / dimCount) * 100);
    matches.push({
      methodology: { id: m.id, name: m.name, author: m.author, tags: m.tags || [], sigil: m.sigil || null, sigilColor: m.sigilColor || null, sigilDesc: m.sigilDesc || null },
      matchScore,
      matchedTraits,
      quote: (m.quotes && m.quotes.length > 0) ? m.quotes[0] : null,
      description: m.description || '',
    });
  }

  matches.sort((a, b) => b.matchScore - a.matchScore);
  return matches.slice(0, 3);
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

  if (methodologies && methodologies.length > 0) {
    profileMatches = computeProfileMatches(evidence, methodologies);
    topMatch = profileMatches && profileMatches.length > 0 ? profileMatches[0] : null;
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
  computeProfileMatches, DIM_LABELS,
};
