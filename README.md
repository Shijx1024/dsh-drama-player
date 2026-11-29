# dsh-plugin-djplayer

在 DeepSeek Harness Desktop 的会话右侧栏观看短剧。播放画面占满侧栏，支持原比例播放、倍速、选集和全屏。

## 构建和安装

使用 Node.js 22 或更新版本，以及 DSH Desktop `0.2.2-rc.5`。在项目根目录运行以下命令。

```powershell
npm ci
npm test
npm run build
```

1. 在 DSH Desktop 打开 **插件 → 添加插件**，选择项目根目录。
2. 打开会话的右侧栏，在侧栏入口中选择 **侧栏播放器**。
3. 确认年龄后打开短剧目录，选择剧目和分集开始播放。顶部可以返回目录或调节倍速，底部可以拖动进度或展开选集，右侧提供静音和切集。
4. 将焦点放在播放画面上时，空格播放或暂停，左右方向键快退或快进 5 秒，M 切换静音，F 切换全屏。播放设置可调整音量和自动连播。

返回目录、收起侧栏、切换到其他标签或离开会话时会暂停。关闭播放器标签后释放视频资源。HLS 分片由浏览器直接请求。

## 黄果测试源

测试源使用 HGhub 所用的黄果官方主站和游客链路。目录、分集和播放凭证在选择时加载。播放地址仅在当前播放期间使用。服务器只提供预览时，播放器会标明预览。

## 本地调试

使用 `npm run build -- --debug` 构建，重启 DSH Desktop 后，短剧目录底部会出现本地视频选择器。运行 `npm run build` 可恢复普通版本。

## 目录

- `src/client.jsx` 注册 DSH 右侧栏标签并管理当前剧目与分集。
- `src/player.jsx`、`src/media.js`、`src/seek.jsx` 分别负责播放界面、媒体加载和进度条交互。
- `src/catalog.jsx` 显示测试目录和分集，`src/upstream.js` 负责游客请求。
- `scripts/build.mjs` 将 Client 和 hls.js 打包成 DSH 可加载的浏览器模块。
- [DSH 插件开发工作流](docs/dsh-plugin-development.md) 记录通用的安装、验收和升级步骤。

## 许可证

项目代码采用 [PolyForm Noncommercial 1.0.0](LICENSE)。控制条、图标和游客链路基于 HGhub `1d6cc47` 的实现适配，版权声明见许可证。hls.js 适用 Apache-2.0，构建产物随附其许可证文本。
