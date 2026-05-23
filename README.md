# reading-insight

微信读书深度洞察。基于你的阅读数据 × 古今中外名人阅读心法，生成一份文艺风格的阅读报告。

输入 API Key，输出的不是冰冷的数据表格，而是一面镜子——照见你阅读的轮廓与质地。

## 快速开始

```bash
# 1. 获取 API Key：微信读书 App → 我 → 设置 → 微信读书 Skill → 复制 Key

# 2. 启动 Web 服务（推荐）
node server.js
# 打开 http://localhost:3000，粘贴 Key 即可

# 3. 或命令行生成
node cli.js --key wrk-xxxxxxxx
```

## 选项

```bash
# 指定输出路径
node cli.js --key wrk-xxx --out ./my-report.html

# 只采集数据（不生成报告）
node cli.js --key wrk-xxx --fetch-only

# JSON 格式输出
node cli.js --key wrk-xxx --json

# AI 叙事（需配置 config.json 中的 LLM API）
# 编辑 config.example.json → config.json，填入你的 LLM API Key
# 支持 DeepSeek / OpenAI / Anthropic 等兼容接口

# 跳过缓存
node cli.js --key wrk-xxx --no-cache

# 查看帮助
node cli.js --help
```

## 分析维度

| 维度 | 说明 |
|------|------|
| 阅读广度 | 品类覆盖数、品类集中度 |
| 阅读历程 | 完成率、读书数量趋势 |
| 阅读持续性 | 连续阅读天数、最长连续记录 |
| 阅读深度 | 笔记密度、有笔记的书占比 |
| 阅读投入 | 日均阅读分钟、累计时长 |
| 阅读节奏 | 阅读高峰时段、时段分布均匀度 |

## 阅读心法匹配

你的阅读风格会自动对比 14 种古今中外的名人阅读方法论——从陶渊明的会意读书法、苏轼的八面受敌法，到培根的三类蜜蜂法、蒙田的对话式阅读——找到与你最相通的那一条。

## 架构

```
cli.js (入口)
  ├─ src/fetch.js      → 调 WeRead API，缓存原始数据
  ├─ src/analyze.js    → 纯算法分析，产出结构化洞察
  ├─ src/diagnose.js   → 信号检测 + 名家寄语推荐
  ├─ src/narrate.js    → AI 叙事先文字生成（可选，需 LLM 配置）
  └─ src/render.js     → 填充 HTML 模板，输出报告

server.js (Web 服务)
  └─ 同上，提供浏览器界面
```

## 配置 AI 叙事（可选但推荐）

复制 `config.example.json` 为 `config.json`，填入 LLM 配置：

```json
{
  "llm": {
    "provider": "openai",
    "apiKey": "你的 API Key",
    "model": "deepseek-chat",
    "baseUrl": "https://api.deepseek.com/v1/chat/completions"
  }
}
```

不配置 AI 时，报告仍可正常生成，只是叙事文字使用默认的文艺段落。

## 要求

- Node.js >= 16
- 微信读书 API Key
- （可选）LLM API Key，用于 AI 叙事

## 原理

reading-insight 直接调用微信读书 Agent Gateway API 采集原始阅读数据，纯算法完成分析和诊断，AI 用于将结构化数据转化为文艺风格的叙事文字。分析过程在本地执行，API 请求直接与微信读书和 LLM 服务通信，不经过第三方服务器中转。
