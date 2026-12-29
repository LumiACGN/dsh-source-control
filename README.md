# 源代码管理（Source Control）

[![test](https://github.com/LumiACGN/dsh-source-control/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/LumiACGN/dsh-source-control/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/@lumiacgn/dsh-source-control.svg)](https://www.npmjs.com/package/@lumiacgn/dsh-source-control)
[![license: MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-blue.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%5E0.4.0--rc.1-4c8dff.svg)](https://github.com/deepseek-ai/deepseek-harness)

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 用的多工作区 Git 面板：侧边栏入口带未提交改动角标，面板以「左侧仓库/更改列表 + 右侧 Diff」的双栏布局管理 DSH 里**全部工作区**的仓库。

> 一个 DSH bundle 插件（Host 半 + Client 半），无第三方运行时依赖。

## 功能

- **侧边栏入口**：左侧面板区新增「源代码管理」图标，行尾（侧栏折叠时是图标右上角）显示所有工作区仓库的未提交文件总数。
- **跨工作区聚合扫描**：默认遍历 DSH 已登记的全部工作区，按各自的默认环境目录定位（`workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`），检测根目录与 1~2 层子目录内的 `.git`，跳过 `node_modules`、`dist`、`vendor` 等目录，并按真实路径去重。
- **工作区筛选**：顶部下拉默认「全部工作区」，也可切到单个工作区；旁侧显示「已扫描 N 个工作区目录 · 发现 M 个仓库」，便于确认读到了哪些路径。
- **管理目录**：仓库不在已登记工作区内时，可在对话框里添加父目录/工作区目录（服务端持久化到插件数据目录），手动添加的可随时移除。
- **双栏布局**：左栏默认 380px（拖动分隔条可在 300~680px 之间调整，宽度记在本地偏好）放仓库卡片、提交信息框、`✨` AI 按钮、分裂提交按钮、暂存/未暂存文件树与储藏分组；右栏自适应剩余宽度展示所选文件的彩色 Unified Diff（带行号）、储藏 Diff 或提交历史，未选中时显示仓库概览或占位提示。
- **Diff 顶部操作**：右栏 Diff 头部直接提供暂存 / 取消暂存 / 丢弃，与左侧文件行的悬停按钮等价。
- **线性拉取**：「拉取」与「提交和同步」统一用 `git pull --rebase --autostash`（参数数组执行），把本地提交线性变基到远端之上，不产生 `Merge branch` 提交；`--autostash` 让工作区有未提交修改时也能安全拉取并自动恢复。顶部可在 `Rebase`（默认）与 `Merge` 之间切换，选择持久化在插件数据目录。
- **变基/合并冲突保护**：拉取冲突时立即中止、**绝不推送**，提示条与 Toast 会列出冲突文件；变基冲突时仓库卡片顶部出现「变基冲突处理中」（提供「继续变基」与「中止变基」），Merge 策略冲突时出现「合并冲突处理中」（提供「中止合并」）。
- **仓库卡片**：折叠箭头 + 仓库名 + `Git` 标签 + 当前分支（有改动带 `*`）+ 待推送/落后数量 + 拉取 / 同步 / 提交 / 更多（Fetch、Push、切换分支）。
- **智能排序与折叠**：有未提交改动的仓库排最前，其次是「干净但有待推送提交或有储藏」的仓库，完全干净的沉底，同级按仓库名升序。首次加载自动展开有改动的仓库、折叠干净仓库；之后只跟随「用户没手动动过」的仓库，手动展开/折叠状态在刷新后保持不变，输入框里的未提交草稿也不会被清空。
- **仅看有改动**：左栏顶部开关，只显示有未提交改动或有储藏的仓库。
- **储藏（Stash）**：仓库「更多」菜单里的「储藏更改」可填可选备注（支持中文）并勾选是否包含未跟踪文件（默认 `-u`）；有储藏时卡片内出现可折叠的 `储藏 (n)` 分组，每条显示 `stash@{n}`、备注与相对时间，悬停可 Apply / Pop / Drop（Drop 二次确认）。点击任意一条在右侧看完整储藏 Diff（`git stash show -p --include-untracked`）；Apply/Pop 冲突会给出冲突清单并立即刷新文件状态。
- **分支切换与新建**：点仓库标题栏上的分支标签（会阻止冒泡，不触发卡片折叠）打开分支弹窗；`for-each-ref` 读取本地与远程分支（过滤 `/HEAD` 符号引用），带搜索框、本地/远程分组、每项最近提交时间；点远程分支在本地无同名时用 `--track` 建跟踪分支；底部可基于当前 HEAD 新建并切换（分支名走 `check-ref-format --branch` 校验）。变基进行中禁用切换，绝不使用 `-f`，切换失败会显示 Git 原始摘要并建议先储藏或提交。游离头指针显示为 `detached@abc1234`。
- **提交历史（右侧主区）**：仓库标题栏的历史图标或「更多 → 查看提交历史」把右侧切成历史视图：搜索框（输入即时过滤已加载记录，回车调用 `git log --grep` 搜索全库）、刷新、「隐藏 Merge 记录」开关（**默认关闭**，即展示全部提交并给多父提交打 `Merge` 标签；开启后持久化并使用 `git log --no-merges` 保证分页条数准确）、默认 30 条 + 「加载更多」分页。点某条提交列出该次改动文件（`--name-status`，合并提交加 `-m --first-parent`），点文件在只读彩色 Diff 中查看（`git show`，不显示暂存/丢弃）；点左侧文件或储藏会自动切回 Diff 预览。
- **撤销上次提交**：`...` 菜单里的「撤销上次提交」二次确认后执行 `git reset --soft HEAD~1`，改动完整保留在暂存区；`ahead = 0`（可能已推送）时确认框额外提醒不要随意强推共享分支；只有一条初始提交时给出明确中文错误。
- **行数统计**：每个文件行在状态字母前显示 `N+` / `M-`（绿色新增、红色删除），数据来自一次 `git diff --numstat` + `git diff --cached --numstat`，不逐文件跑 diff；未跟踪文本文件（≤1MB 且非二进制、跳过符号链接）会统计新增行数，二进制文件不显示数字。
- **Hunk 与行级暂存**：工作区 / 已暂存的文本 Diff 里，每个 `@@` 代码块右侧可「暂存此块」「丢弃此块」（丢弃二次确认）或「取消暂存此块」；点击变更行的行号槽可选中单行，按住 Shift 连选，Diff 顶部出现「暂存/取消暂存选中行（N）」与「清空选择」。补丁在宿主端按原始 Diff 构造（保留行尾空白、CRLF 与 `\ No newline` 标记）并通过 stdin 交给 `git apply --recount [--unidiff-zero]`；操作成功后右侧 Diff 自动重新加载。提交历史、储藏预览、未跟踪与二进制文件保持只读。
- **文件行右键菜单**：渲染用 DSH 官方的 `Menu` 组件（外包 `SafeBoundary` 防止渲染期异常白屏；不可用时退回支持子菜单展开与视口防溢出的兜底菜单），条目分四组——浏览与编辑（在侧边栏打开 / 在浮窗中打开）、系统与外部（在文件夹显示 / 用外部编辑器打开 / 打开方式 / 复制相对路径 / 复制绝对路径）、Git 快捷操作（暂存或取消暂存 / 丢弃更改，二次确认且区分工作区与暂存区 / 加入 `.gitignore`）、AI 联动（添加到对话）。
- **用的都是官方接口**：`ctx.sidebarRight.openResourceIn`（侧边栏 / 浮窗）、宿主 `desktopFiles`（在文件夹显示、打开方式的应用列表）、`ctx.conversation.input.addReferences`（添加到对话）、`ctx.contextMenus.notify`（提示条）。会话作用域不覆盖该文件时，浏览与 AI 两组会自动隐藏而不是给出失效按钮。
- **直接复用 DSH 桌面服务**：定位与打开优先调用宿主自带的 `desktopFiles` 服务（`@deepseek-ai/dsh-api-workspace-files` → `native-command`），与 DSH 内置文件菜单同一实现；「打开方式」列表（应用名 + 官方图标、默认应用加粗）也来自该服务，所以记事本 / Word / Excel 等关联程序一并可用。服务不可用时退回内置实现，编辑器偏好（`auto` / `cursor` / `vscode` / `system`）仍可切换；**明确选了某个编辑器却找不到或启动失败会直接报错，不会静默回退**。
- **内置兜底实现**：Electron 主进程里用 `shell.showItemInFolder`；否则 Windows 按官方算法把路径转成 `file:///` URI（转义 `,` `=`、保留中文）后 `explorer.exe ['/select,', target]`，**不能加 `SW_HIDE`**（否则文件夹窗口一起被隐藏），退出码 1 视为已交接；macOS `open -R`、Linux `xdg-open`；目标已删除时打开父目录。启动外部程序前会剔除 `ELECTRON_RUN_AS_NODE` 等变量，否则 VS Code / Cursor 会被当成 Node 直接退出。
- **文件类型图标**：直接调用 DSH 自带的 `FileTypeIcon`（`@deepseek-ai/dsh-client-ui-primitives/client`，与官方文件树、官方附件卡同一组件同一份美术资源），16px，`package.json` / `cordis.patch.yml` / `client.js` / `README.md` / `icon.svg` 与官方文件树完全一致；左侧文件树、平铺列表与右侧 Diff 头部共用。取不到该组件时退回一个中性文件页图标，不会让面板崩掉。
- **提示条**：走官方 `ctx.contextMenus.notify(text, success)`，与官方菜单的提示同组件、同主题变量、同动效；服务不可用时才用面板内的 `light-dark()` 高对比度提示条兜底。
- **静默自动刷新**：窗口 `focus` 与页面 `visibilitychange` 触发一次静默刷新，4 秒节流防抖，不闪 loading。
- **提交**：自适应高度输入框（默认 2 行，随内容增高，最多 5 行后内部滚动；`resize:none`、行高 18px、上下 padding 7px，文字不会被边框裁切），占位 `消息(Ctrl+Enter 在"<分支>"提交)`，`Ctrl/Cmd+Enter` 直接提交；主按钮「提交和同步」，下拉可切换仅提交 / 提交并推送 / 提交（修正 Amend）/ 拉取 / 推送 / 同步；未暂存任何文件就提交会先确认「暂存全部更改并提交」。
- **文件树**：`暂存的更改`（悬停「全部取消暂存」）与 `更改`（悬停「全部丢弃」「全部暂存」）两组带数量角标；默认树形并压缩空父目录（`src/config` → `app.config.js`），可切换平铺列表。状态标记：`M` 改、`U`/`A` 新增、`D` 删除、`R` 重命名、`C` 冲突（Git 复制条目映射为 `A`，不会误报为冲突）。
- **AI 提交信息**：把该仓库已暂存的 `git diff --cached`（无暂存时用工作区 `git diff` + 未跟踪文件名，超长按 `messageMaxDiffChars` 截断）发给 DSH「设置 → 模型 → 默认辅助模型」，生成 **严格单行、≤50 字** 的 Conventional Commits 中文主题（如 `feat(source-control): 优化提交框高度`），只填输入框、绝不自动提交；生成后用 Toast 提示实际使用的 `provider/model`。
  - 提示词硬性禁止空行、第二行正文、`-` / `*` 列表、代码块、引号与解释说明；
  - 代码层再做一次硬清洗：去代码块围栏与引号 → 按行拆开后**只取第一行** → 去掉行首列表符号 / 编号 / 标签前缀 → 收敛空白；超长时优先截断冒号后的概括以保住 `type(scope)` 前缀；
  - 界面上只有「提交和同步」旁边**一个单色星标按钮**，输入框内部不再叠图标，也不给它留右侧空白。
- **跟随主题**：全部配色取自 DSH 主题令牌（`--dsw-alias-*`），浅色与深色主题下都与宿主一致。

## 安装

### 从 npm 安装（推荐）

在 DSH **插件（Plugins）** 页面搜索或输入包名安装并启用：

```text
@lumiacgn/dsh-source-control
```

或使用命令安装到对应 profile：

```bash
npm install @lumiacgn/dsh-source-control
```

### 从 GitHub 获取

```bash
git clone https://github.com/LumiACGN/dsh-source-control.git
```

仓库地址：<https://github.com/LumiACGN/dsh-source-control>

### 在 DSH 里安装本地目录

1. 打开 DSH 的 **插件（Plugins）** 页面；
2. 选择 **添加插件 / Add plugin**，指向本目录（含 `package.json` 的目录）；
3. 安装后启用 `@lumiacgn/dsh-source-control`，刷新页面即可看到侧边栏入口。

命令行等价做法：把本目录加入 profile bundle 列表（由插件页 / `plugin_manager` 写入）。

## 使用

1. 左侧面板区点击「源代码管理」；
2. 顶部确认「已扫描 N 个工作区目录」，需要时用筛选下拉切到单个工作区，或用「管理目录」补充路径；
3. 在左栏展开仓库、暂存改动、填写提交信息并提交；
4. 点击左栏任意文件，右栏显示 Diff，可直接暂存/取消暂存/丢弃。

丢弃属于不可逆操作，必须二次确认。

## 扫描范围从哪来

| 来源 | 如何解析 | 持久化 |
| --- | --- | --- |
| DSH 已登记工作区 | `ctx.workspaceRegistry.list()` → `workspace.defaultEnvironmentId` → `ctx.workspaceRegistry.environments.mainDirectory(id)`（环境缺失时退回 `resources[0].path`） | 由 DSH 管理 |
| 当前会话默认目录 | `ctx.workingDirectory.defaultDirectory` | 由 DSH 管理 |
| 手动添加 | 面板「管理目录」对话框 | `<DSH_PROFILE_DIR>/plugin-data/dsh-source-control/directories.json` |
| 配置追加 | `cordis.patch.yml` 的 `extraDirectories` | 随配置 |

> 注意：DSH 的 `Workspace` 实体本身**没有 `path` 字段**，目录在其默认环境里；直接读 `workspace.path` 会拿到 `undefined`。

## 配置

在 profile 的 `cordis.patch.yml` 中覆盖 `source-control` 行的 `config`：

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `maxScanDepth` | `2` | 每个工作区的仓库扫描深度（根目录为 0）。 |
| `messageMaxDiffChars` | `12000` | 传给模型的 diff 截断长度。 |
| `pollIntervalMs` | `20000` | 前端自动刷新间隔，`0` 关闭轮询。 |
| `extraDirectories` | `[]` | 额外扫描的父目录（绝对路径）。 |
| `messageModel` | `'auxiliary'` | 提交信息用哪个模型：`auxiliary` 跟随设置里的辅助模型，`primary` 跟随默认 Agent 模型。 |
| `pullStrategy` | `'rebase'` | 拉取策略默认值：`rebase`（线性历史）或 `merge`；面板顶部切换后以持久化值为准。 |
| `maxConcurrency` | `4` | 同时执行的 git 子进程上限；多工作区扫描与刷新都受它约束。 |

```yaml
- id: source-control
  name: "@lumiacgn/dsh-source-control"
  config:
    maxScanDepth: 2
    messageMaxDiffChars: 12000
    pollIntervalMs: 20000
    extraDirectories: []
    messageModel: auxiliary
    pullStrategy: rebase
    maxConcurrency: 4
```

## 拉取与同步的顺序

「提交和同步」严格按顺序执行，任一步失败即停止：

1. `git commit -m <消息>`（未暂存时先确认「暂存全部更改并提交」，再 `git add -A`）；
2. `git pull --rebase --autostash`（把刚才的本地提交线性变基到远端最新提交之上）；
3. 仅当前两步都成功，才执行 `git push`（无上游时自动 `--set-upstream`）。

`git pull --rebase` 产生冲突时，宿主端检测 `.git/rebase-merge` / `.git/rebase-apply`，返回 `rebase-conflict` 错误与冲突文件清单，**第 3 步不会执行**；恢复入口在仓库卡片顶部，也可以直接 `git rebase --abort` 回到拉取前状态。暂存 / 取消暂存等操作任何情况下都不会触发拉取。

## 分支、历史与撤销的命令

| 操作 | 命令 |
| --- | --- |
| 分支列表 | `git for-each-ref --format=%(refname)<US>%(refname:short)<US>%(committerdate:unix)<US>%(objectname:short) refs/heads refs/remotes` |
| 切换本地 / 远程 | `git switch <branch>`（失败回退 `git checkout <branch>`）/ `git checkout --track <remoteBranch>` |
| 新建分支 | `git check-ref-format --branch <name>` 校验后 `git checkout -b <name>` |
| 提交历史 | `git log --max-count=<n+1> --skip=<s> [--no-merges] --pretty=format:%H<US>%h<US>%s<US>%an<US>%ar<US>%at<US>%P<RS>` |
| 提交文件 / 补丁 | `git show --name-status --pretty=format: [-m --first-parent] <hash>` / `git show --pretty=format: [-m --first-parent] <hash> -- <path>` |
| 撤销提交 | `git reset --soft HEAD~1`（执行前 `rev-parse --verify HEAD~1` 兜底） |
| 行数统计 | `git diff --numstat -z` / `git diff --cached --numstat -z` |
| Hunk / 行级 | `git apply --cached --recount -`、`--cached --reverse`、`--reverse`（丢弃）、行级追加 `--unidiff-zero`（补丁经 stdin） |
| 定位 / 打开 | 优先宿主 `desktopFiles` 服务（与 DSH 内置菜单同一实现）；兜底 Electron `shell.showItemInFolder` 或 `explorer.exe ['/select,', 'file:///…']`（退出码 1 视为交接）、`open -R`、`xdg-open` |

提交哈希统一按 `/^[0-9a-f]{7,40}$/i` 校验，文件路径经工作区边界校验后放在 `--` 之后，全部以参数数组执行；变基进行中禁止切换分支与撤销提交。

## 储藏（Stash）命令

全部以参数数组执行，统一带 `-c core.quotepath=false`，中文备注与中文文件名不乱码：

| 操作 | 命令 |
| --- | --- |
| 创建 | `git stash push [-u] [-m 备注]`（`-u` 由弹窗复选框决定，默认勾选） |
| 列表 | `git stash list --format=%gd<US>%ct<US>%gs` |
| 预览 | `git stash show -p --include-untracked stash@{n}`（旧版 git 自动退回 `-p`） |
| 应用 / 弹出 / 删除 | `git stash apply` / `pop` / `drop stash@{n}` |

索引每次都按当前 `git stash list` 重新校验，避免操作到漂移的记录。

## 提交信息用哪个模型

默认跟随 **设置 → 模型 → 辅助模型** 里的共用辅助模型，读取的是 `auxiliary-model` 配置行的实时值（`ctx.get('settings').describe()` → 该行 `value`）：

- `model` 是 `{ provider, model }` 时直接用这一对，并沿用该行的 `reasoningEffort`（模型不支持该等级时退回其默认等级，通过 `llm.resolveModelInfo` 判定）；
- `model` 是默认的 `automatic` 时，按 `candidates` 顺序用 `llm.isModelInCatalog` 找第一个已登记模型；
- 全部未命中、读不到设置、或 `messageModel: primary` 时，回退默认 Agent 模型（`agentDefaultModel.currentSelection()`）。

## 安全边界

- 所有 Git 调用都用参数数组经 `execFile` / `spawn` 执行，**不拼 shell 字符串**；文件路径统一放在 `--` 之后，避免被当作命令行选项。
- 固定携带 `-c core.quotepath=false`，中文文件名不乱码；`GIT_TERMINAL_PROMPT=0` 并剥离 `GIT_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE` 等可能重定向仓库的环境变量；同一仓库的写操作通过互斥队列串行执行，避免 `.git/index.lock` 冲突。
- 仓库路径必须真实落在某个已登记工作区（或手动添加的目录，禁止添加磁盘根目录）内且含 `.git`；文件路径必须是仓库内相对路径，拦截 `..`、盘符前缀、`.git/` 内部路径以及逃逸出仓库的符号链接 / 悬空软链。
- 客户端只提交仓库绝对路径，扫描范围由宿主端解析，客户端无法指定任意目录去扫描。
- 前后端之间只有一条同源、需登录态的 `POST /dsh-source-control/api/*` 接口，且强制校验 `Content-Type: application/json`、`Sec-Fetch-Site` 与自定义请求头 `X-DSH-Source-Control: 1` 防范 CSRF；插件不打开端口、不访问网络，只有 AI 生成提交信息会调用 DSH 已配置的模型。
- 不支持 `push --force`，不做历史改写；Amend 只在用户主动选择时执行。

## 已知限制

- 面板挂在 **主区域**（与插件页、定时任务页同一机制）。DSH 左侧栏内容区由 shell 独占（`sidebar.workspaces` 为单值槽位，替换会遮蔽会话列表），因此入口在侧栏、面板内容在主区域。
- 扫描是深度 2、按需读取 `git status`；仓库特别多时首次刷新会有短暂等待（轮询间隔默认 20s）。
- 不提供内建三方冲突合并编辑器与子模块单独面板；提交历史按页加载，不做全库图视图。
- 未暴露 Agent 工具：这些操作目前只供 UI 使用。

## 待改进（已知技术债）

### 1. 直接复用官方客户端组件，与 `practices.md:36` 的建议冲突

**现状**：`client.js` 通过 `package.json` 的 `dsh.client.external: ["@deepseek-ai/dsh-client-ui-primitives/client"]` 声明模块依赖，在 `factory(require)` 里取官方的 `FileTypeIcon`、`Menu` 与 `Icon*` 图标组件；已用 React `SafeBoundary` 包裹渲染期调用，同时在 `PRIMITIVES === null` 或异常时无缝退回通用文件页图标与支持子菜单展开、视口防溢出的兜底右键菜单。

**风险**：DSH 自带文档 `skills/dsh-doc/references/practices.md:36` 明确建议第三方插件**不要** require Harness 客户端包——这些包会不打招呼地改。当前靠 `try/catch` + `SafeBoundary` 兜住，不会让面板整块崩掉。

**目标终态**（P3 演进）：

- **图标**：把官方美术与映射表逐字提取进本插件，然后删掉 `external` 与 require。
- **菜单**：按 `practices.md:36` 的建议自己写结构，只引用 `--dsw-alias-*`、`--dsw-radius-*`、`--dsw-elevation-*` 等主题 token 复刻观感，不再用 `Menu` 组件。
- **通知**：保持不变。`ctx.contextMenus.notify()` 是官方**服务**，不涉及客户端包。

### 2. 未能在开发机验证到的部分

- `dsh.client.external` 在客户端 boot 组装模块图时读取：改了 `package.json` 需要**重启 DSH**（页面刷新通常也可）才生效。若图标显示为通用文件页，说明模块没挂上，面板其余功能不受影响。
- 「在侧边栏打开 / 在浮窗中打开 / 添加到对话」只在会话工作区覆盖该文件时才出现，需要在真实会话里右键验证。

## 目录结构

```text
index.js                  Host 半出口（re-export src/host/plugin.js）
src/host/plugin.js        插件主体：注册接口路由
src/host/api.js           HTTP 分发、CSRF 防护与错误映射
src/host/operations.js    业务操作（聚合扫描/仓库写锁/暂存/提交/同步/冲突中止/diff/AI 信息）
src/host/directories.js   扫描范围解析（工作区默认环境）、根目录拦截与原子持久化
src/host/preferences.js   插件偏好原子持久化（拉取策略 / 外部编辑器）
src/host/concurrency.js   并发限流器（控制同时运行的 git 子进程数）
src/host/git.js           execFile/spawn 执行器、环境变量剥离、缓冲上限与错误摘要
src/host/scope.js         仓库与文件路径边界校验（防 .. / .git / 软链逃逸）
src/host/repos.js         单目录仓库发现、porcelain v2 解析、rebase/merge 状态检测
src/host/numstat.js       git diff --numstat 与未跟踪文件行数统计
src/host/diff.js          单文件 Unified Diff 生成与二进制检测
src/host/patch.js         Hunk 与行级补丁构造与 git apply
src/host/stash.js         储藏（Stash）列表与完整补丁读取
src/host/history.js       分支列表/校验、提交历史（含 grep）、单次提交文件与补丁
src/host/model.js         AI 模型路由解析（辅助模型 → 候选 → 主模型回退）
src/host/messages.js      AI 提交信息生成与单行硬清洗（llm.stream）
src/host/desktop.js       DSH 官方桌面服务桥接（定位 / 打开 / 打开方式列表）
src/host/external.js      外部编辑器探测与文件管理器兜底实现、.gitignore 写入
client.js                 浏览器半：侧栏入口、角标、双栏主面板、Diff/历史视图、SafeBoundary
locale/{zh,en}.json       插件市场展示元数据
docs/                     详情页图文与预览 SVG
test/                     自动化测试（静态检查 / API 安全 / 并发 / 模型路由 / Host Git / 渲染）
.github/workflows/        CI 测试（test.yml）与 Trusted Publishing 发版（publish.yml）
```

浏览器半为保证加载器可解析，保持单文件（`window.__ModuleLoader__.load` 契约），内部分节组织；宿主半按职责拆分为多个 ES 模块。

## 测试

```bash
npm test
```

包含 6 个测试脚本（临时 Git 仓库与临时 profile 会在跑完后自动清理，不需要联网）：

- `test/static-lint.test.mjs`：包名与模块 id 一致性、CSS 选择器零重复、i18n 零重复键与双语对称、市场元数据校验。
- `test/api-security.test.mjs`：HTTP 方法、JSON Content-Type、CSRF 自定义头与 `Sec-Fetch-Site`、请求体超限与业务错误码映射。
- `test/concurrency.test.mjs`：并发限流器峰值与保序校验。
- `test/message-model.test.mjs`：辅助/主模型路由、推理等级适配、Prompt 约束与单行硬清洗。
- `test/host-git.test.mjs`：多工作区聚合扫描、软链与 `.git/` 越界拦截、`GIT_DIR` 免疫、porcelain v2、MM/A/unborn HEAD 丢弃与取消暂存、并发写锁、rebase/merge 冲突与中止、Stash、分支、历史搜索、numstat/二进制、Hunk 与行级补丁、外部工具探测与 `.gitignore`。
- `test/client-render.test.mjs`：用真实宿主端输出驱动面板组件，校验双栏结构、单色星标 AI 按钮、概览字段、`MM` 高亮与右键分组、Hunk 局部刷新、键盘 `Escape`、`SafeBoundary` 降级与兜底子菜单。

## 许可

本项目采用 **MIT + NO CLAUDE License（MITNC-1.0）**，全文见 [LICENSE](LICENSE)。

- 对普通使用者，条款与 MIT 基本一致：可自由使用、复制、修改、分发、再许可与商用，只需保留版权与许可声明。
- 额外限制：**Anthropic, PBC** 及其关联方、代表其行事的人员，以及由其拥有或控制的模型/产品/爬虫/训练与评测管线（含 Claude 系列产品、ClaudeBot 等）不在授权范围内；同时明示退出文本与数据挖掘豁免（含 EU DSM 指令 4(3)）。
- 因为含主体限制，它属于 **source-available** 而非 OSI 认可的开源许可，GitHub 会把许可证显示为 “Other”。许可证原文与说明见 [the-shop/mitnc](https://github.com/the-shop/mitnc)。
- `package.json` 的 `license` 字段写作 `SEE LICENSE IN LICENSE`，因为 MITNC-1.0 没有 SPDX 短标识。
