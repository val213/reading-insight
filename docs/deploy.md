# 部署指南

## 方式一：云端服务（推荐 · 一键体验）

部署到 Railway 或 Render，无需配置本地环境，打开即用。

### Railway（免费，推荐）

1. Fork 本项目到你的 GitHub
2. 在 [Railway](https://railway.app) 注册，用 GitHub 登录
3. New Project → Deploy from GitHub repo → 选择你的 fork
4. Railway 会自动识别 Node.js 并启动
5. 设置环境变量（可选）：`WEREAD_API_KEY`（预填你的 Key，用户可直接试用）
6. 访问分配的域名即可

### Render

1. Fork 本项目到你的 GitHub
2. 在 [Render](https://render.com) 注册
3. New → Static Site → 连接到 GitHub repo
4. Build Command: `npm install`
5. Start Command: `node server.js`
6. Plan 选 Free 即可

### Vercel（可选，适合国内访问）

由于 Vercel 主要支持前端/Serverless，更推荐 Railway 或 Render。

---

## 方式二：本地使用

```bash
git clone <repo>
cd reading-insight
npm install

# 方式 A：命令行
node cli.js --key wrk-xxxxxxxx --out report.html

# 方式 B：本地 Web 服务
node server.js
# 打开 http://localhost:3000
```

---

## 环境变量（可选）

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `WEREAD_API_KEY` | 预填微信读书 Key | 无 |
| `PORT` | 服务端口 | 3000 |

---

## 注意事项

- 部署到云端后，API 请求会经过服务器中转，这是云端部署的必要代价
- 如果在意隐私，建议使用本地部署方式
- 云端版本适合分享给朋友体验，降低使用门槛