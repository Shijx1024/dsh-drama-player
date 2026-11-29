# dsh-plugin-djplayer

为 DeepSeek Harness 开发的短剧播放器，目标是在 Agent 工作时自动开始刷短剧，并在需要用户处理结果时暂停或提醒。

当前仓库处于 **P1 可行性验证阶段**，还不是可安装的 DSH 插件。

## 当前结论

- DSH `0.2.2-rc.5` Windows 桌面版的侧栏浏览器可以加载红果官方网页。
- 在 2026-11-29 的样本中，官方网页第 1、5 集实际播放成功；点击第 6 集不会切换剧集，而会要求下载 App。
- `openhongguo@0.4.1` 可以读取完整分集目录，但播放接口返回空响应，换匿名设备后仍未取得播放模型。
- 因此，官方网页链路不满足“直接在 DSH 内看完全集”，`openhongguo` 当前也不能作为正式播放数据源。

完整证据、限制和开发建议见 [P1 可行性报告](docs/p1-feasibility-report.md)，DSH 插件机制与建议架构见 [DSH 插件开发说明](docs/dsh-plugin-development.md)。

## 验证

要求 Node.js 22 或更新版本。离线测试不会访问红果：

```powershell
npm install
npm test
```

在线探测需要明确传入浏览器或 DSH 可执行文件：

```powershell
npm run probe:web -- --browser "C:\Program Files\Google\Chrome\Application\chrome.exe"
npm run probe:desktop -- --exe "D:\Software\DSH\DeepSeek Harness.exe" --manual-setup
npm run probe:sdk -- --series 7710503618658454553
```

脚本只输出必要的诊断字段，不保存签名媒体地址、Cookie、账号信息或内容密钥。`--manual-login` 只暂停等待用户自行登录，不读取凭据。

## 许可证

本仓库使用 GPL-3.0。第三方依赖和参考项目的许可证边界见 P1 报告。
