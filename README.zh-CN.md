<p align="center">
  <a href="README.md">English</a>　·　<strong>简体中文</strong>
</p>

[![chat-DS for Android v2.0.1　聊得再远，也能接着聊。](docs/intro/assets/cover-zh.jpg)](https://yyhy110421.github.io/DS-chat-demo-android/)

<h1 align="center">chat-DS for Android</h1>
<p align="center"><strong>Android v2.0.1</strong>　·　Android 7.0+　·　1.98 MB　·　版本码 26</p>
<p align="center">
  基于 <a href="https://github.com/deepseek-ai/chat-demo">deepseek-ai/chat-demo</a> 的第三方客户端，使用你自己的 DeepSeek API Key。
</p>
<p align="center">
  <strong><a href="https://github.com/Yyhy110421/DS-chat-demo-android/releases/download/v2.0.1/chat-DS-v2.0.1.apk">下载 v2.0.1 APK</a></strong>　·　<a href="https://yyhy110421.github.io/DS-chat-demo-android/">产品官网</a>　·　<a href="releases/v2.0.1.md">更新与校验</a>　·　<a href="#start">安装指南</a>　·　<a href="#build">本地构建</a>
</p>

## 昨天选的机位，今天接着聊

计划一次雪山拍摄，可能要几天。第一天挑机位，第二天查天气，临出发时，你只想问一句「还是昨天的机位，怎么拍金山？」

在 chat-DS 里，打开原来的对话就可以继续。对话很长时，可以把前面几轮整理成摘要，保留最近的消息。想核对昨天的建议，往上翻就能读到原文。

| 压缩前文 | 选择附件 | 搜索历史 | 语音设置 |
| :---: | :---: | :---: | :---: |
| ![压缩前文](docs/intro/assets/compress.webp) | ![选择附件](docs/intro/assets/attach.webp) | ![搜索历史](docs/intro/assets/history.webp) | ![语音设置](docs/intro/assets/settings.webp) |

| 想做什么 | 在 chat-DS 里 |
| --- | --- |
| 接着上次的进度 | 点「上下文」选择压缩截止轮次。中途中断，可以只重试未完成的部分。 |
| 对比两张照片 | 编辑已发送的问题并换图。切换分支就能比较两次回答，原图和原回答仍然保留。 |
| 找到拍摄清单 | 搜索标题或正文中的关键词，把常用对话置顶。 |
| 说出临时的想法 | 点麦克风才会申请权限。转写后可以先修改，再点发送。也能朗读回复。 |

[下载离线演示包](https://github.com/Yyhy110421/DS-chat-demo-android/archive/refs/heads/gh-pages.zip)，解压后用浏览器打开其中的 `index.html`。可切换深浅色外观和四组功能画面。演示使用示例对话，无需 API Key。

<a id="start"></a>

## 安装 v2.0.1

1. [下载 chat-DS-v2.0.1.apk](https://github.com/Yyhy110421/DS-chat-demo-android/releases/download/v2.0.1/chat-DS-v2.0.1.apk)。支持 Android 7.0 及以上。安装包沿用本仓库 v1.0.0 的 Android 调试签名，安装前可核对 [SHA-256](releases/v2.0.1.md)。
2. 已装本仓库同签名版本的用户请**直接覆盖安装**。卸载、清除应用数据或重新导入历史，可能丢失压缩进度。
3. 打开「设置 → API Key」，填写自己的密钥。模型服务按你的 API 账户计费。

> 从旧版恢复压缩时，先回到原会话和原分支，再点「上下文 → 重试未完成的部分」。不要先清除摘要。

## 使用与开发

<details>
<summary><strong>聊天、排版与界面</strong></summary>

- 自动生成标题，可重命名、置顶或批量删除会话。支持编辑提问、重新生成、切换分支和中途停止生成。
- 支持流式回答、深度思考、智能搜索、链接阅读、来源引用，以及符合条件时继续生成。
- 支持拍照、相册和文件选择。网页端还可粘贴或拖入附件。录音时，移动端输入框会显示实时频谱。
- 支持 Markdown、代码高亮、KaTeX 公式和 Mermaid 图表。
- 可切换简体中文和英文、浅色和深色主题，管理位置设置与历史记录。部分功能仍显示中文。

</details>

<details>
<summary><strong>数据保存、导出与清理</strong></summary>

应用将网页界面打包在 Android WebView 中。API Key 和设置保存在本机 localStorage，会话和附件原件保存在 IndexedDB。不同浏览器配置和站点源之间的数据独立。发送消息、压缩对话、上传附件和使用语音服务时，对应内容会提交给配置的 API 服务。

「设置 → 数据管理」可导出历史 ZIP，包含会话、分支、置顶顺序和本地可用的图片原件。新版备份文件名以 `chat-DS-` 开头。旧版 ZIP 无需改名。请另存非图片附件。API Key、压缩进度和其他设置不会一起导出。**确认且校验成功后，导入会替换全部本地会话和附件。** 详见[历史导入导出格式](src/services/chat/history/README.md)。

「删除所有对话」会在确认后清空本地会话、附件原件与未发送的草稿，停止正在生成的回复并回到新对话。API Key 和设置保留，已上传到 API 服务的文件不受影响。

</details>

<a id="build"></a>

<details>
<summary><strong>构建 Android 安装包或运行网页版</strong></summary>

### Android 构建

在 Windows 上使用 Node.js 22.12+、PowerShell 7、JDK 17、Android SDK Platform 34 和 Build Tools 34.0.0。先按本机路径调整 [build-apk.ps1](build-apk.ps1) 中的工具链及临时目录设置。

```powershell
npm ci
node scripts/build-esbuild.mjs
.\build-apk.ps1
```

本地构建使用工具链目录下的调试密钥。自行生成的密钥与发布包签名不同，请勿用其覆盖已安装的发布包。请勿提交签名文件或个人 API Key。

### 运行网页版

先安装 Node.js 22.12+ 和 pnpm。

```sh
git clone https://github.com/Yyhy110421/DS-chat-demo-android.git
cd DS-chat-demo-android
pnpm install
pnpm dev
```

打开 [localhost:8090](http://localhost:8090) 。

用以下命令生成静态文件。

```sh
pnpm build
```

产物位于 `dist/`，可部署到静态服务器，也可直接打开 `dist/index.html`。直接打开时，浏览器和 API 服务需允许 `file://` 页面的存储与跨域请求。

</details>

<details>
<summary><strong>开发命令、API 与源码目录</strong></summary>

| 命令          | 用途                |
| ------------- | ------------------- |
| `pnpm dev`    | 启动开发服务器      |
| `pnpm build`  | 构建到 `dist/`      |
| `pnpm type`   | TypeScript 类型检查 |
| `pnpm lint`   | oxlint 检查         |
| `pnpm format` | oxfmt 格式化        |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

聊天默认使用 `deepseek-flash`，通过 Anthropic 兼容的 Messages / Files API 通信。语音使用 ASR / TTS 接口。请求使用搜索、链接阅读、标题和 `latest_reminder` 等扩展，接入服务需支持相应能力。附件实际支持的格式以服务端校验为准。

```text
src/
  app/                 应用布局、主题与全局样式
  components/          聊天、设置、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、本地存储与历史导入导出
    markdown/          Markdown 解析、代码高亮与图表
    speech/            录音与朗读
  utils/               通用工具
```

</details>

## 许可证

[MIT](LICENSE)。构建会将许可证复制到 `dist/LICENSE`，分发时请一并保留。第三方依赖遵循各自的许可证。
