# DSH 插件开发工作流

从确定扩展点开始，在工作区制作 bundle，在开发 profile 安装并验证，最后用实际分发包复验。

## 1. 确定目标版本和扩展点

记录目标 DSH 的实际版本、运行形态（Desktop、Web 或 CLI）和测试 profile。用目标安装版自带的 `dsh-doc` 核对接口。`references/locate-docs.md` 说明如何定位 `DSH_INSTALL_DIR`、CLI manifest 和 Desktop 归档内的文档。`DSH_PROFILE_DIR` 指向用户 profile。

先写出主验收场景，包括用户从哪里触发、预期结果，以及功能对整个 profile 生效还是只对选用特定 Agent preset 的会话生效。按这个场景选择最小的扩展方式。

| 需求 | 起点 | 查阅 `dsh-doc` |
| --- | --- | --- |
| 提供服务、Agent 工具或后台任务 | Host 插件 | `references/host-plugin.md`、`references/tool-design.md` |
| 增加页面、面板或界面操作 | `templates/decoration/`，按需增加 Host 逻辑 | `references/ui-plugin.md`、`references/user-actions.md` |
| 接入 MCP 或装配已有插件 | 配置型 bundle，MCP 从 `templates/mcp/` 起步 | `references/mcp-bundle.md`、`references/composition-reference.md` |
| 为特定 Agent 增加工具、提示词或策略 | 通过 bundle 声明或覆写 Agent preset | `references/compositions.md` |

有运行时检查工具时，先用 `cordis_inspect_list` 找到扩展面，再用 `cordis_inspect_query` 核对用到的服务方法、事件及其分发方式、配置 schema。做 UI 时查 `Slots.listSubTree` 以及所选 Slot 的注册参数和组件 props。也可按目标安装版对应包的 README 和源码核对。

## 2. 在工作区制作最小 bundle

`package.json` 的 `dsh.bundle.patch` 指向包内的 `cordis.patch.yml`。patch 用 `insert` 添加 Loader 行，给每行配置唯一 `id`，用 `name` 指向插件包或导出的子路径。覆写已有行时先读原声明，匹配行的 `config` 会整体替换。

纯 Host 插件的最小结构如下。将三个文件放在同一个包目录内。

`package.json`

```json
{
  "name": "@local/my-plugin",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./index.js" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

`cordis.patch.yml`

```yaml
- insert:
    - id: my-plugin
      name: '@local/my-plugin'
      config: {}
