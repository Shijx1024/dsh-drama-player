<h1 align="center">DeepSeek娘播放器</h1>

<p align="center"><strong>让 DeepSeek 跑任务，在同一个窗口追剧。</strong></p>
<p align="center">DeepSeek Harness 右侧栏的红果短剧播放器，支持扫码登录、快速跳转和分集续播。</p>
<p align="center">
  <a href="README.en.md">English</a> ·
  <a href="#快速安装">快速安装</a> ·
  <a href="#片库与播放">片库与播放</a> ·
  <a href="#开发与维护">开发与维护</a>
</p>

<p align="center">
  <img src="docs/media/player-preview.png" width="960" alt="DeepSeek娘播放器侧栏预览，展示红果片库、继续观看和热播榜。使用演示数据。">
</p>

会话执行任务时，点输入框上方的 **摸鱼看剧** 就能打开播放器。**任务成功完成时自动暂停**，处理完结果，点击画面接着看。

## 快速安装

需要 **Windows x64** 和 **DSH Desktop `0.2.2-rc.5`**。仓库附带播放器构建产物及红果运行时，克隆后可直接安装。

```powershell
git clone --depth 1 https://github.com/Shijx1024/dsh-drama-player.git
```

1. 在 **插件 → 添加插件** 中选择克隆得到的 `dsh-drama-player` 目录。
2. 打开任意会话的右侧栏，选择 **DeepSeek娘播放器**。
3. 首次使用时，在手机红果短剧 App 中打开 **我的 → 菜单 → 扫一扫**，扫描侧栏二维码并确认。之后打开播放器会自动进入片库。

二维码过期时点击 **刷新二维码**。退出登录可在片库顶部打开 **红果账号**。登录态默认保存在本机的 `%APPDATA%\dsh-djplayer\hongguo-account.json`。

## 片库与播放

| 想做什么 | 从哪里开始 |
| --- | --- |
| 找剧 | 在 **发现** 看热播、新上架和题材片单，在 **探索片库** 筛选真人短剧、漫剧或 AI 剧。也可以搜索剧名、查看 **排行榜**，或在 **为你推荐** 中换一批。 |
| 接着看 | **继续观看** 最多显示三部最近的作品，跨片库标签都可打开。**观看历史** 支持按剧名、集号或分集名称查找。 |
| 调整播放 | 用进度条直接跳到目标位置。在播放设置里切换倍速、画质或自动连播。切换画质时保留播放位置、播放或暂停状态及倍速。 |
| 切换分集 | 长剧可按集数范围选集，触屏上可纵向滑动切集。开启自动连播后，缓冲充足时会提前准备下一集。 |

返回片库、收起侧栏或切到其他标签时会暂停。遇到播放中断时，播放器会尝试从最近的有效进度恢复。

### 快捷键

先点击播放画面，再使用键盘。

| 按键 | 操作 |
| --- | --- |
| <kbd>空格</kbd> | 播放或暂停 |
| <kbd>←</kbd> / <kbd>→</kbd> | 快退 / 快进 5 秒 |
| <kbd>M</kbd> | 切换静音 |
| <kbd>F</kbd> | 切换全屏 |

## 开发与维护

使用 Node.js 22 或更新版本。在仓库根目录运行以下命令。

```powershell
npm ci
npm test
npm run build
npm run check:build
```

修改前端后将更新的 `dist/` 一并提交。调试时可用 `npm run build -- --debug`，重启 DSH 后可在片库底部选择本地视频。开发者控制台的 `[DJPlayer playback]` 记录取流、首帧及下一集预取命中。提交前用 `npm run build` 恢复普通构建。

<details>
<summary>红果运行时与源码入口</summary>

红果目录、登录和播放由插件 Host 处理。播放时按请求范围读取并解密视频。桌面端通过 Host 内的本机回环端口直接请求目标范围。签名使用随插件提供的国内签名 JAR、原生资源和裁剪版 Windows x64 Java 17，Java 子进程在首次签名时启动，插件停用时回收。

重建运行时需要 Windows x64 JDK 17。将 v1.4.0 的 `runtime-win-x64.zip` 传给 `scripts/import-hongguo-signer.ps1 -Archive <zip>`，再将 v1.5.14 源码放到 `ref/hongguo-desktop` 并执行 `npm run build:runtime`。[原生依赖发布包](https://github.com/dddmiku/hongguo-desktop/releases/tag/v1.4.0) · [签名源码](https://github.com/dddmiku/hongguo-desktop/tree/v1.5.14/native/sign)

| 路径 | 用途 |
| --- | --- |
| `src/client.jsx`、`src/catalog.jsx` | DSH 侧栏入口、片库和分集 |
| `src/player.jsx`、`src/media.js`、`src/seek.jsx` | 播放、媒体加载和进度条 |
| `src/next-episode.js` | 下一集准备和切集接管 |
| `src/hongguo/` | 红果目录、签名、扫码登录及媒体传输 |

安装到开发 profile、验收和升级流程见 [DSH 插件开发工作流](docs/dsh-plugin-development.md)。

</details>

## 许可与署名

- 项目代码采用 PolyForm Noncommercial 1.0.0。控制条和图标基于 HGhub `1d6cc47` 的实现适配，手势、播放计时和连播准备参考 HGhub `9a2585e`。[代码许可证](LICENSE)
- 登录页立绘采用 CC BY-NC-SA 4.0。[角色、素材与裁切版署名](ARTWORK.md)
- hls.js 采用 Apache-2.0。[随构建分发的许可证](dist/LICENSE-hls.js.txt)

如果它让等待任务的时间更好过，欢迎点个 **Star**。
