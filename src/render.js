/**
 * reading-insight — 报告渲染器
 *
 * 读取 HTML 模板，嵌入分析数据和 AI 叙事，输出完整报告。
 */

const fs = require('fs');
const path = require('path');

function escJson(data) {
  return JSON.stringify(data).replace(/<\//g, '<\\/');
}

function render(insights, narrations, outputPath, diagnosis, methodologies) {
  const templatePath = path.join(__dirname, '..', 'templates', 'report.html');
  let html = fs.readFileSync(templatePath, 'utf-8');

  html = html.replace('__REPORT_DATA__', escJson(insights));
  html = html.replace('__NARRATIONS__', escJson(narrations));
  html = html.replace('__DIAGNOSIS__', escJson(diagnosis));
  html = html.replace('__METHODOLOGIES__', escJson(methodologies || []));

  const outFile = outputPath || path.join(process.cwd(), 'reading-report.html');
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, html);
  return outFile;
}

module.exports = { render };
