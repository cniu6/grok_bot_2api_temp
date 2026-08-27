# Grok Bot 2api — 本地 OpenAI 兼容 API 网关

把本机已登录的 Grok Bot / Cursor 账号能力封装成本地通用 API，使外部 OpenAI 兼容客户端能够：

- 使用本地已有登录 Token；
- 获取云端可用模型列表；
- 在本地暴露 OpenAI 风格接口；
- 调用指定云端模型；
- 支持非流式与流式聊天完成；
- 自带 Web 管理面板，可查看账号、额度、用量、模型并在线测试。

## 快速开始

### 1. 准备 Token

从本机已登录的 Grok Bot 客户端配置目录里复制 `accessToken`，写入 `local-api/local-token.json`：

```json
{
  "accessToken": "你的 accessToken",
  "machineId": "你的 machineId（任意 UUID 即可）"
}
```

> 不要把这个文件提交到 Git。它已在 `.gitignore` 中排除。

也可以启动后通过浏览器访问 `http://127.0.0.1:3000/dashboard` → 设置 / 登录页面手动粘贴 Token。

### 2. 安装依赖并构建

```bash
npm install
npm run build
```

### 3. 启动服务

```bash
npm start
```

服务默认监听 `http://127.0.0.1:3000`。

## 主要端点

- `GET  /` — 服务状态与后端信息
- `GET  /dashboard` — Web 管理面板
- `GET  /api/status` — 运行状态
- `GET  /api/account` — 账号、额度、用量
- `GET  /v1/models` — OpenAI 风格模型列表
- `POST /v1/chat/completions` — OpenAI 风格聊天完成

## 环境变量

| 变量 | 说明 | 默认值 |
|---|---|---|
| `CURSOR_ACCESS_TOKEN` | Cursor/Grok Bot access token | 从 `local-api/local-token.json` 读取 |
| `CURSOR_MACHINE_ID` | 机器 ID（UUID） | 自动从文件生成 |
| `CURSOR_BACKEND_URL` | 后端地址 | `https://api2.cursor.sh` |
| `LOCAL_API_PORT` | 本地端口 | `3000` |
| `LOCAL_API_HOST` | 监听地址 | `127.0.0.1` |
| `SAND_CLIENT_APP_VERSION` | 客户端版本 | `0.27.0` |
| `SAND_BOX_NAMESPACE` | sandbox 命名空间 | `prod` |

## 额度说明

本地 API 以 `x-cursor-client-type: sand` 调用后端，因此：

- Grok / Cursor 系列模型（`grok-4.5`、`cursor-grok-4.5-*` 等）走 Sand/Fast Requests 额度；
- GPT、Gemini、Claude、GLM 等第三方高级模型走 API/Credits 额度。

Web 面板的“模型列表”会标记绿色 `Sand` 标签，帮助区分。

## 安全与免责声明

- 本项目仅用于个人学习与本地调试。
- 不会上传、记录或泄漏 Token。
- 请妥善保管 `local-api/local-token.json`，不要把它提交到 Git。
- 使用过程中产生的任何费用属于你自己的 Cursor/Grok Bot 账号，与本项目无关。

## License

MIT License. 详见 [LICENSE](./LICENSE)。