```

`index.js`

```js
export function apply(ctx, config) {
  // 在这里注册目标扩展点的能力。
}
```

开发 UI 插件时，可以从 UI 装饰模板起步。下面以 PowerShell 为例，把 `$dshDocRoot` 改为 `dsh-doc` 副本路径，在工作区执行，并使用一个尚未创建的目标目录。

```powershell
$dshDocRoot = 'C:\path\to\dsh-doc'
$bundleDir = Join-Path (Get-Location) 'my-dsh-plugin'
Copy-Item -LiteralPath (Join-Path $dshDocRoot 'templates/decoration') -Destination $bundleDir -Recurse
Set-Location -LiteralPath $bundleDir
```

- **UI 模板**使用同一包的一条 Loader 行加载 Host 入口。Client 由 `dsh.client`、`./client` export 和浏览器模块工厂加载。改包名时同步修改 `package.json`、patch 行的 `name` 和 Client 工厂的模块 `id`，再替换 Loader 行和 Slot 条目的示例 `id`。按所选 Slot 核对 `dsh.client.inject`。
- **MCP 模板**可用同样方法复制 `templates/mcp/`。替换包名、Loader 行 `id`、`serverName`、传输方式及连接参数，保留对应已安装插件的包名。纯配置型 bundle 用 manifest 和 patch 装配已有插件。
- **展示资源**在首次安装前补齐英文及目标语言的 `meta.title`、`meta.description` 和原创或可授权分发的图标。保留 `./locale/*.json`、`./icon` 与运行时 exports。使用 `meta.detail` 时，将详情文档及配图纳入打包清单。细节见 `references/host-plugin.md` 和 `references/plugin-details.md`。

## 3. 实现主功能并检查入口

1. Host 通过 `apply(ctx, config)` 或默认导出的服务类注册能力。用 `inject` 声明实际依赖的服务。用所属上下文的 `ctx.effect()`、`ctx.on()` 管理资源生命周期，给请求、连接和子进程提供取消或关闭逻辑。向其他上下文注册资源时，也在本插件卸载时执行清理。
2. Client 用 `ctx.slots.inject()` 和 `ctx.slots.register()` 向选定的 Slot 注册组件，使用宿主提供的 React、主题 token 和 locale。采用 TS/TSX 时，先用目标版本对应的构建方式生成 Host 入口和 DSH 可加载的浏览器工厂，再让 `exports` 指向产物。
3. UI 和 Agent 工具共享一项数据操作时，实现一个 Host 服务方法。UI 通过已核实的 Client 可调用入口访问它，例如通过 `ctx.remote.commands.execute()` 调用目标版本支持的 Session 命令。Agent 工具调用同一方法。两边都应显示或返回明确的失败原因。授权、确认等操作保留给用户。
4. 有可配置项时定义 `Config` 并验证默认值。保存本插件设置用 `configEditor`，密钥用凭据服务。需要时明确配置变更是重启插件还是原位更新，并验证保存失败的行为。接口和配置生命周期见 `references/configuration.md`。
5. 安装前检查 manifest、patch 和入口文件。对实际加载的 JavaScript 运行 `node --check <入口文件>`，确认 patch 的插件名和子路径都可解析，实际入口及资源均在包内。纯配置型 bundle 重点检查 patch 声明和目标插件的 Config schema。

## 4. 安装到开发 profile

以插件目录为本地开发入口，由 DSH 插件管理器完成安装。

- **Desktop** 打开 **Plugins → Add plugin**，选择 bundle 目录。
- **工具调用** 使用 `plugin_manager` 的 `install_bundle`，将 `target` 设为 bundle 目录的绝对路径。只有用户明确批准已列出的待执行构建脚本时，才传入 `approvedBuilds`。

从安装结果的 `application`、`warnings` 和插件行判断是否生效。`applied` 后打开新 Session 验证功能。`restart-required` 时重启后复验。`overridden` 时核对生效的配置层。`failed` 时按返回的诊断修复。替换已安装的包后重启 DSH，再确认新入口或新行为已加载。

使用 **Plugins** 页面或运行时检查工具确认注册状态。需要管理现有安装时，可通过 `list_plugins` 和 `list_bundles` 获取准确标识，再用 `set_plugin`、`set_bundle` 或 `remove_bundle` 操作。

## 5. 验证实际功能和生命周期

| 检查项 | 操作和通过条件 |
| --- | --- |
| 功能 | 在新 Session 从实际入口触发主流程。UI 插件打开对应 Slot 并操作，工具插件调用已注册的工具，MCP bundle 调用一个该服务暴露的工具，preset bundle 用目标 preset 创建 Session。结果与预期一致。 |
| 错误与权限 | 用适用的无效配置、依赖不可用、调用失败或取消场景验证错误反馈。UI 和 Agent 工具共享操作时，核对它们的数据结果和失败语义一致，并验证需要用户确认的操作由用户完成。 |
| UI 与展示 | 在已运行的 DSH 中检查浅色、深色和相关尺寸下的主流程，确认面板可发现、反馈清楚、控制台无 Slot 渲染异常，Plugins 页的标题、描述、图标和详情正确。 |
| 停用与恢复 | 从管理器禁用、再启用、重启和卸载。每一步观察入口和功能状态。停用、卸载后，面板及能力按预期移除，请求、监听等资源被清理。重新启用后仅有一份有效注册。 |

记录 DSH 版本、profile、bundle 版本、复现步骤、预期和实际结果。分别记录安装结果、运行时注册、功能及视觉验证。页面或面板的交付检查见 `references/verification.md`。

## 6. 打包并验证分发产物

若交付 tarball 或发布到包仓库，在 bundle 根目录构建后运行 `npm pack --dry-run`。核对实际文件清单包含 patch、所有入口和运行时资源，以及包内声明的 locale、图标和详情资源。按目标 DSH 的兼容要求填写 `engines.dsh`，并在声明支持的版本上测试。

运行 `npm pack` 生成 `.tgz`。按照目标分发方式，在干净的测试 profile 安装实际交付的包，再执行主流程和卸载验收。本地目录安装会链接工作区，打包验收必须使用分发产物。记录安装方式、bundle 版本和已验证的 DSH 版本。

## 7. 升级和回退

升级 DSH 时，记录原版本和目标版本，按 `references/upgrading.md` 查阅中间版本的迁移指南，并核对插件用到的包导出、patch、Config、服务、事件、Slot 和持久化数据。升级插件时保留上一版可安装产物，在测试 profile 用旧配置和旧数据验证迁移。若需回退，通过插件管理器恢复上一版并按需恢复配置和数据备份，再用新 Session 验证主流程。
