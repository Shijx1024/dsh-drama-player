# DSH 插件开发说明

本文根据 DeepSeek Harness `0.2.2-rc.5` 的公开文档和该版本桌面安装包，整理本项目所需的插件机制。DSH 处于开发预览阶段，正式开发必须继续锁定实际使用的版本。

## 基本模型

DSH 基于 Cordis，插件是一个可加载模块。Host 插件通常导出一个 `apply(ctx)`：

```ts
import type { Context } from '@deepseek-ai/cordis'

export const name = 'dsh-plugin-djplayer'
export const inject = ['tools']

export function apply(ctx: Context) {
  // 注册服务、工具、事件和清理逻辑
}
```

`inject` 中的服务就绪后才会调用 `apply`。通过上下文注册的监听、工具和计时器会随插件卸载自动清理。网络连接、子进程和播放器实例等资源应在 `ctx.effect()` 返回的 disposer 中串行关闭。

## Host 与 Client 分工

本项目建议拆成两个面：

| 面 | 责任 | 不应承担 |
| --- | --- | --- |
| Host | 红果内容适配、播放凭证解析、缓存、取消请求、配置持久化 | 直接操作浏览器 DOM |
| Client | 侧栏/浮动播放器、选集、播放状态、Agent 状态联动 | 保存账号密码或任意执行远程网页脚本 |

DSH Web Client 包通常同时产出 Node loader 和浏览器 bundle。正式 bundle 的 `package.json` 需要声明：

```json
{
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  }
}
```

`cordis.patch.yml` 插入 Host 与 Client 插件行。安装时还需声明兼容的 `engines.dsh`，否则 DSH 会拒绝不匹配的 bundle。

## 侧栏与播放器

DSH Desktop 的内置 Browser 使用 Electron `<webview>`，公开入口允许 Client 插件打开 URL：

```ts
ctx.sidebarRight.openTab('browser', {
  params: { url: 'https://hongguoduanju.com/' },
})
```

它适合承载官方网页和完成“是否能在 DSH 中打开视频”的验证，但当前公开接口不提供以下能力：

- 暂停或继续网页中的 `<video>`。
- 读取网页当前分集、播放进度或媒体错误。
- 自动点击外部网页的选集按钮。
- 让插件代码任意执行 JavaScript。

P1 测试脚本读取 guest WebContents 是 Electron 自动化测试机制，不属于可供普通插件依赖的扩展契约。因此，需要完整自动播放控制时，必须使用插件自己的播放器，并且先取得合法、可播放的媒体模型。

## Agent 状态联动

DSH 公开提供 Session 状态和 durable Session event：

- `ctx.uiSession.sessionStatus` 包含 `running`、`pendingInteraction`、`completionUnread` 和 `completionFailed`。
- `completionUnread` 只表示有未读完成，不直接代表任务成功。
- 需要精确区分成功、失败、取消时，应读取 `turn/end` 等 Session 事件。
- UI 输入通过 `followup()`，插件不应直接修改 Agent 循环。

首版联动规则建议如下：

1. 用户先明确启用观看模式和目标 Session。
2. Agent `running` 时可以展开面板；首次有声播放仍遵守浏览器的用户手势策略。
3. `pendingInteraction` 优先暂停或提醒。
4. 用户手动暂停后，普通状态更新不得自动恢复。
5. `turn/end` 后暂停或显示结果提醒；断连、未知状态和取消不得触发开播。
6. Session 切换时保存当前进度，但不能把另一 Session 的状态误用于当前播放器。

## 建议的插件结构

```text
src/
  host/
    plugin.ts             # Cordis Host 入口
    provider/
      contract.ts         # 内容源接口
      official-web.ts     # 官方网页能力声明，只支持开放集
      unavailable.ts      # 验证失败数据源的显式错误
    playback-cache.ts     # 短期、按用户配置的受控缓存
  client/
    plugin.tsx            # Sidebar/float Client 入口
    player-controller.ts  # play/pause/next 与竞争请求取消
    panel.tsx             # 竖屏播放器、选集、错误和登录提示
    agent-bridge.ts       # Session 状态映射，不直接控制 Agent
  shared/
    types.ts              # Host/Client 契约与状态枚举
```

建议的内容源契约至少区分：

- `catalog`：能否搜索和列出分集。
- `playback`：能否取得播放模型。
- `actual-playback`：用户环境中是否成功产生解码帧。
- `collect-all`：是否支持目标中的完整分集范围。

不能使用一个 `available: true` 同时表示上述四件事。

## 开发与验收顺序

| 阶段 | 交付物 | 通过条件 |
| --- | --- | --- |
| P1 数据源 | 官方网页、SDK 的可复现报告；不保存凭据 | 开放集与全集限制明确 |
| P2 骨架 | 可安装 bundle、侧栏面板、测试视频、错误状态 | 安装、禁用、卸载后无残留资源 |
| P3 播放器 | 自有 play/pause/next 控制器和分段错误 | 切集时旧请求不能覆盖新选择 |
| P4 Agent 联动 | Session 状态适配和用户手动控制优先级 | 取消、断连、等待审批都不误播 |
| P5 Windows 验收 | 缩放、全屏、重启、热重载、干净 profile 安装 | 只发布已验证的数据源能力 |

若 P1 的正式数据源仍未通过，P2 可以使用本地测试视频验证 UI，但不能把它包装成红果全集能力。

## 分发

开发时可先用绝对路径的本地 loader 配置和 `--patch` overlay 验证插件。正式分发需要：

- 构建后的 `lib/` 产物。
- `package.json` 中的 `dsh.bundle`、资源 exports 和 `engines.dsh`。
- `cordis.patch.yml`。
- 在全新 profile 中测试 `dsh plugin add`。
- 验证从 Git 安装时是否需要 `prepare` 脚本与用户手动允许 build；更稳妥的方式是发布包含产物的 npm 包或 `.tgz`。

Git 安装会执行信任的插件构建脚本。发布说明必须明确来源、版本和构建权限，用户也应只安装固定版本的受信代码。

## 安全边界

- 不读取或保存红果账号密码、短信验证码和扫码票据。
- 匿名设备档案放在用户私有目录，不提交 Git，不写日志。
- 探测脚本不保存签名媒体 URL、Cookie 和内容密钥。
- 设置请求并发、超时、重试和设备轮换上限。
- 不绕过 DRM；受保护流必须先有合法解密与播放方案。
- 与数据源相关的能力由配置显式开启，失败时展示可理解的错误，不伪装成可播放。
