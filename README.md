![DSH imagegen — generate images with durable chat thumbnails](https://placehold.co/1200x300/171717/ffffff?text=DSH+Imagegen)

# @dsh-external/dsh-imagegen

[![DSH plugin](https://img.shields.io/badge/DSH-plugin-5B4CF0?style=flat-square)](https://github.com/dsh-external/dsh-imagegen)
[![Release v0.1.0](https://img.shields.io/badge/release-v0.1.0-2EA44F?style=flat-square)](https://github.com/dsh-external/dsh-imagegen/releases/tag/v0.1.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-0B7285?style=flat-square)](LICENSE)
[![Node.js >=22](https://img.shields.io/badge/Node.js-%3E%3D22-339933?style=flat-square&logo=nodedotjs&logoColor=white)](package.json)

**DSH 原生双端生图插件**：调用 OpenAI-compatible `/images/generations`，把结果保存到 session 工作目录，并在聊天中显示持久化缩略图。

English summary: a DSH-native Host + Web plugin for image generation, durable chat thumbnails, local output paths, and short-lived clickable downloads.

## 能力

- Host Tool：`generate_image`
- `imageRefs`：通过 DSH attachment store 保存，聊天历史刷新后仍可显示
- 本地路径：结果文本中保留生成文件的绝对路径，便于 Host/Agent 后续使用
- 下载：插件自己的 HMAC 签名 HTTP capability URL，`下载图片` 是真正的可点击链接
- Web client：只注册 `tool.call.toolview` 的 `generate_image` key，不影响其他 Tool
- 不依赖 `dsh-vision-toolkit`，不使用固定机器绝对路径

## DSH 插件安装

从 GitHub checkout 安装到 DSH Web profile：

```bash
git clone https://github.com/dsh-external/dsh-imagegen.git
dsh plugin --profile web add /path/to/dsh-imagegen
```

或者安装发布包：

```bash
dsh plugin --profile web add @dsh-external/dsh-imagegen
```

插件通过 package manifest 的 `dsh.client` 声明接入 Web，通过 `host.js` 暴露 Host 端工具；不需要 Vision Toolkit 或额外的全局 UI 注册。

## 配置

```yaml
- insert:
    - id: dsh-imagegen
      name: '@dsh-external/dsh-imagegen'
      config:
        baseURL: http://127.0.0.1:10100/v1
        model: gpt-image-2
        webUrl: http://127.0.0.1:3080
```

`outputDir` 默认为 `$DSH_HOME/imagegen`，没有 `DSH_HOME` 时使用 `~/.dsh/imagegen`。有 session `cwd` 时优先写入 session `cwd`。

`installationId` 和 `accountId` 仅在本地代理明确要求 Codex forwarding headers 时配置；插件不读取或发布固定用户身份。

Provider 返回远程 `url` 图片时，必须同时配置 `allowedImageOrigins` 精确 origin；默认只接受 `b64_json`，以避免 SSRF。下载链接默认 24 小时过期，并由插件自己的受控目录提供文件。

## 发布检查

```bash
npm test
npm run build
npm run pack:smoke
```

仓库发布格式遵循 DSH 插件约定：`host.js` 是 Host 入口，`./client` 是 ModuleLoader Web bundle，`package.json` 的 `dsh.client` 声明客户端注入依赖。

## 开发验证

```bash
npm test
npm run build:client
```

Host 输出和下载链接是两层：普通 `render()` 只输出 image block + 路径文本；`presentationMeta()` 为 Web keyed view 提供下载 URL。
