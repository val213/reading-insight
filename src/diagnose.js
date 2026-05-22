/**
 * val-reading — 阅读诊断引擎
 *
 * 基于 insights 数据，产出结构化诊断结果：
 * 标准评分（方法论无关）+ 阅读风格匹配 + 交叉引用建议。
 * 纯算法，零依赖。
 */

const fs = require('fs');
const path = require('path');

// ---- 维度中文标签 ----
const DIM_LABELS = {
  breadth: '阅读广度',
  completion: '阅读完成力',
  consistency: '阅读持续性',
  depth: '阅读深度',
  investment: '阅读投入',
  rhythm: '阅读节奏',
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

// ===== 标准评分（方法论无关） =====

function computeStandardScores(evidence) {
  const scores = {};

  // 阅读广度
  let breadthScore = Math.min(10, evidence.breadth.categoryCount * 1.8);
  if (evidence.breadth.categoryConcentration >= 80) breadthScore = Math.max(1, breadthScore - 2);
  else if (evidence.breadth.categoryConcentration < 40) breadthScore = Math.min(10, breadthScore + 1);
  scores.breadth = Math.round(breadthScore * 10) / 10;

  // 阅读完成力
  const cr = evidence.completion.completionRate;
  scores.completion = cr >= 60 ? 9 : cr >= 40 ? 7 : cr >= 20 ? 5 : cr >= 10 ? 3 : 1;
  if (evidence.completion.finishedCount >= 5) scores.completion = Math.min(10, scores.completion + 1);

  // 阅读持续性
  const s = evidence.consistency.currentStreak;
  const streakScore = s >= 30 ? 9 : s >= 14 ? 7 : s >= 7 ? 5 : s >= 3 ? 3 : 1;
  const mRatio = evidence.consistency.totalMonths > 0
    ? evidence.consistency.activeMonths / evidence.consistency.totalMonths : 0;
  const monthScore = mRatio >= 0.8 ? 9 : mRatio >= 0.5 ? 6 : 3;
  let consistencyScore = (streakScore + monthScore) / 2;
  if (evidence.consistency.longestStreak >= 60) consistencyScore += 1;
  scores.consistency = Math.round(Math.min(10, Math.max(1, consistencyScore)) * 10) / 10;

  // 阅读深度
  const avg = evidence.depth.avgNotesPerBook;
  const avgScore = avg >= 8 ? 9 : avg >= 5 ? 7 : avg >= 3 ? 5 : avg >= 1 ? 3 : 1;
  const nr = evidence.depth.noteRate;
  const noteRateScore = nr >= 50 ? 9 : nr >= 30 ? 6 : nr >= 15 ? 4 : 2;
  scores.depth = Math.round((avgScore + noteRateScore) / 2 * 10) / 10;

  // 阅读投入
  const daily = evidence.investment.avgDailyMinutes;
  let invScore = daily >= 45 ? 9 : daily >= 30 ? 8 : daily >= 20 ? 6 : daily >= 10 ? 4 : daily >= 5 ? 3 : 1;
  if (evidence.investment.currentMonthMinutes >= 200) invScore = Math.min(10, invScore + 1);
  scores.investment = Math.round(invScore * 10) / 10;

  // 阅读节奏
  const pc = evidence.rhythm.periodConcentration;
  let rhythmScore;
  if (evidence.investment.totalMinutes < 60) rhythmScore = 5;
  else if (pc <= 35) rhythmScore = 8;
  else if (pc <= 50) rhythmScore = 6;
  else if (pc <= 70) rhythmScore = 4;
  else rhythmScore = 2;
  if (evidence.rhythm.peakHour && evidence.rhythm.peakHour !== '--:--') rhythmScore += 1;
  scores.rhythm = Math.round(Math.min(10, rhythmScore) * 10) / 10;

  const totalScore = Math.round(DIM_KEYS.reduce((s, k) => s + (scores[k] || 0), 0) / DIM_KEYS.length * 10) / 10;

  return {
    scores,
    totalScore,
    radarData: DIM_KEYS.map(k => ({ axis: DIM_LABELS[k], value: scores[k] })),
  };
}

// ===== 阅读风格匹配 =====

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

// ===== 交叉引用建议 =====

const CROSS_REF_MAP = {
  breadth: {
    suggestions: [
      { methodId: 'lu-xun', note: '鲁迅主张泛览群书，拓宽阅读面' },
      { methodId: 'mao-zedong', note: '毛泽东主张先博后约，广泛涉猎再深入专门' },
    ],
  },
  completion: {
    suggestions: [
      { methodId: 'zhu-xi', note: '朱熹主张读透每一本，循序渐进' },
      { methodId: 'feng-youlan', note: '冯友兰建议区分精读与泛读，把精力用在最有价值的书上' },
    ],
  },
  consistency: {
    suggestions: [
      { methodId: 'zhu-xi', note: '朱熹强调着紧用力，日有常课' },
      { methodId: 'qian-zhongshu', note: '钱钟书日积月累笔耕不辍，积累 3.4 万张卡片' },
    ],
  },
  depth: {
    suggestions: [
      { methodId: 'su-shi', note: '苏轼主张一书多读、每次一意求之，分主题深入研读' },
      { methodId: 'qian-zhongshu', note: '钱钟书主张读书必做笔记，笔记时间比读书时间还长' },
    ],
  },
  investment: {
    suggestions: [
      { methodId: 'han-yu', note: '韩愈主张焚膏油以继晷，持之以恒' },
      { methodId: 'zhu-xi', note: '朱熹建议着紧用力，保持日常阅读节奏' },
    ],
  },
  rhythm: {
    suggestions: [
      { methodId: 'meng-tian', note: '蒙田主张随时可读轻松自在，与智者对话' },
      { methodId: 'hua-luogeng', note: '华罗庚认为任何时间都可快速猜读，灵活安排' },
    ],
  },
};

function computeCrossReferences(evidence, standardScores, methodologies) {
  const results = [];
  const methodMap = {};
  if (methodologies) {
    for (const m of methodologies) methodMap[m.id] = m;
  }

  for (const k of DIM_KEYS) {
    const score = standardScores.scores[k];

    const ref = CROSS_REF_MAP[k];
    if (!ref) continue;

    const suggestion = ref.suggestions[0];
    const method = methodMap[suggestion.methodId];
    const quote = method && method.quotes && method.quotes.length > 0 ? method.quotes[0] : null;

    results.push({
      dimension: k,
      dimensionLabel: DIM_LABELS[k],
      score,
      methodologyId: suggestion.methodId,
      methodologyName: method ? method.name : '',
      quote,
      note: suggestion.note,
    });
  }

  return results;
}

// ===== 评分标准说明（用于 UI 提示） =====

const SCORING_CRITERIA = {
  breadth: '品类数量越多分越高（上限 10 分）。Top1 品类占全年阅读超过 80% 扣分，低于 40% 加分。',
  completion: '读完率越高分越高：≥60% 得 9 分，≥40% 得 7 分，≥20% 得 5 分。读完 5 本以上额外加 1 分。',
  consistency: '连续阅读天数越长分越高（≥30 天得 9 分），月活跃度（有阅读的月份占比）各占一半权重。最长连续 ≥60 天额外加 1 分。',
  depth: '平均每本笔记数（≥8 条得 9 分）和有笔记的书的占比（≥50% 得 9 分）各占一半权重。兼顾笔记密度与覆盖面。',
  investment: '日均阅读分钟数阶梯评分：≥45 分钟得 9 分，≥30 得 8 分，≥20 得 6 分。当月 ≥200 分钟额外加 1 分。',
  rhythm: '阅读时段越分散分越高：最高峰时段占比 ≤35% 得 8 分，≤50% 得 6 分。高峰时段有效的额外加 1 分。过度集中在某时段则分数偏低。',
};

// ===== 主诊断函数 =====

function diagnose(insights, methodologies) {
  const evidence = computeEvidence(insights);
  const standardScores = computeStandardScores(evidence);

  const dimensions = {};
  for (const k of DIM_KEYS) {
    dimensions[k] = {
      evidence: evidence[k],
      score: standardScores.scores[k],
      label: DIM_LABELS[k],
    };
  }

  let profileMatches, topMatch, crossReferences;

  if (methodologies && methodologies.length > 0) {
    profileMatches = computeProfileMatches(evidence, methodologies);
    topMatch = profileMatches && profileMatches.length > 0 ? profileMatches[0] : null;
    crossReferences = computeCrossReferences(evidence, standardScores, methodologies);
  }

  return {
    generatedAt: insights.generatedAt,
    dimensions,
    standardScores,
    hasStandardScores: true,
    hasProfileMatches: !!topMatch,
    profileMatches: profileMatches || [],
    topMatch: topMatch || null,
    hasCrossReferences: !!(crossReferences && crossReferences.length > 0),
    crossReferences: crossReferences || [],
  };
}

// ===== 加载方法论 =====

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
  computeStandardScores, computeProfileMatches,
  DIM_LABELS,
};
