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
  const { shelf, notebooks, stats, noteExcerpts } = raw;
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
    const isComplete = !isCurrent || nowDate.getDate() > 25;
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

  // ---- 月度品类明细 ----
  const monthlyCategories = monthKeys.map(k => {
    const d = stats[k];
    const year = parseInt(k.slice(8, 12));
    const month = parseInt(k.slice(12, 14));
    const cats = (d.preferCategory || [])
      .filter(c => (c.readingTime || 0) > 0)
      .map(c => ({ name: c.categoryTitle || '未知', minutes: min(c.readingTime) }));
    return {
      label: `${year}.${String(month).padStart(2, '0')}`,
      totalMinutes: min(d.totalReadTime),
      totalDays: d.readDays || 0,
      categories: cats,
    };
  });

  // ---- 阅读旅程：阶段发现 + 跨阶段叙事 ----
  function detectPhases(monthlyCats) {
    if (!monthlyCats || monthlyCats.length === 0) return { phases: [], transitions: [] };

    // 过滤：只保留有实际阅读活动的月份（≥30 分钟 或 ≥3 天）
    const active = monthlyCats.filter(m => m.totalMinutes >= 30 || m.totalDays >= 3);
    if (active.length === 0) return { phases: [], transitions: [] };
    if (active.length === 1) {
      const single = buildPhase(active, [active], 0);
      return { phases: [single], transitions: buildTransitions([single]) };
    }

    // 对一组月份提取累计品类画像
    function topCatsOf(months, n) {
      const agg = {};
      for (const m of months) {
        for (const c of (m.categories || [])) {
          if (c.minutes > 0) agg[c.name] = (agg[c.name] || 0) + c.minutes;
        }
      }
      return Object.entries(agg).sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]);
    }

    // 逐月生长：用累计画像判断归属
    const groups = [];
    let cur = [active[0]];

    for (let i = 1; i < active.length; i++) {
      const m = active[i];
      const mCats = (m.categories || []).filter(c => c.minutes > 0).map(c => c.name);
      if (mCats.length === 0) {
        cur.push(m);
        continue;
      }

      const phaseTop5 = new Set(topCatsOf(cur, 5));
      const overlap = mCats.filter(c => phaseTop5.has(c)).length;

      if (overlap > 0) {
        cur.push(m);
      } else {
        groups.push(cur);
        cur = [m];
      }
    }
    groups.push(cur);

    // 合并微小阶段
    function totalMin(g) { return g.reduce((s, m) => s + m.totalMinutes, 0); }
    function totalDays(g) { return g.reduce((s, m) => s + m.totalDays, 0); }

    const merged = [groups[0]];
    for (let i = 1; i < groups.length; i++) {
      const prev = merged[merged.length - 1];
      const cur = groups[i];
      const curMin = totalMin(cur);
      const curDay = totalDays(cur);

      if (cur.length === 1 && curMin < 200 && curDay <= 7) {
        prev.push(...cur);
        continue;
      }

      const prevDom = topCatsOf(prev, 1)[0];
      const curDom = topCatsOf(cur, 1)[0];
      if (prevDom && curDom && prevDom === curDom) {
        prev.push(...cur);
        continue;
      }

      merged.push(cur);
    }

    // 再次合并：相邻阶段如果标签相同，也要合并（标签由品类数量决定）
    function labelOf(g) {
      const allCats = {};
      let totalMins = 0, totalDays = 0;
      for (const m of g) {
        totalMins += m.totalMinutes;
        totalDays += m.totalDays;
        for (const c of (m.categories || [])) {
          if (c.minutes > 0) allCats[c.name] = (allCats[c.name] || 0) + c.minutes;
        }
      }
      const catNames = Object.keys(allCats);
      if (catNames.length === 0) return '留白';
      if (totalDays <= 3 && totalMins < 100) return '惊鸿一瞥';
      if (catNames.length <= 2) return '独木成林';
      if (catNames.length >= 7) return '众山览胜';
      if (catNames.length >= 5) return '斜阳染林';
      return '浸润';
    }

    const merged2 = [merged[0]];
    for (let i = 1; i < merged.length; i++) {
      if (labelOf(merged2[merged2.length - 1]) === labelOf(merged[i])) {
        merged2[merged2.length - 1].push(...merged[i]);
      } else {
        merged2.push(merged[i]);
      }
    }

    // 阶段标签生成
    function buildPhase(months, allPhases, phaseIdx) {
      const allCats = {};
      let totalMins = 0, totalDays = 0;
      for (const m of months) {
        totalMins += m.totalMinutes;
        totalDays += m.totalDays;
        for (const c of (m.categories || [])) {
          allCats[c.name] = (allCats[c.name] || 0) + c.minutes;
        }
      }
      const sortedCats = Object.entries(allCats).sort((a, b) => b[1] - a[1]);
      const dominantCat = sortedCats[0] ? sortedCats[0][0] : '';
      const topCats = sortedCats.slice(0, 3).map(e => e[0]);
      const catNames = Object.keys(allCats);
      const avgMonthly = months.length > 0 ? totalMins / months.length : 0;

      let label = '';
      if (catNames.length === 0) label = '留白';
      else if (totalDays <= 3 && totalMins < 100) label = '惊鸿一瞥';
      else if (catNames.length <= 2) label = '独木成林';
      else if (catNames.length >= 7) label = '众山览胜';
      else if (catNames.length >= 5) label = '斜阳染林';
      else if (avgMonthly < 80) label = '风过无痕';
      else if (avgMonthly > 800) label = '沉溺';
      else if (avgMonthly > 400) label = '水涨';
      else label = '浸润';

      // 本阶段的叙事：深入内心世界的解读
      const isFirst = phaseIdx === 0;
      const isLast = phaseIdx === allPhases.length - 1;
      let narrative = '';

      if (catNames.length === 0) {
        narrative = '这一段没有明确的阅读记录，留下空白。也许是在等待下一次动心的时刻。';
      } else {
        // 基础数据
        const top5 = sortedCats.slice(0, 5);
        const catLines = top5.map(e => '「' + e[0] + '」' + e[1] + ' 分钟');
        const catList = catLines.join('、');
        const totalHours = Math.round(totalMins / 60);
        const avgDailyMins = totalDays > 0 ? Math.round(totalMins / totalDays) : 0;
        const domPct = sortedCats[0] ? Math.round(sortedCats[0][1] / Math.max(totalMins, 1) * 100) : 0;
        const domCat = sortedCats[0] ? sortedCats[0][0] : '';

        // 品类组合特征
        const catSet = new Set(catNames);
        const isLiteratureHeavy = catSet.has('文学') || catSet.has('散文') || catSet.has('诗歌');
        const isTechHeavy = catSet.has('计算机') || catSet.has('科学') || catSet.has('技术');
        const isPhilosophy = catSet.has('哲学') || catSet.has('宗教');
        const isHistory = catSet.has('历史') || catSet.has('传记');
        const isFiction = catSet.has('小说') || catSet.has('武侠') || catSet.has('科幻') || catSet.has('悬疑') || catSet.has('恐怖') || catSet.has('社会小说') || catSet.has('情感小说') || catSet.has('男生小说');
        const isSocial = catSet.has('经济') || catSet.has('管理') || catSet.has('政治') || catSet.has('社会');
        const isArt = catSet.has('艺术') || catSet.has('漫画') || catSet.has('影视');
        const isPsychology = catSet.has('心理') || catSet.has('心理学');
        const isSpiritual = catSet.has('宗教') || catSet.has('哲学');
        const isLightRead = catSet.has('漫画') || catSet.has('影视') || catSet.has('武侠');

        // 读法特征推断
        let readingPersona = '';          // 这一阶段呈现的阅读人格
        let innerDrive = '';              // 可能的内在驱动
        let timeTone = '';                // 时长感知

        if (totalHours >= 300) timeTone = '这段时间的阅读量相当可观';
        else if (totalHours >= 100) timeTone = '积累了一段可观的阅读时光';
        else if (totalHours >= 20) timeTone = '留下了值得回味的阅读痕迹';
        else if (totalHours >= 5) timeTone = '书页翻动得不算多，但每一次都算数';
        else timeTone = '这几个月里，书只是偶尔翻开的伴侣';

        // 阅读人格推断
        if (domPct >= 65) {
          readingPersona = '一个时期的专注者';
        } else if (catNames.length >= 8) {
          readingPersona = '一个永不满足的好奇者';
        } else if (avgDailyMins >= 60) {
          readingPersona = '一个沉溺于书海的人';
        } else if (isPhilosophy && catNames.length >= 3) {
          readingPersona = '一个在思想中求索的人';
        } else if (isFiction && catNames.length <= 2) {
          readingPersona = '一个借故事栖身的人';
        } else if (isPsychology && catNames.length >= 3) {
          readingPersona = '一个向内探索的人';
        } else if (isTechHeavy && catNames.length <= 2) {
          readingPersona = '一个务实而专注的人';
        } else if (isArt) {
          readingPersona = '一个在美感中寻找慰藉的人';
        } else {
          readingPersona = '一个阅读口味逐渐清晰的人';
        }

        // 可能的内在驱动（通过品类组合猜测）
        if (isPhilosophy && isPsychology) {
          innerDrive = '在追问存在的意义，也在与自己和解';
        } else if (isFiction && isPhilosophy) {
          innerDrive = '借故事之壳，行思想之实';
        } else if (isHistory && isSocial) {
          innerDrive = '试图理解这个世界的运行逻辑';
        } else if (isFiction && isLightRead) {
          innerDrive = '在另一个世界里喘息';
        } else if (isTechHeavy && isPsychology) {
          innerDrive = '用理性分析世界，也用感性回望自身';
        } else if (isLiteratureHeavy && isHistory) {
          innerDrive = '在时间里寻找人的位置';
        } else if (isSpiritual) {
          innerDrive = '在某个看不见的地方，寻找安顿';
        } else if (domPct >= 60 && domCat) {
          innerDrive = '被「' + domCat + '」这一领域深深吸引';
        } else if (isSocial) {
          innerDrive = '关心社会，也关心人在其中的处境';
        } else if (isFiction && catNames.length >= 5) {
          innerDrive = '在各种故事里游历，像在寻找某个答案';
        } else if (catNames.length >= 7) {
          innerDrive = '阅读版图在快速扩张，像在用书搭建自己的宇宙';
        } else if (isLightRead && totalHours < 20) {
          innerDrive = '偶尔借书逃避，也是一种温柔';
        } else if (catNames.length <= 2) {
          innerDrive = '在少数领域深潜，读出了专注的力量';
        }

        // 叙事组装（深度解读，每阶段不同）
        if (isFirst) {
          if (isFiction && catNames.length >= 5) {
            narrative = '从阅读出发，起点就是小说的海洋。从「' + top5[0][0] + '」开始，像一个在故事里寻找自己影子的人。';
          } else if (isPhilosophy) {
            narrative = '阅读之旅从思想的入口开始。「' + top5[0][0] + '」投下的影子，也许早就埋下了后来的路。';
          } else if (isTechHeavy) {
            narrative = '从技术出发，务实而具体。「' + top5[0][0] + '」是最早的敲门砖，此后道路渐渐宽广。';
          } else {
            narrative = timeTone + '。时间流向 ' + catList + '。' + (innerDrive ? innerDrive + '。' : '');
          }
        } else if (isLast) {
          if (domPct >= 60) {
            narrative = '走到此刻，「' + domCat + '」成为绝对的引力核心，占到 ' + domPct + '%。' + (innerDrive || '专注本身，就是答案。') + '，未完待续。';
          } else if (avgDailyMins >= 60) {
            narrative = timeTone + '，' + (innerDrive || '阅读已经是呼吸的一部分。') + ' 未完待续。';
          } else {
            narrative = '最近的时光里，' + (innerDrive || top5[0] ? '时间流向 ' + top5[0][0] + '等' + top5.length + ' 个领域' : '阅读在沉淀') + '，未完待续。';
          }
        } else {
          // 中间阶段：深度叙事
          const phaseTone = months.length === 1
            ? '这一个月里'
            : months.length <= 3
            ? '这段时间'
            : '这段时期';

          if (domPct >= 60) {
            narrative = phaseTone + '，阅读高度集中在「' + domCat + '」，占比达 ' + domPct + '%。' + (innerDrive || readingPersona + '，专注本身就是一种回答。');
          } else if (isPhilosophy && isPsychology) {
            narrative = phaseTone + '，哲学与心理学并行，像是在用思想解决内心的某些困惑。' + (totalHours >= 50 ? '共' + totalHours + '小时，是认真的求索。' : '时间虽薄，方向却很清晰。');
          } else if (isFiction && catNames.length >= 5) {
            narrative = phaseTone + '，各类小说与故事铺开，是一种沉浸式的游历。' + (innerDrive || '在故事里寻找，也在故事里遗忘。');
          } else if (isTechHeavy) {
            narrative = phaseTone + '，技术阅读占据了主要精力。' + (innerDrive || '用技能搭建安全感，也是这个时代的功课。');
          } else if (isHistory && isLiteratureHeavy) {
            narrative = phaseTone + '，文史交织的阅读，像是在他人的经验里寻找坐标。' + (totalHours >= 50 ? '积累颇丰。' : '细水长流。');
          } else if (isArt) {
            narrative = phaseTone + '，艺术与感性并行。阅读在这里不是求知，而是滋养。';
          } else if (isPsychology) {
            narrative = phaseTone + '，心理学成了最常光顾的角落。' + (innerDrive || '在寻找答案，或者在寻找问题的根源。');
          } else if (totalHours < 20 && catNames.length > 0) {
            narrative = phaseTone + '，阅读变得稀薄而轻。但品类仍有多元的痕迹——' + top5[0][0] + '是最常停留的地方。';
          } else if (catNames.length >= 7) {
            narrative = phaseTone + '，涉猎极广——' + top5.map(e => '「' + e[0] + '」').join('、') + '同时并行。' + (innerDrive || '像在用阅读构建自己的版图。');
          } else {
            narrative = phaseTone + '，时间流向 ' + catList + '。' + (innerDrive || readingPersona + '。');
          }
        }
      }

      return {
        label,
        range: months[0].label + ' - ' + months[months.length - 1].label,
        months: months.length,
        totalMinutes: totalMins,
        totalDays,
        avgDailyMinutes: totalDays > 0 ? Math.round(totalMins / totalDays) : 0,
        avgMonthly: Math.round(avgMonthly),
        categoryCount: catNames.length,
        dominantCategory: dominantCat,
        dominantPct: sortedCats[0] ? Math.round(sortedCats[0][1] / Math.max(totalMins, 1) * 100) : 0,
        topCategories: topCats,
        narrative,
      };
    }

    // 上限控制（基于 merged2）
    while (merged2.length > 6) {
      let bestIdx = 0;
      let bestSim = -1;
      for (let i = 1; i < merged2.length; i++) {
        const a = new Set(topCatsOf(merged2[i - 1], 3));
        const b = new Set(topCatsOf(merged2[i], 3));
        const intersection = [...a].filter(c => b.has(c)).length;
        const union = new Set([...a, ...b]).size;
        const sim = union > 0 ? intersection / union : 0;
        if (sim > bestSim) { bestSim = sim; bestIdx = i; }
      }
      merged2.splice(bestIdx - 1, 2, merged2[bestIdx - 1].concat(merged2[bestIdx]));
    }

    const rawPhases = merged2.filter(g => g.length > 0);
    const phases = rawPhases.map((g, i) => buildPhase(g, rawPhases, i));

    // ---- 跨阶段叙事洞察 ----
    function buildTransitions(phases) {
      const result = [];
      const n = phases.length;
      if (n === 0) return result;

      // 1. 入口
      if (phases[0].topCategories.length > 0) {
        result.push({
          type: 'entrance',
          emoji: '🌱',
          headline: '起点',
          body: '阅读之旅始于「' + phases[0].topCategories[0] + '」，带着最初的兴趣上路。',
        });
      }

      // 2. 最大转折
      let maxShift = 0;
      let maxShiftIdx = 1;
      for (let i = 1; i < n; i++) {
        const prevSet = new Set(phases[i - 1].topCategories);
        const currSet = new Set(phases[i].topCategories);
        const inter = [...prevSet].filter(c => currSet.has(c)).length;
        const jaccard = inter / Math.max(prevSet.size + currSet.size - inter, 1);
        const shift = 1 - jaccard;
        if (shift > maxShift) { maxShift = shift; maxShiftIdx = i; }
      }
      if (maxShiftIdx > 0 && maxShift > 0.4 && phases[maxShiftIdx]) {
        const p = phases[maxShiftIdx];
        const prev = phases[maxShiftIdx - 1];
        const prevCats = new Set(prev.topCategories);
        const currCats = new Set(p.topCategories);
        const newCat = [...currCats].filter(c => !prevCats.has(c))[0];
        const lostCat = [...prevCats].filter(c => !currCats.has(c))[0];
        let body = '从「' + (prev.topCategories[0] || '') + '」到「' + (p.topCategories[0] || '') + '」的切换';
        if (newCat) body += '，新的「' + newCat + '」登场';
        if (lostCat) body += '，与「' + lostCat + '」暂别';
        body += '。';
        result.push({ type: 'turning_point', emoji: '🔄', headline: '转折', body });
      }

      // 3. 回响
      if (n >= 3) {
        const firstSet = new Set(phases[0].topCategories);
        const lastSet = new Set(phases[n - 1].topCategories);
        const echo = [...firstSet].filter(c => lastSet.has(c));
        if (echo.length > 0) {
          result.push({
            type: 'echo',
            emoji: '♾',
            headline: '回响',
            body: '始于「' + echo[0] + '」的阅读种子，在' + (n - 1) + ' 个阶段后重新开花，此刻的深耕与最初的好奇遥遥呼应。',
          });
        }
      }

      // 4. 强度曲线
      if (n >= 2) {
        const earlyCount = Math.ceil(n / 2);
        const lateCount = n - earlyCount;
        const earlyAvg = phases.slice(0, earlyCount).reduce((s, p) => s + p.avgMonthly, 0) / earlyCount;
        const lateAvg = phases.slice(earlyCount).reduce((s, p) => s + p.avgMonthly, 0) / lateCount;
        const ratio = lateAvg / Math.max(earlyAvg, 1);
        if (ratio > 1.5) {
          result.push({
            type: 'intensity_arc',
            emoji: '⛰',
            headline: '攀登',
            body: '后期月均阅读量是早期的 ' + Math.round(ratio) + ' 倍，阅读投入在逐步攀升，越读越多。',
          });
        } else if (ratio < 0.6 && lateAvg > 30) {
          result.push({
            type: 'intensity_arc',
            emoji: '🫗',
            headline: '退潮',
            body: '阅读节奏比早期放慢了，月均阅读量缩减至早期的 ' + Math.round(ratio * 100) + '%，但阅读仍在继续。',
          });
        }
      }

      // 5. 专注度演化
      if (n >= 2) {
        const doms = phases.map(p => p.dominantPct);
        const domDiff = doms[doms.length - 1] - doms[0];
        if (domDiff > 25) {
          result.push({
            type: 'depth_arc',
            emoji: '🔍',
            headline: '聚焦',
            body: '主导品类的集中度从 ' + doms[0] + '% 上升到 ' + doms[doms.length - 1] + '%，阅读从泛览走向深挖。',
          });
        } else if (domDiff < -25) {
          result.push({
            type: 'depth_arc',
            emoji: '🌐',
            headline: '开阔',
            body: '主导品类的集中度从 ' + doms[0] + '% 下降到 ' + doms[doms.length - 1] + '%，阅读视野在不断拓宽。',
          });
        }
      }

      // 6. 终章
      if (n > 0) {
        const last = phases[n - 1];
        if (last.categoryCount <= 2 && last.avgMonthly > 200) {
          result.push({
            type: 'finale',
            emoji: '🏔',
            headline: '主峰',
            body: '最后的时光以「' + last.dominantCategory + '」为主，是整段阅读中最集中的深耕，像一座山峰矗立在旅程尽头。',
          });
        } else if (last.topCategories.length > 0) {
          result.push({
            type: 'finale',
            emoji: '📖',
            headline: '此刻',
            body: '最近的阅读以「' + last.topCategories[0] + '」为重心，新的章节正在书写。',
          });
        }
      }

      return result;
    }

    return {
      phases,
      transitions: buildTransitions(phases),
    };
  }

  const readingPhases = detectPhases(monthlyCategories);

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
    monthlyCategories,
    readingPhases,
    noteExcerpts: noteExcerpts || [],
  };
}

module.exports = { analyze };