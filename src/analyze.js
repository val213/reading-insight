/**
 * val-reading — 分析引擎
 *
 * 读取原始数据 (shelf, notebooks, stats)，产出结构化洞察对象。
 * 纯算法，零依赖，确定性输出。
 *
 * 设计原则：客观呈现事实，不下价值判断。
 */

function fmtDate(ts) {
  if (!ts) return '未知';
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

function min(s) { return Math.round((s || 0) / 60); }

function analyze(raw) {
  const { shelf, notebooks, stats } = raw;
  const books = shelf.books || [];

  const now = Date.now();
  const overall = stats.overall || {};
  const annually = stats.annually || {};

  // ---- 基础数据 ----
  const totalBooks = books.length;
  const totalMinutes = min(overall.totalReadTime);
  const totalDays = overall.readDays || 0;
  const finishedBooks = books.filter(b => b.finishReading === 1);
  const totalNotes = notebooks.reduce((s, b) => s + (b.reviewCount || 0) + (b.noteCount || 0) + (b.bookmarkCount || 0), 0);
  const booksWithNotes = notebooks.filter(b => (b.reviewCount || 0) + (b.noteCount || 0) + (b.bookmarkCount || 0) > 0).length;
  const registTime = overall.registTime || overall.baseTime;

  // ---- 阅读时段分析 ----
  const preferTime = overall.preferTime || [];
  const hourlyMinutes = preferTime.map(s => Math.round((s || 0) / 60));
  const totalHourlyMin = hourlyMinutes.reduce((a, b) => a + b, 0);

  // 按时间段聚合
  const periods = [
    { name: '凌晨 (0-6点)', start: 0, end: 6 },
    { name: '上午 (6-12点)', start: 6, end: 12 },
    { name: '下午 (12-18点)', start: 12, end: 18 },
    { name: '晚上 (18-24点)', start: 18, end: 24 },
  ].map(p => {
    const m = hourlyMinutes.slice(p.start, p.end).reduce((a, b) => a + b, 0);
    return { period: p.name, minutes: m, pct: totalHourlyMin > 0 ? Math.round(m / totalHourlyMin * 100) : 0 };
  });

  const peakHourMax = Math.max(...hourlyMinutes);
  const peakHourIdx = peakHourMax > 0 ? hourlyMinutes.indexOf(peakHourMax) : -1;
  const peakHourStr = peakHourIdx >= 0 ? `${String(peakHourIdx).padStart(2, '0')}:00` : '--:--';

  // ---- 阅读日历 ----
  // 收集最近可用的月度 readTimes
  const monthKeys = Object.keys(stats).filter(k => k.startsWith('monthly_')).sort();
  const dailyEntries = [];

  // 当前月
  const monthly = stats.monthly || {};
  if (monthly.readTimes) {
    for (const [ts, sec] of Object.entries(monthly.readTimes)) {
      dailyEntries.push({ date: new Date(parseInt(ts) * 1000), minutes: Math.round(sec / 60) });
    }
  }

  // 历史月份
  for (const k of monthKeys) {
    const d = stats[k];
    if (d && d.readTimes) {
      for (const [ts, sec] of Object.entries(d.readTimes)) {
        dailyEntries.push({ date: new Date(parseInt(ts) * 1000), minutes: Math.round(sec / 60) });
      }
    }
  }
  dailyEntries.sort((a, b) => a.date - b.date);

  // ---- 连续阅读计算 ----
  function calcStreaks(entries, maxDays = 365) {
    const sorted = entries.filter(e => e.minutes > 0).map(e => e.date).sort((a, b) => a - b);
    if (sorted.length === 0) return { current: 0, longest: 0 };

    // Deduplicate dates
    const unique = [];
    for (const d of sorted) {
      const ds = d.toISOString().slice(0, 10);
      if (!unique.length || unique[unique.length - 1] !== ds) unique.push(ds);
    }

    // Current streak: count consecutive days backwards from today
    let current = 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = 0; i < maxDays; i++) {
      const d = new Date(today.getTime() - i * 86400000);
      const ds = d.toISOString().slice(0, 10);
      if (unique.includes(ds)) current++;
      else if (i > 0) break; // only skip today (yesterday might not have data yet)
      else { current = 0; break; } // no reading today
    }

    // Longest streak
    let longest = 0;
    let run = 1;
    for (let i = 1; i < unique.length; i++) {
      const prev = new Date(unique[i - 1]);
      const curr = new Date(unique[i]);
      const diff = (curr.getTime() - prev.getTime()) / 86400000;
      if (diff === 1) { run++; }
      else { longest = Math.max(longest, run); run = 1; }
    }
    longest = Math.max(longest, run);

    return { current, longest };
  }
  const streaks = calcStreaks(dailyEntries);

  // ---- 读完的书 ----
  const finishedList = finishedBooks.map(b => ({
    title: b.title?.replace(/[（(].*[）)]/g, '').trim() || '未知',
    author: (b.author || '').replace(/[\[\]]/g, ''),
    bookId: b.bookId,
  }));

  // 从 notebooks 补充笔记数
  const finishedWithNotes = finishedList.map(f => {
    const nb = notebooks.find(n => n.bookId === f.bookId);
    return {
      ...f,
      notes: nb ? (nb.noteCount || 0) + (nb.reviewCount || 0) + (nb.bookmarkCount || 0) : 0,
    };
  });

  // 从 readLongest 补充阅读时长
  const allTimeLongest = (overall.readLongest || []).map(b => ({
    title: b.book?.title || '未知',
    bookId: b.book?.bookId,
    minutes: min(b.readTime),
  }));
  const finishedWithTime = finishedWithNotes.map(f => {
    const rl = allTimeLongest.find(l => l.bookId === f.bookId);
    return { ...f, minutes: rl?.minutes || 0 };
  }).sort((a, b) => b.minutes - a.minutes);

  // ---- 月度趋势 ----
  const monthData = monthKeys.map(k => {
    const d = stats[k];
    const year = parseInt(k.slice(8, 12));
    const month = parseInt(k.slice(12, 14));
    const nowDate = new Date();
    const isCurrent = year === nowDate.getFullYear() && month === nowDate.getMonth() + 1;
    const isComplete = !isCurrent || nowDate.getDate() > 25; // near end of month
    return {
      label: `${year}.${String(month).padStart(2, '0')}`,
      minutes: min(d.totalReadTime),
      days: d.readDays || 0,
      isComplete,
    };
  });

  // ---- 品类构成 ----
  const yearCats = (annually.preferCategory || [])
    .filter(c => (c.readingTime || 0) > 0)
    .map(c => ({
      name: c.categoryTitle || c.categoryId || '未知',
      minutes: min(c.readingTime),
    }));

  // 从 overall 排行榜取前 N（中性）
  const yearLongest = (annually.readLongest || []).map(b => ({
    title: b.book?.title || '未知',
    author: b.book?.author || '',
    minutes: min(b.readTime),
    percentOfYear: annually.totalReadTime ? Math.round((b.readTime || 0) / annually.totalReadTime * 100) : 0,
  }));
  const top2Percent = yearLongest.slice(0, 2).reduce((s, b) => s + b.percentOfYear, 0);
  const yearTotalMin = min(annually.totalReadTime);

  // ---- 笔记统计（中性） ----
  const notedBooks = notebooks
    .map(b => ({
      title: b.book?.title || b.bookId || '未知',
      totalNotes: (b.reviewCount || 0) + (b.noteCount || 0) + (b.bookmarkCount || 0),
    }))
    .sort((a, b) => b.totalNotes - a.totalNotes);

  // ---- 构建日历 weeks ----
  // 取最近 112 天（16 周）的数据
  const calStart = new Date(now - 112 * 86400000);
  calStart.setHours(0, 0, 0, 0);
  const calEnd = new Date(now);
  calEnd.setHours(0, 0, 0, 0);

  // Build day lookup
  const dayMap = {};
  for (const e of dailyEntries) {
    const ds = e.date.toISOString().slice(0, 10);
    dayMap[ds] = e.minutes;
  }

  // Build weeks (Sun-Sat)
  const calendarWeeks = [];
  let cursor = new Date(calStart);
  // Find the Sunday of the week containing calStart
  cursor.setDate(cursor.getDate() - cursor.getDay());
  while (cursor <= calEnd) {
    const week = [];
    for (let i = 0; i < 7; i++) {
      const ds = cursor.toISOString().slice(0, 10);
      week.push({
        date: ds,
        minutes: dayMap[ds] || 0,
        isToday: ds === new Date().toISOString().slice(0, 10),
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    calendarWeeks.push(week);
  }

  // Cal stats
  const calDays = calendarWeeks.flat();
  const calMaxMin = Math.max(...calDays.map(d => d.minutes), 1);

  // ---- 当月数据（仅陈述） ----
  const currentMonth = monthly;
  const currentMin = min(currentMonth.totalReadTime);
  const currentDays = currentMonth.readDays || 0;

  return {
    generatedAt: new Date().toISOString().slice(0, 10),
    overview: {
      registrationDate: registTime ? fmtDate(registTime) : '未知',
      totalBooks,
      totalMinutes,
      totalDays,
      totalNotes,
      currentMonthMinutes: currentMin,
      currentMonthDays: currentDays,
      finishedBooks: finishedBooks.length,
      currentStreak: streaks.current,
      longestStreak: streaks.longest,
    },
    concentration: {
      yearTotalMinutes: yearTotalMin,
      topBooks: yearLongest.slice(0, 6),
      top2Percent,
    },
    readingRhythm: {
      totalMinutes: totalHourlyMin,
      hourlyMinutes,
      peakHour: peakHourStr,
      periods,
    },
    calendar: {
      weeks: calendarWeeks,
      maxMinute: calMaxMin,
    },
    finishedBooks: finishedWithTime.slice(0, 20),
    readingTrend: {
      months: monthData.slice(-12),
    },
    categoryMix: {
      categories: yearCats,
    },
    notes: {
      totalNotes,
      booksWithNotes,
      notedBooks: notedBooks.slice(0, 5),
      mostNotedBook: notedBooks[0]?.title || '无',
      mostNotedCount: notedBooks[0]?.totalNotes || 0,
    },
  };
}

module.exports = { analyze };
