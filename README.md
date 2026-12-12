<p align="center">
  <strong>English</strong>　·　<a href="README.zh-CN.md">简体中文</a>
</p>

[![chat-DS for Android v2.0.1 — Pick up where you left off.](docs/intro/assets/cover-en.jpg)](https://yyhy110421.github.io/DS-chat-demo-android/)

<h1 align="center">chat-DS for Android</h1>
<p align="center"><strong>Android v2.0.1</strong>　·　Android 7.0+　·　1.98 MB　·　Build 26</p>
<p align="center">
  An independent client based on <a href="https://github.com/deepseek-ai/chat-demo">deepseek-ai/chat-demo</a>. Bring your own DeepSeek API key.
</p>
<p align="center">
  <strong><a href="https://github.com/Yyhy110421/DS-chat-demo-android/releases/download/v2.0.1/chat-DS-v2.0.1.apk">Download v2.0.1 APK</a></strong>　·　<a href="https://yyhy110421.github.io/DS-chat-demo-android/">Product site</a>　·　<a href="releases/v2.0.1.md">Release notes (中文)</a>　·　<a href="#start">Install</a>　·　<a href="#build">Build</a>
</p>

## Same spot tomorrow. How do I catch the glow?

Yesterday you picked a vantage point. Today you checked the forecast. On the way out the door, you have one last question about the shot.

Open the original chat and ask. Once a conversation gets long, choose which earlier turns to summarize and keep recent messages in full. You can still scroll back to the original advice.

| Summarize | Attach | Search | Settings |
| :---: | :---: | :---: | :---: |
| ![Summarize](docs/intro/assets/compress.webp) | ![Attach](docs/intro/assets/attach.webp) | ![Search](docs/intro/assets/history.webp) | ![Settings](docs/intro/assets/settings.webp) |

| When you want to… | In chat-DS |
| --- | --- |
| Resume a long conversation | Choose how far back the summary should cover. After an interruption, retry only the unfinished sections. |
| Compare two photos | Replace a photo in a sent prompt. Switch branches to compare replies and revisit the original image. |
| Find your shot list | Search titles and messages. Pin the chat so it stays within easy reach. |
| Capture a thought | Tap the microphone to request access. Edit the transcript before sending or listen to a reply. |

[Download the offline preview](https://github.com/Yyhy110421/DS-chat-demo-android/archive/refs/heads/gh-pages.zip), unzip it and open `index.html` in your browser. The demo uses sample chats and needs no API key. The walkthrough and some in-app controls, including context compression, are in Chinese.

<a id="start"></a>

## Install v2.0.1

1. [Download chat-DS-v2.0.1.apk](https://github.com/Yyhy110421/DS-chat-demo-android/releases/download/v2.0.1/chat-DS-v2.0.1.apk) for Android 7.0 or later. This build uses the Android debug signature from v1.0.0 in this repository. Check the [SHA-256 digest](releases/v2.0.1.md) before installation.
2. **Install over the previous build** if it has the same signature. Uninstalling, clearing app data or reimporting history may discard compression progress.
3. Enter your own key in **Settings → API Key**. API usage is billed to your account.

> To resume a summary, return to the original chat and branch. Choose **上下文 → 重试未完成的部分** to retry unfinished sections. Keep the existing summary in place.

## Usage and development

<details>
<summary><strong>Chat, formatting and appearance</strong></summary>

- Manage multiple chats with automatic titles, renaming, pinning and bulk deletion. Edit prompts, regenerate replies and switch between branches.
- Stream replies, use deep thinking, search the web, read links and follow source citations. Stop generation or continue eligible replies.
- Attach files from the camera, gallery or file picker. In a browser, paste or drag files into the chat. The mobile composer shows a live audio spectrum when recording.
- View Markdown, highlighted code, KaTeX math and Mermaid diagrams.
- Switch between English and Simplified Chinese, change themes, adjust location settings and import or export chat history.

</details>

<details>
<summary><strong>Local storage, exports and deletion</strong></summary>

The app bundles its interface in an Android WebView. Your API key and preferences are kept in localStorage. IndexedDB holds conversations and original attachments. Data is isolated by browser profile and site origin. Sending messages, summarizing chats, uploading attachments or using speech features sends the relevant content to your configured API service.

History ZIPs contain conversations, branches, pin order and locally available original images. New backup names start with `chat-DS-`. You can import previous ZIPs without renaming them. Back up other attachments separately. Exports exclude your key, settings and compression progress. **After confirmation and validation, importing replaces all local chats and attachments.** See the [archive format (Chinese)](src/services/chat/history/README.md).

**Settings → Data → Delete all chats** clears all local chats, original attachments and unsent drafts after confirmation. It stops ongoing replies and returns you to a new chat. It preserves your key and settings. Previously uploaded files remain on the API service.

</details>

<a id="build"></a>

<details>
<summary><strong>Build the APK or run the web app</strong></summary>

### Build the Android app

Use Windows, Node.js 22.12+, PowerShell 7, JDK 17, Android SDK Platform 34, and Build Tools 34.0.0. Adjust the toolchain and staging paths in [build-apk.ps1](build-apk.ps1) for your machine.

```powershell
npm ci
node scripts/build-esbuild.mjs
.\build-apk.ps1
```

Local builds use the debug key in the toolchain directory. A newly generated key cannot update the signed APK from this repository. Keep signing keys and personal API keys out of Git.

### Run the web app

Install Node.js 22.12+ and pnpm.

```sh
git clone https://github.com/Yyhy110421/DS-chat-demo-android.git
cd DS-chat-demo-android
pnpm install
pnpm dev
```

Open [localhost:8090](http://localhost:8090).

Run this command to build a static site.

```sh
pnpm build
```

The output is written to `dist/`. Deploy it to a static web server or open `dist/index.html` directly. Opening the file directly requires browser support for storage on `file://` pages and an API service that permits their cross-origin requests.

</details>

<details>
<summary><strong>Commands, API configuration and source layout</strong></summary>

| Command       | Description                  |
| ------------- | ---------------------------- |
| `pnpm dev`    | Start the development server |
| `pnpm build`  | Build into `dist/`           |
| `pnpm type`   | Run TypeScript type checks   |
| `pnpm lint`   | Lint with oxlint             |
| `pnpm format` | Format with oxfmt            |

[rspack.config.ts](rspack.config.ts) uses `https://api.deepseek.com` by default. Use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses `deepseek-flash` by default through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

```text
src/
  app/                 Application layout, themes, and global styles
  components/          Chat, settings, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage, and history import/export
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
```

</details>

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`. Include it when distributing the app. Third-party dependencies are subject to their own licenses.
