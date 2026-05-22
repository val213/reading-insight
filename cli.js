#!/usr/bin/env node

/**
 * reading-insight — CLI 入口
 *
 * 用法:
 *   node cli.js --key wrk-xxx
 *   WEREAD_API_KEY=wrk-xxx node cli.js
 */

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('');
  console.log('  reading-insight — 阅读深度洞察');
  console.log('');
  console.log('  用法:');
  console.log('    node cli.js --key wrk-xxx');
  console.log('    node cli.js --key wrk-xxx --out ./report.html');
  console.log('');
  console.log('  选项:');
  console.log('    --key <key>       API Key');
  console.log('    --out <path>      输出路径（默认 reading-report.html）');
  console.log('    --fetch-only      只采集数据，不生成报告');
  console.log('    --json            输出 JSON 格式');
  console.log('    --no-cache        跳过缓存，重新拉取');
  console.log('    --help            显示此帮助');
  console.log('');
  console.log('  环境变量方式:');
  console.log('    WEREAD_API_KEY=wrk-xxx node cli.js');
  console.log('');
  process.exit(0);
}

function resolveApiKey() {
  const keyIdx = args.indexOf('--key');
  if (keyIdx !== -1 && args[keyIdx + 1]) return args[keyIdx + 1];
  return process.env.WEREAD_API_KEY || '';
}

const showBanner = () => {
  console.log('');
  console.log('  ╔══════════════════════════════════╗');
  console.log('  ║     reading-insight  v2.0.0      ║');
  console.log('  ║            阅读深度洞察           ║');
  console.log('  ╚══════════════════════════════════╝');
  console.log('');
};

async function main() {
  const outIndex = args.indexOf('--out');
  const outputPath = outIndex !== -1 ? args[outIndex + 1] : undefined;
  const fetchOnly = args.includes('--fetch-only');
  const jsonOutput = args.includes('--json');
  const noCache = args.includes('--no-cache');

  if (noCache) {
    const cacheDir = path.join(__dirname, '.val-reading', 'cache');
    if (fs.existsSync(cacheDir)) {
      fs.rmSync(cacheDir, { recursive: true });
    }
  }

  showBanner();

  const apiKey = resolveApiKey();

  if (!apiKey) {
    console.log('  ❌ 未设置 API Key');
    console.log('');
    console.log('  获取 API Key：');
    console.log('    ① 打开微信读书 App → 我 → 设置 → 微信读书 Skill → 复制 Key');
    console.log('    ② 或 PC 访问 https://weread.qq.com/r/weread-skills');
    console.log('');
    console.log('  运行:');
    console.log('    node cli.js --key wrk-xxxxxxxx');
    console.log('');
    process.exit(1);
  }

  // === Phase 1: 采集 ===
  console.log('  ▶ 数据采集');
  console.log('  ─────────────────────────────');
  const { fetchAll } = require('./src/fetch');
  const raw = await fetchAll(apiKey, (msg) => {
    console.log('    ' + msg);
  });
  console.log('');

  if (fetchOnly) {
    console.log('  ✅ 采集完成，数据已缓存');
    process.exit(0);
  }

  // === Phase 2: 分析 ===
  console.log('  ▶ 深度分析');
  console.log('  ─────────────────────────────');
  const { analyze } = require('./src/analyze');
  const insights = analyze(raw);
  console.log('    · 累计阅读 ' + insights.overview.totalMinutes + ' 分钟');
  console.log('    · 读完 ' + insights.overview.finishedBooks + ' 本');
  console.log('    · 品类覆盖 ' + insights.categoryMix.categories.length + ' 个');
  console.log('');

  // === Phase 2.5: 阅读诊断 ===
  const { diagnose, loadMethodologies } = require('./src/diagnose');
  const methodologies = loadMethodologies();
  const diagnosis = diagnose(insights, methodologies);
  if (diagnosis.hasStandardScores) {
    console.log('  ▶ 阅读诊断');
    console.log('  ─────────────────────────────');
    const labels = {breadth:'广度',completion:'完成力',consistency:'持续性',depth:'深度',investment:'投入',rhythm:'节奏'};
    console.log('    · 综合评分: ' + diagnosis.standardScores.totalScore);
    Object.entries(diagnosis.dimensions).forEach(([k, d]) => {
      console.log('    · ' + (labels[k]||k) + ': ' + d.score + ' 分');
    });
    if (diagnosis.hasProfileMatches && diagnosis.topMatch) {
      console.log('');
      diagnosis.profileMatches.forEach((m, i) => {
        const prefix = i === 0 ? '  阅读风格：' : '   其次接近：';
        console.log('    ' + prefix + m.methodology.name + '（' + m.methodology.author + '）' + m.matchScore + '% 匹配');
      });
    }
    console.log('');
  }

  // === Phase 3: AI 叙事 ===
  let narrations = null;
  const { generateNarrations, loadConfig } = require('./src/narrate');
  const llmCfg = loadConfig();
  if (llmCfg) {
    console.log('  ▶ AI 叙事生成');
    console.log('  ─────────────────────────────');
    console.log('    模型: ' + llmCfg.model);
    narrations = await generateNarrations(insights, diagnosis);
    if (narrations) {
      console.log('    ✅ 叙事文字已生成');
    } else {
      console.log('    ⚠️ 生成失败，使用默认文字');
    }
    console.log('');
  }

  if (jsonOutput) {
    const jsonPath = outputPath || 'reading-insights.json';
    const out = { insights, narrations };
    fs.writeFileSync(jsonPath, JSON.stringify(out, null, 2));
    console.log('  ✅ JSON 已输出: ' + jsonPath);
    process.exit(0);
  }

  // === Phase 4: 渲染 ===
  console.log('  ▶ 生成报告');
  console.log('  ─────────────────────────────');
  const { render } = require('./src/render');
  const outFile = render(insights, narrations, outputPath, diagnosis);
  console.log('    ✅ 报告已生成: ' + path.resolve(outFile));
  console.log('');
  console.log('  ─────────────────────────────');
  console.log('  双击打开 ' + path.basename(outFile) + ' 即可查看');
  console.log('');
}

main().catch(e => {
  console.error('\n  ❌ 错误:', e.message);
  process.exit(1);
});
