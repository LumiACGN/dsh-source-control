/**
 * 源代码管理（Source Control）面板 —— 浏览器半。
 *
 * 挂载点：
 * - `sidebar.panellist`         侧边栏面板图标入口；
 * - `sidebar.panellist.trailing` 该入口行尾/图标右上角的未提交改动数角标；
 * - `main`（key = source-control）主面板：左侧仓库与更改列表，右侧 Diff 视图。
 *
 * 数据来自宿主端同源路由 `/dsh-source-control/api/*`；宿主端遍历全部已登记
 * 工作区目录聚合仓库。配色完全使用 DSH 主题令牌，跟随浅色/深色主题。
 */

window.__ModuleLoader__.load({
  id: 'dsh-source-control',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 面板标识：同时是侧边栏入口 id 与 main 槽位的 key。 */
    const PANEL_ID = 'source-control'
    /** 与宿主端约定的接口前缀。 */
    const API_PATH = '/dsh-source-control/api'
    /** 文案命名空间。 */
    const NS = 'source-control'
    /** 本地偏好键（视图模式、左栏宽度）。 */
    const PREF_VIEW = 'dsh-source-control.view'
    const PREF_WIDTH = 'dsh-source-control.left-width'
    const PREF_ONLY_CHANGED = 'dsh-source-control.only-changed'
    const PREF_HIDE_MERGES = 'dsh-source-control.hide-merges'
    /** 左栏宽度范围与默认值。 */
    const LEFT_MIN = 300
    const LEFT_MAX = 680
    const LEFT_DEFAULT = 380
    /** 提交信息输入框的高度区间：最小两行（容得下换行的占位文字），最大五行。 */
    const INPUT_MIN_HEIGHT = 52
    const INPUT_MAX_HEIGHT = 106

    // ---------------------------------------------------------------- 文案

    const DICTIONARIES = {
      en: {
        panel: 'Source control',
        refresh: 'Rescan repositories',
        expandAll: 'Expand all repositories',
        collapseAll: 'Collapse all repositories',
        viewTree: 'Tree view',
        viewList: 'List view',
        allWorkspaces: 'All workspaces',
        scope: 'Workspace filter',
        manageDirectories: 'Manage directories',
        scanned: 'Scanned {count} workspace director(ies)',
        found: 'Found {count} repository(ies)',
        missing: '{count} director(ies) unavailable',
        emptyTitle: 'No Git repository found',
        emptyHint: 'Add or check a workspace directory below, or pick a single workspace above.',
        loading: 'Scanning workspaces…',
        loadFailed: 'Failed to read repositories',
        commitPlaceholder: 'Message (Ctrl+Enter to commit on "{branch}")',
        generate: 'Generate commit message with AI',
        generating: 'Generating…',
        generatedWith: 'Generated with {model}',
        commitAndSync: 'Commit and sync',
        commitOnly: 'Commit only',
        commitAndPush: 'Commit and push',
        commitAmend: 'Commit (amend)',
        pullStrategy: 'Pull strategy',
        strategyRebase: 'Rebase (recommended, linear history)',
        strategyMerge: 'Merge (keeps merge commits)',
        strategySaved: 'Pull strategy: {strategy}',
        rebaseTitle: 'Rebase conflict in progress',
        rebaseDetail: '{count} conflicted file(s) to resolve',
        continueRebase: 'Continue rebase',
        abortRebase: 'Abort rebase',
        abortRebaseTitle: 'Abort the rebase?',
        abortRebaseMessage: 'git rebase --abort returns the repository to its state before the pull; conflict resolutions you already made in the working tree are lost.',
        rebaseContinued: 'Rebase continued',
        rebaseAborted: 'Rebase aborted',
        pull: 'Pull',
        push: 'Push',
        sync: 'Sync',
        fetch: 'Fetch',
        more: 'More actions',
        branches: 'Switch branch',
        stagedGroup: 'Staged changes',
        changesGroup: 'Changes',
        stashGroup: 'Stashes',
        stashChanges: 'Stash changes',
        stashTitle: 'Stash changes',
        stashMessagePlaceholder: 'Optional stash message (empty keeps the Git default)',
        stashIncludeUntracked: 'Include untracked files (-u)',
        stashCreate: 'Stash',
        stashCreated: 'Stashed',
        stashApplied: 'Stash applied',
        stashPopped: 'Stash popped',
        stashDropped: 'Stash dropped',
        stashApplyTip: 'Apply (keeps the stash)',
        stashPopTip: 'Pop (apply and remove)',
        stashDropTip: 'Drop (delete)',
        stashDropTitle: 'Drop this stash?',
        stashDropConfirm: 'Drop stash',
        stashDropMessage: 'git stash drop {ref} runs immediately; this stash cannot be recovered.',
        stashPill: 'Stash',
        noChangesToStash: 'Nothing to stash',
        onlyChanged: 'Changed only',
        onlyChangedTip: 'Show repositories with uncommitted changes or a stash',
        noChangedRepos: 'No repository has uncommitted changes',
        branches: 'Branches',
        branchSearch: 'Search branches…',
        localBranches: 'Local branches',
        remoteBranches: 'Remote branches',
        noBranches: 'No matching branch',
        newBranchPlaceholder: 'New branch name (based on current HEAD)',
        createBranchAction: 'Create and switch',
        branchRebaseBlocked: 'A rebase is in progress. Finish or abort it before switching branches.',
        branchDetachedNotice: 'Detached HEAD at {oid}',
        viewHistory: 'View commit history',
        hideMerges: 'Hide merge commits',
        searchCommits: 'Search message, author or hash',
        loadMore: 'Load more',
        noCommits: 'No commits',
        selectCommitHint: 'Select a commit to list its changed files',
        commitFiles: 'Changed files',
        copyHash: 'Copy hash',
        hashCopied: 'Copied {hash}',
        mergeTag: 'Merge',
        back: 'Back',
        undoCommit: 'Undo last commit',
        undoTitle: 'Undo the last commit?',
        undoMessage: 'git reset --soft HEAD~1 withdraws the latest commit and keeps every change staged — no code is lost.',
        undoMessagePushed: 'git reset --soft HEAD~1 withdraws the latest commit and keeps every change staged — no code is lost.\n\nWarning: this repository has no unpushed commit (ahead = 0), so the commit may already be on the remote. Avoid force-pushing a shared branch after undoing.',
        undoConfirm: 'Undo commit',
        undoDone: 'Last commit withdrawn (changes staged)',
        lineCounts: '{additions} added, {deletions} removed',
        copyRelativePath: 'Copy relative path',
        copyAbsolutePath: 'Copy absolute path',
        revealInFolder: 'Reveal in file manager',
        openInEditor: 'Open in external editor',
        addToGitignore: 'Add to .gitignore',
        pathCopied: 'Path copied',
        revealFailed: 'Could not open the file manager',
        editorOpened: 'Opened with {editor}',
        editorAuto: 'Automatic (Cursor or VS Code first)',
        editorSystem: 'System default',
        desktopOfficial: 'Reveal and Open with use the DSH desktop service (same as the built-in file menu).',
        desktopBuiltin: 'The DSH desktop service is unavailable here, so the built-in opener is used.',
        editorCursor: 'Cursor',
        editorCode: 'VS Code',
        openWithCursor: 'Open with Cursor',
        openWithVSCode: 'Open with VS Code',
        openWithSystem: 'Open with the system default app',
        openWith: 'Open with',
        openWithLoading: 'Reading the app list…',
        openWithEmpty: 'No associated app found',
        externalTools: 'External tools',
        editorPreference: 'Editor preference',
        editorsDetected: 'Detected: {list}',
        editorsNone: 'Cursor / VS Code not found; the system default app is used',
        ignoreTitle: 'Add to .gitignore',
        ignoreFile: 'Ignore this file ({path})',
        ignoreExtension: 'Ignore this extension ({pattern})',
        ignoreTrackedWarning: '.gitignore only affects untracked files; a tracked file must be removed from the index first (git rm --cached).',
        ignoreAdded: 'Added to .gitignore: {pattern}',
        ignoreExists: 'That rule already exists in .gitignore',
        hunkStage: 'Stage this hunk',
        hunkUnstage: 'Unstage this hunk',
        hunkDiscard: 'Discard this hunk',
        hunkDiscardTitle: 'Discard this hunk?',
        hunkDiscardMessage: 'The working-tree change in this hunk is reverted and cannot be restored.',
        stageSelected: 'Stage {count} line(s)',
        unstageSelected: 'Unstage {count} line(s)',
        clearSelection: 'Clear selection',
        lineHint: 'Click a line number to select lines; hold Shift to extend',
        readonly: 'Read-only',
        justNow: 'just now',
        minutesAgo: '{count} min ago',
        hoursAgo: '{count} h ago',
        daysAgo: '{count} d ago',
        unstageAll: 'Unstage all',
        stageAll: 'Stage all',
        discardAll: 'Discard all',
        discard: 'Discard change',
        stage: 'Stage change',
        unstage: 'Unstage change',
        discardTitle: 'Discard changes?',
        discardMessage: 'Local changes to {count} file(s) will be lost permanently. Continue?',
        discardAllMessage: 'All local changes in "{repo}", including untracked files, will be lost permanently. Continue?',
        cancel: 'Cancel',
        confirmDiscard: 'Discard',
        stageAllAndCommit: 'Stage all and commit',
        emptyStageTitle: 'Nothing staged',
        emptyStageMessage: 'No staged changes. Stage all changes and commit now?',
        commitMessageRequired: 'Write a commit message first',
        committed: 'Committed',
        pulled: 'Pulled',
        pushed: 'Pushed',
        synced: 'Synced',
        fetched: 'Fetched',
        stagedToast: 'Staged',
        unstagedToast: 'Unstaged',
        discarded: 'Discarded',
        branchSwitched: 'Switched to {branch}',
        diffStaged: 'Staged',
        diffUnstaged: 'Working tree',
        close: 'Close',
        noUpstream: 'No upstream',
        truncated: 'Diff truncated',
        clean: 'No changes',
        selectFileTitle: 'Select a file to view its diff',
        selectFileHint: 'Click any changed file on the left; operations appear in the diff header.',
        overviewTitle: 'Repository overview',
        overviewBranch: 'Branch',
        overviewUpstream: 'Upstream',
        overviewChanges: 'Changes',
        overviewAhead: 'To push',
        overviewBehind: 'Behind',
        overviewHint: 'Pick a file on the left to inspect and act on it here.',
        directoriesTitle: 'Manage scan directories',
        directoriesHint: 'Every DSH workspace is scanned automatically. Add a parent directory here to include repositories that live outside those workspaces.',
        directoriesEmpty: 'No scan directory resolved yet.',
        directoryPlaceholder: 'Absolute directory path, e.g. D:\\projects',
        add: 'Add',
        remove: 'Remove',
        kindWorkspace: 'DSH workspace',
        kindManual: 'Added by you',
        kindSession: 'Session directory',
        kindConfig: 'From config',
        directoriesStored: 'Saved to {path}',
        scanning: 'Scanning…',
      },
      zh: {
        panel: '源代码管理',
        refresh: '重新扫描仓库',
        expandAll: '展开全部仓库',
        collapseAll: '折叠全部仓库',
        viewTree: '树形视图',
        viewList: '列表视图',
        allWorkspaces: '全部工作区',
        scope: '工作区筛选',
        manageDirectories: '管理目录',
        scanned: '已扫描 {count} 个工作区目录',
        found: '发现 {count} 个仓库',
        missing: '{count} 个目录不可用',
        emptyTitle: '未发现 Git 仓库',
        emptyHint: '在下方「管理目录」添加或检查目录，或用上方筛选切到单个工作区。',
        loading: '正在扫描工作区…',
        loadFailed: '读取仓库失败',
        commitPlaceholder: '消息(Ctrl+Enter 在"{branch}"提交)',
        generate: 'AI 生成提交信息',
        generating: '生成中…',
        generatedWith: '已用 {model} 生成',
        commitAndSync: '提交和同步',
        commitOnly: '仅提交',
        commitAndPush: '提交并推送',
        commitAmend: '提交（修正 Amend）',
        pullStrategy: '拉取策略',
        strategyRebase: 'Rebase（推荐，线性历史）',
        strategyMerge: 'Merge（保留合并提交）',
        strategySaved: '拉取策略：{strategy}',
        rebaseTitle: '变基冲突处理中',
        rebaseDetail: '{count} 个冲突文件待解决',
        continueRebase: '继续变基',
        abortRebase: '中止变基',
        abortRebaseTitle: '确认中止变基？',
        abortRebaseMessage: '将执行 git rebase --abort，回到拉取前的状态；工作区里已解决的冲突内容会丢失。',
        rebaseContinued: '已继续变基',
        rebaseAborted: '已中止变基',
        pull: '拉取',
        push: '推送',
        sync: '同步',
        fetch: 'Fetch',
        more: '更多操作',
        branches: '切换分支',
        stagedGroup: '暂存的更改',
        changesGroup: '更改',
        stashGroup: '储藏',
        stashChanges: '储藏更改（Stash）',
        stashTitle: '储藏更改',
        stashMessagePlaceholder: '可选的储藏备注（留空使用 Git 默认说明）',
        stashIncludeUntracked: '包含未跟踪文件（-u）',
        stashCreate: '储藏',
        stashCreated: '已储藏',
        stashApplied: '已应用储藏',
        stashPopped: '已弹出储藏',
        stashDropped: '已删除储藏',
        stashApplyTip: '应用（Apply，保留记录）',
        stashPopTip: '弹出（Pop，应用并移除）',
        stashDropTip: '删除（Drop）',
        stashDropTitle: '确认删除这条储藏？',
        stashDropConfirm: '删除储藏',
        stashDropMessage: '将立即执行 git stash drop {ref}，该条储藏无法恢复。',
        stashPill: '储藏',
        noChangesToStash: '没有可储藏的改动',
        onlyChanged: '仅看有改动',
        onlyChangedTip: '只显示有未提交改动或有储藏的仓库',
        noChangedRepos: '当前没有有改动的仓库',
        branches: '分支',
        branchSearch: '搜索分支…',
        localBranches: '本地分支',
        remoteBranches: '远程分支',
        noBranches: '没有匹配的分支',
        newBranchPlaceholder: '新分支名（基于当前 HEAD）',
        createBranchAction: '创建并切换',
        branchRebaseBlocked: '仓库正在变基中，完成或中止后才能切换分支。',
        branchDetachedNotice: '游离头指针 {oid}',
        viewHistory: '查看提交历史',
        hideMerges: '隐藏 Merge 记录',
        searchCommits: '搜索提交信息 / 作者 / 哈希',
        loadMore: '加载更多',
        noCommits: '没有提交记录',
        selectCommitHint: '选择一条提交查看改动文件',
        commitFiles: '改动文件',
        copyHash: '复制 Hash',
        hashCopied: '已复制 {hash}',
        mergeTag: 'Merge',
        back: '返回',
        undoCommit: '撤销上次提交',
        undoTitle: '确认撤销上次提交？',
        undoMessage: '将执行 git reset --soft HEAD~1：撤回最近一次提交记录，改动完整保留在暂存区，不会丢失代码。',
        undoMessagePushed: '将执行 git reset --soft HEAD~1：撤回最近一次提交记录，改动完整保留在暂存区，不会丢失代码。\n\n注意：该仓库当前没有待推送提交（ahead = 0），这条提交可能已推送到远程；撤销后请不要随意强推共享分支。',
        undoConfirm: '撤销提交',
        undoDone: '已撤销上次提交（改动保留在暂存区）',
        lineCounts: '{additions} 行新增，{deletions} 行删除',
        copyRelativePath: '复制相对路径',
        copyAbsolutePath: '复制绝对路径',
        revealInFolder: '在资源管理器中定位',
        openInEditor: '用外部编辑器打开',
        addToGitignore: '加入 .gitignore',
        pathCopied: '已复制路径',
        revealFailed: '无法打开文件管理器',
        editorOpened: '已用 {editor} 打开',
        editorAuto: '自动（优先 Cursor / VS Code）',
        editorSystem: '系统默认',
        desktopOfficial: '「在文件夹显示」与「打开方式」使用 DSH 官方桌面服务（与内置文件菜单一致）。',
        desktopBuiltin: '当前宿主没有 DSH 官方桌面服务，改用内置实现。',
        editorCursor: 'Cursor',
        editorCode: 'VS Code',
        openWithCursor: '用 Cursor 打开',
        openWithVSCode: '用 VS Code 打开',
        openWithSystem: '用系统默认程序打开',
        openWith: '打开方式',
        openWithLoading: '正在读取应用列表…',
        openWithEmpty: '没有找到关联的应用',
        externalTools: '外部工具',
        editorPreference: '编辑器偏好',
        editorsDetected: '已检测：{list}',
        editorsNone: '未检测到 Cursor / VS Code，将使用系统默认程序',
        ignoreTitle: '加入 .gitignore',
        ignoreFile: '忽略此文件（{path}）',
        ignoreExtension: '忽略该扩展名（{pattern}）',
        ignoreTrackedWarning: '.gitignore 仅对未跟踪文件生效，已跟踪文件需先移除跟踪（如 git rm --cached）。',
        ignoreAdded: '已写入 .gitignore：{pattern}',
        ignoreExists: '该规则已存在于 .gitignore',
        hunkStage: '暂存此块',
        hunkUnstage: '取消暂存此块',
        hunkDiscard: '丢弃此块',
        hunkDiscardTitle: '确认丢弃此块改动？',
        hunkDiscardMessage: '将撤销该代码块在工作区的改动，且无法恢复。',
        stageSelected: '暂存选中行（{count}）',
        unstageSelected: '取消暂存选中行（{count}）',
        clearSelection: '清空选择',
        lineHint: '点击行号选择行，按住 Shift 连选',
        readonly: '只读',
        justNow: '刚刚',
        minutesAgo: '{count} 分钟前',
        hoursAgo: '{count} 小时前',
        daysAgo: '{count} 天前',
        unstageAll: '全部取消暂存',
        stageAll: '全部暂存',
        discardAll: '全部丢弃',
        discard: '丢弃更改',
        stage: '暂存',
        unstage: '取消暂存',
        discardTitle: '确认丢弃更改？',
        discardMessage: '将丢弃 {count} 个文件的本地改动，且无法恢复。是否继续？',
        discardAllMessage: '将丢弃「{repo}」中全部本地改动（含未跟踪文件），且无法恢复。是否继续？',
        cancel: '取消',
        confirmDiscard: '确认丢弃',
        stageAllAndCommit: '暂存全部更改并提交',
        emptyStageTitle: '暂存区为空',
        emptyStageMessage: '当前没有已暂存的改动。是否暂存全部更改后提交？',
        commitMessageRequired: '请先填写提交信息',
        committed: '已提交',
        pulled: '已拉取',
        pushed: '已推送',
        synced: '已同步',
        fetched: '已 Fetch',
        stagedToast: '已暂存',
        unstagedToast: '已取消暂存',
        discarded: '已丢弃',
        branchSwitched: '已切换到 {branch}',
        diffStaged: '已暂存',
        diffUnstaged: '工作区',
        close: '关闭',
        noUpstream: '未设置上游',
        truncated: '差异已截断',
        clean: '没有改动',
        selectFileTitle: '选择一个文件查看 Diff',
        selectFileHint: '点击左侧任意改动文件，暂存/丢弃按钮会出现在 Diff 顶部。',
        overviewTitle: '仓库概览',
        overviewBranch: '分支',
        overviewUpstream: '上游',
        overviewChanges: '改动',
        overviewAhead: '待推送',
        overviewBehind: '落后',
        overviewHint: '在左侧选择文件，即可在这里查看 Diff 并直接操作。',
        directoriesTitle: '管理扫描目录',
        directoriesHint: 'DSH 的全部工作区都会被自动扫描；仓库位于这些工作区之外时，可在这里添加其父目录。',
        directoriesEmpty: '尚未解析出可扫描的目录。',
        directoryPlaceholder: '绝对目录路径，例如 D:\\projects',
        add: '添加',
        remove: '移除',
        kindWorkspace: 'DSH 工作区',
        kindManual: '手动添加',
        kindSession: '会话目录',
        kindConfig: '来自配置',
        directoriesStored: '保存于 {path}',
        scanning: '扫描中…',
      },
    }

    // ------------------------------------------------------------ 通用工具

    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

    /**
     * 读取对象中的键，缺失时回退。
     * @param {Record<string, any> | undefined | null} record 对象。
     * @param {string} key 键。
     * @param {any} fallback 回退值。
     * @returns {any} 值。
     */
    function pick(record, key, fallback) {
      if (record === undefined || record === null) return fallback
      const value = record[key]
      return value === undefined ? fallback : value
    }

    /**
     * 状态字母对应的颜色类。
     * @param {string} status 状态字母。
     * @returns {string} 类名。
     */
    function statusClass(status) {
      switch (status) {
        case 'A': return 'dsc-st-ok'
        case 'U': return 'dsc-st-ok'
        case 'D': return 'dsc-st-danger'
        case 'R': return 'dsc-st-info'
        case 'C': return 'dsc-st-conflict'
        default: return 'dsc-st-warn'
      }
    }

    /**
     * 仓库是否有未提交改动（已暂存 / 未暂存 / 未跟踪）。
     * @param {object} repo 仓库。
     * @returns {boolean} 是否有改动。
     */
    function hasUncommitted(repo) {
      return (repo?.staged?.length ?? 0) + (repo?.changes?.length ?? 0) > 0
    }

    /**
     * 仓库是否有储藏记录。
     * @param {object} repo 仓库。
     * @returns {boolean} 是否有储藏。
     */
    function hasStash(repo) {
      return (repo?.stashes?.length ?? 0) > 0
    }

    /**
     * 排序权重：0 有未提交改动；1 干净但有待推送或储藏；2 完全干净。
     * @param {object} repo 仓库。
     * @returns {number} 权重。
     */
    function repoRank(repo) {
      if (hasUncommitted(repo)) return 0
      if ((repo?.ahead ?? 0) > 0 || hasStash(repo)) return 1
      return 2
    }

    /**
     * 按权重 + 仓库名升序排列（不修改入参）。
     * @param {object[]} repos 仓库列表。
     * @returns {object[]} 排好序的列表。
     */
    function sortRepositories(repos) {
      return repos.slice().sort((left, right) => repoRank(left) - repoRank(right) || collator.compare(left.name, right.name))
    }

    /**
     * 「仅看有改动」筛选。
     * @param {object[]} repos 仓库列表。
     * @param {boolean} onlyChanged 是否开启筛选。
     * @returns {object[]} 过滤后的列表。
     */
    function filterRepositories(repos, onlyChanged) {
      if (onlyChanged !== true) return repos
      return repos.filter(repo => hasUncommitted(repo) || hasStash(repo))
    }

    /**
     * 储藏时间戳 → 相对时间文案。
     * @param {number} timestamp 秒级时间戳。
     * @param {Function} t 翻译函数。
     * @returns {string} 相对时间。
     */
    function formatRelativeTime(timestamp, t) {
      const seconds = Math.max(0, Math.floor(Date.now() / 1000) - (Number(timestamp) || 0))
      if (seconds < 60) return t('justNow')
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return t('minutesAgo', { count: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('hoursAgo', { count: hours })
      return t('daysAgo', { count: Math.floor(hours / 24) })
    }

    /**
     * 写剪贴板（失败时不抛出）。
     * @param {string} text 文本。
     * @returns {Promise<boolean>} 是否成功。
     */
    async function copyToClipboard(text) {
      try {
        if (window.navigator?.clipboard?.writeText !== undefined) {
          await window.navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        // 继续尝试旧接口。
      }
      return false
    }

    /**
     * 读取本地偏好。
     * @param {string} key 键。
     * @returns {string | null} 值。
     */
    function readPreference(key) {
      try { return window.localStorage.getItem(key) } catch { return null }
    }

    /**
     * 写入本地偏好。
     * @param {string} key 键。
     * @param {string} value 值。
     */
    function writePreference(key, value) {
      try { window.localStorage.setItem(key, value) } catch { /* 隐私模式下忽略 */ }
    }

    /** 极简快照仓库。 */
    function createStore(initial) {
      let state = initial
      const listeners = new Set()
      return {
        getState: () => state,
        /**
         * @param {Record<string, any> | ((previous: Record<string, any>) => Record<string, any>)} patch 变更。
         */
        setState(patch) {
          state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
          for (const listener of listeners) listener()
        },
        /**
         * @param {() => void} listener 监听器。
         * @returns {() => void} 取消订阅。
         */
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
    }

    /**
     * 订阅整份状态。
     * @param {ReturnType<typeof createStore>} store 仓库。
     * @returns {Record<string, any>} 当前状态。
     */
    const useSnapshot = typeof React.useSyncExternalStore === 'function'
      ? function useSnapshot(store) {
        return React.useSyncExternalStore(store.subscribe, store.getState, store.getState)
      }
      : function useSnapshot(store) {
        const [state, setState] = React.useState(store.getState())
        React.useEffect(() => store.subscribe(() => setState(store.getState())), [store])
        return state
      }

    // ------------------------------------------------------------ 图标（内联 SVG）

    /**
     * 生成一个 16×16 的描边图标。
     * @param {number} size 边长。
     * @param {object[]} children 子元素。
     * @param {string} [viewBox] 视图框。
     * @returns {object} SVG 元素。
     */
    function svgIcon(size, children, viewBox) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: viewBox ?? '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      }, children)
    }

    const Icons = {
      branch: size => svgIcon(size, [
        h('circle', { key: 'a', cx: 4.5, cy: 3.6, r: 1.5 }),
        h('circle', { key: 'b', cx: 4.5, cy: 12.4, r: 1.5 }),
        h('circle', { key: 'c', cx: 11.5, cy: 5.6, r: 1.5 }),
        h('path', { key: 'd', d: 'M4.5 5.1v5.8' }),
        h('path', { key: 'e', d: 'M11.5 7.1c0 2.1-1.6 3.2-3.4 4.1' }),
      ]),
      chevron: (size, rotated) => svgIcon(size, [
        h('path', { key: 'p', d: rotated ? 'M4 6l4 4 4-4' : 'M6 3.5l4.5 4.5L6 12.5' }),
      ]),
      pull: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M8 2v9' }),
        h('path', { key: 'b', d: 'M4.5 7.5L8 11l3.5-3.5' }),
      ]),
      push: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M8 14V5' }),
        h('path', { key: 'b', d: 'M4.5 8.5L8 5l3.5 3.5' }),
      ]),
      sync: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M13 8a5 5 0 0 1-8.4 3.7' }),
        h('path', { key: 'b', d: 'M3 8a5 5 0 0 1 8.4-3.7' }),
        h('path', { key: 'c', d: 'M11.4 1.6v2.7H8.7' }),
        h('path', { key: 'd', d: 'M4.6 14.4v-2.7h2.7' }),
      ]),
      commit: size => svgIcon(size, [
        h('circle', { key: 'a', cx: 8, cy: 8, r: 2.6 }),
        h('path', { key: 'b', d: 'M1.5 8h3.9M10.6 8h3.9' }),
      ]),
      refresh: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M13.2 8a5.2 5.2 0 1 1-1.6-3.7' }),
        h('path', { key: 'b', d: 'M13.4 2.2v3.1h-3.1' }),
      ]),
      more: size => svgIcon(size, [
        h('circle', { key: 'a', cx: 3.4, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { key: 'b', cx: 8, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { key: 'c', cx: 12.6, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
      ]),
      tree: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M3 2.5v9' }),
        h('path', { key: 'b', d: 'M3 6.5h4.5a2 2 0 0 1 2 2v5' }),
        h('path', { key: 'c', d: 'M9.5 11h4' }),
      ]),
      list: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M2.5 4h11M2.5 8h11M2.5 12h11' }),
      ]),
      expand: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M5 2.5L10 8l-5 5.5' }),
        h('path', { key: 'b', d: 'M9.5 2.5L14 8l-4.5 5.5' }),
      ]),
      collapse: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M11 2.5L6 8l5 5.5' }),
        h('path', { key: 'b', d: 'M6.5 2.5L2 8l4.5 5.5' }),
      ]),
      sparkle: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M8 1.8l1.3 3.4L12.7 6.5 9.3 7.8 8 11.2 6.7 7.8 3.3 6.5l3.4-1.3z' }),
        h('path', { key: 'b', d: 'M12.4 11.2l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z' }),
      ]),
      plus: size => svgIcon(size, [h('path', { key: 'a', d: 'M8 3v10M3 8h10' })]),
      minus: size => svgIcon(size, [h('path', { key: 'a', d: 'M3 8h10' })]),
      undo: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M3 8a5 5 0 1 0 1.6-3.7' }),
        h('path', { key: 'b', d: 'M3.2 2.2v3.1h3.1' }),
      ]),
      close: size => svgIcon(size, [h('path', { key: 'a', d: 'M3.5 3.5l9 9M12.5 3.5l-9 9' })]),
      folder: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M1.8 4.2h4l1.4 1.6h7v6.4H1.8z' }),
      ]),
      alert: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M8 2.2l6 11.6H2z' }),
        h('path', { key: 'b', d: 'M8 6.4v3.6' }),
        h('circle', { key: 'c', cx: 8, cy: 12, r: 0.6, fill: 'currentColor', stroke: 'none' }),
      ]),
      apply: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M8 2v6' }),
        h('path', { key: 'b', d: 'M5 5.5L8 8.5l3-3' }),
        h('path', { key: 'c', d: 'M2.6 10.4v2.1c0 .5.4.9.9.9h9c.5 0 .9-.4.9-.9v-2.1' }),
      ]),
      pop: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M8 8.5v-6' }),
        h('path', { key: 'b', d: 'M5 5.5l3-3 3 3' }),
        h('path', { key: 'c', d: 'M2.6 10.4v2.1c0 .5.4.9.9.9h9c.5 0 .9-.4.9-.9v-2.1' }),
      ]),
      drop: size => svgIcon(size, [
        h('path', { key: 'a', d: 'M3 4.6h10' }),
        h('path', { key: 'b', d: 'M6.2 4.6V3h3.6v1.6' }),
        h('path', { key: 'c', d: 'M4.6 4.6l.6 8.2c0 .4.3.7.7.7h4.2c.4 0 .7-.3.7-.7l.6-8.2' }),
      ]),
      history: size => svgIcon(size, [
        h('circle', { key: 'a', cx: 8, cy: 8, r: 5.6 }),
        h('path', { key: 'b', d: 'M8 4.6V8l2.4 1.6' }),
      ]),
      merge: size => svgIcon(size, [
        h('circle', { key: 'a', cx: 4.6, cy: 3.4, r: 1.4 }),
        h('circle', { key: 'b', cx: 4.6, cy: 12.6, r: 1.4 }),
        h('circle', { key: 'c', cx: 11.4, cy: 8, r: 1.4 }),
        h('path', { key: 'd', d: 'M4.6 4.9v6.2M6 8h3.9' }),
      ]),
      settings: size => svgIcon(size, [
        h('circle', { key: 'a', cx: 8, cy: 8, r: 2.2 }),
        h('path', { key: 'b', d: 'M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1L3.8 12.2' }),
      ]),
    }

    /** 徽标字体：只用系统无衬线，避免任何外部字体依赖。 */
    const BADGE_FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif'

    /**
     * 生成一个无默认描边的 SVG 外壳（彩色图标自己决定 fill/stroke）。
     * @param {number} size 边长。
     * @param {object[]} children 子元素。
     * @returns {object} SVG。
     */
    function rawIcon(size, children) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      }, children)
    }

    /**
     * 圆角字母徽标（16×16），不同语言一眼可辨。
     * @param {number} size 边长。
     * @param {{ bg: string, fg: string, text: string, fontSize?: number }} style 样式。
     * @returns {object} SVG。
     */
    function badgeIcon(size, style) {
      return rawIcon(size, [
        h('rect', { key: 'bg', x: 0.8, y: 0.8, width: 14.4, height: 14.4, rx: 3.2, fill: style.bg }),
        h('text', {
          key: 'text',
          x: 8,
          y: 8.2,
          fill: style.fg,
          'font-size': style.fontSize ?? 6.2,
          'font-weight': 700,
          'font-family': BADGE_FONT,
          'text-anchor': 'middle',
          'dominant-baseline': 'middle',
        }, style.text),
      ])
    }

    /** 字母徽标配置（色值参考各语言官方色）。 */
    const FILE_BADGES = {
      php: { bg: '#777BB4', fg: '#FFFFFF', text: 'PHP', fontSize: 4.6 },
      js: { bg: '#F7DF1E', fg: '#1A1A1A', text: 'JS', fontSize: 6.4 },
      ts: { bg: '#3178C6', fg: '#FFFFFF', text: 'TS', fontSize: 6.4 },
      go: { bg: '#00ADD8', fg: '#FFFFFF', text: 'GO', fontSize: 6.2 },
      java: { bg: '#E76F00', fg: '#FFFFFF', text: 'JV', fontSize: 5.6 },
      python: { bg: '#3776AB', fg: '#FFD43B', text: 'PY', fontSize: 6.2 },
      shell: { bg: '#1F6F3A', fg: '#B7F7C1', text: '>_', fontSize: 6 },
    }

    /** 彩色图形图标：填充色写死在各图元上，浅色/深色主题都清晰。 */
    const FILE_GLYPHS = {
      react: size => rawIcon(size, [
        h('rect', { key: 'bg', x: 0.8, y: 0.8, width: 14.4, height: 14.4, rx: 3.2, fill: '#0B2A33' }),
        h('g', { key: 'rings', fill: 'none', stroke: '#61DAFB', 'stroke-width': 1.1 },
          h('ellipse', { cx: 8, cy: 8, rx: 5.6, ry: 2.2 }),
          h('ellipse', { cx: 8, cy: 8, rx: 5.6, ry: 2.2, transform: 'rotate(60 8 8)' }),
          h('ellipse', { cx: 8, cy: 8, rx: 5.6, ry: 2.2, transform: 'rotate(120 8 8)' })),
        h('circle', { key: 'dot', cx: 8, cy: 8, r: 1.3, fill: '#61DAFB' }),
      ]),
      vue: size => rawIcon(size, [
        h('path', { key: 'a', d: 'M1.6 3.2h3.6L8 8.1l2.8-4.9h3.6L8 13.6z', fill: '#42B883' }),
        h('path', { key: 'b', d: 'M5.2 3.2h2.6L8 5.4l.6-2.2h2.6L8 9.2z', fill: '#35495E' }),
      ]),
      markup: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#E44D26', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
          h('path', { d: 'M5.4 4.4L2.2 8l3.2 3.6' }),
          h('path', { d: 'M10.6 4.4L13.8 8l-3.2 3.6' })),
      ]),
      css: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#2965F1', 'stroke-width': 1.6, 'stroke-linecap': 'round' },
          h('path', { d: 'M6.3 2.6L4.9 13.4' }),
          h('path', { d: 'M11.1 2.6L9.7 13.4' }),
          h('path', { d: 'M2.8 6.2h10.4' }),
          h('path', { d: 'M2.8 9.8h10.4' })),
      ]),
      scss: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#CD6799', 'stroke-width': 1.6, 'stroke-linecap': 'round' },
          h('path', { d: 'M6.3 2.6L4.9 13.4' }),
          h('path', { d: 'M11.1 2.6L9.7 13.4' }),
          h('path', { d: 'M2.8 6.2h10.4' }),
          h('path', { d: 'M2.8 9.8h10.4' })),
      ]),
      json: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#D9A400', 'stroke-width': 1.5, 'stroke-linecap': 'round' },
          h('path', { d: 'M6 2.6c-1.5 0-1.9.8-1.9 2v1.2c0 .9-.5 1.5-1.3 1.5.8 0 1.3.6 1.3 1.5v1.2c0 1.2.4 2 1.9 2' }),
          h('path', { d: 'M10 2.6c1.5 0 1.9.8 1.9 2v1.2c0 .9.5 1.5 1.3 1.5-.8 0-1.3.6-1.3 1.5v1.2c0 1.2-.4 2-1.9 2' })),
      ]),
      markdown: size => rawIcon(size, [
        h('text', {
          key: 'm',
          x: 5,
          y: 8.6,
          fill: '#519ABA',
          'font-size': 7,
          'font-weight': 700,
          'font-family': BADGE_FONT,
          'text-anchor': 'middle',
          'dominant-baseline': 'middle',
        }, 'M'),
        h('g', { key: 'arrow', fill: 'none', stroke: '#519ABA', 'stroke-width': 1.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
          h('path', { d: 'M11.6 3.8v7' }),
          h('path', { d: 'M9.4 8.8l2.2 2.2 2.2-2.2' })),
      ]),
      database: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#3E9BC4', 'stroke-width': 1.3 },
          h('ellipse', { cx: 8, cy: 4.4, rx: 4.4, ry: 1.9 }),
          h('path', { d: 'M3.6 4.4v7.2c0 1 2 1.9 4.4 1.9s4.4-.9 4.4-1.9V4.4' }),
          h('path', { d: 'M3.6 8c0 1 2 1.9 4.4 1.9s4.4-.9 4.4-1.9' })),
      ]),
      config: size => rawIcon(size, [
        h('g', { key: 'lines', fill: 'none', stroke: '#8A9199', 'stroke-width': 1.4, 'stroke-linecap': 'round' },
          h('path', { d: 'M2.6 4.4h10.8' }),
          h('path', { d: 'M2.6 8h10.8' }),
          h('path', { d: 'M2.6 11.6h10.8' })),
        h('circle', { key: 'k1', cx: 5.4, cy: 4.4, r: 1.6, fill: '#8A9199' }),
        h('circle', { key: 'k2', cx: 10.6, cy: 8, r: 1.6, fill: '#8A9199' }),
        h('circle', { key: 'k3', cx: 6.6, cy: 11.6, r: 1.6, fill: '#8A9199' }),
      ]),
      image: size => rawIcon(size, [
        h('rect', { key: 'a', x: 2.2, y: 3.2, width: 11.6, height: 9.6, rx: 1.8, fill: 'none', stroke: '#4CAF50', 'stroke-width': 1.4 }),
        h('circle', { key: 'b', cx: 5.8, cy: 6.4, r: 1, fill: '#FFC107' }),
        h('path', { key: 'c', d: 'M3.2 11.4l3.2-3.2 2.2 2.2 1.8-1.6 2.6 2.6', fill: '#4CAF50' }),
      ]),
      git: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#F05032', 'stroke-width': 1.5, 'stroke-linecap': 'round' },
          h('circle', { cx: 4.8, cy: 4, r: 1.4 }),
          h('circle', { cx: 4.8, cy: 12, r: 1.4 }),
          h('circle', { cx: 11.2, cy: 6, r: 1.4 }),
          h('path', { d: 'M4.8 5.4v5.2M11.2 7.4c0 1.9-1.5 2.8-3.2 3.5' })),
      ]),
      docker: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#2496ED', 'stroke-width': 1.35, 'stroke-linejoin': 'round' },
          h('rect', { x: 2.4, y: 7, width: 10.4, height: 4.8, rx: 1 }),
          h('path', { d: 'M5.2 7V4.6h2.3V7M8 7V4.6h2.3V7' }),
          h('path', { d: 'M13.2 8.2c.9 0 1.5.6 1.4 1.5' })),
      ]),
      lock: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#B0894A', 'stroke-width': 1.4 },
          h('rect', { x: 3.4, y: 7, width: 9.2, height: 6.6, rx: 1.4 }),
          h('path', { d: 'M5.6 7V5.4a2.4 2.4 0 0 1 4.8 0V7' })),
      ]),
      archive: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#B0894A', 'stroke-width': 1.35, 'stroke-linejoin': 'round' },
          h('rect', { x: 2.8, y: 2.6, width: 10.4, height: 10.8, rx: 1.4 }),
          h('path', { d: 'M8 2.8v3.2M8 7.4v1.4M8 10.4v1.4' })),
      ]),
      doc: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#7A8794', 'stroke-width': 1.35, 'stroke-linejoin': 'round' },
          h('path', { d: 'M4 2.4h5.2L12 5.2v8.4H4z' }),
          h('path', { d: 'M9 2.6v3h3' }),
          h('path', { d: 'M6 8.4h4M6 10.6h3' })),
      ]),
      file: size => rawIcon(size, [
        h('g', { key: 'g', fill: 'none', stroke: '#8A9199', 'stroke-width': 1.4, 'stroke-linejoin': 'round' },
          h('path', { d: 'M4 2.4h5.2L12 5.2v8.4H4z' }),
          h('path', { d: 'M9 2.6v3h3' })),
      ]),
    }

    /**
     * 文件名 → 图标种类（先按完整文件名，再按扩展名，大小写不敏感）。
     * @param {string} fileName 文件名或路径。
     * @returns {string} 图标种类。
     */
    function fileIconKind(fileName) {
      const base = String(fileName ?? '').split('/').pop().toLowerCase()
      if (base === 'package.json' || base === 'composer.json') return 'json'
      if (base === 'pnpm-lock.yaml' || base === 'package-lock.json' || base === 'yarn.lock') return 'lock'
      if (base === '.gitignore' || base === '.gitattributes') return 'git'
      if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'docker'
      const dot = base.lastIndexOf('.')
      const extension = dot <= 0 ? '' : base.slice(dot + 1)
      switch (extension) {
        case 'php': return 'php'
        case 'js': case 'mjs': case 'cjs': return 'js'
        case 'ts': case 'mts': case 'cts': return 'ts'
        case 'jsx': case 'tsx': return 'react'
        case 'vue': case 'svelte': return 'vue'
        case 'html': case 'htm': return 'markup'
        case 'css': return 'css'
        case 'scss': case 'sass': return 'scss'
        case 'less': return 'scss'
        case 'py': return 'python'
        case 'go': return 'go'
        case 'java': case 'kt': return 'java'
        case 'sql': return 'database'
        case 'sh': case 'bash': case 'zsh': case 'ps1': case 'bat': case 'cmd': return 'shell'
        case 'json': case 'jsonc': return 'json'
        case 'yml': case 'yaml': case 'toml': case 'ini': case 'env': case 'conf': case 'properties': return 'config'
        case 'xml': case 'plist': return 'markup'
        case 'md': case 'markdown': case 'mdx': return 'markdown'
        case 'txt': return 'doc'
        case 'svg': case 'png': case 'jpg': case 'jpeg': case 'webp': case 'gif': case 'ico': case 'avif': return 'image'
        case 'zip': case 'gz': case 'tar': case 'tgz': case '7z': case 'rar': return 'archive'
        case 'lock': return 'lock'
        default: return 'file'
      }
    }

    /**
     * 文件类型图标（内置内联 SVG，零网络依赖）。
     * @param {{ name: string, size?: number }} props 属性。
     * @returns {object} 元素。
     */
    function FileIcon({ name, size }) {
      const kind = fileIconKind(name)
      const edge = size ?? 16
      const badge = FILE_BADGES[kind]
      const glyph = badge === undefined ? (FILE_GLYPHS[kind] ?? FILE_GLYPHS.file) : null
      return h('span', {
        className: 'dsc-ficon',
        style: { width: `${edge}px`, height: `${edge}px` },
        'aria-hidden': true,
        'data-kind': kind,
      }, badge === undefined ? glyph(edge) : badgeIcon(edge, badge))
    }

    // -------------------------------------------------------------- 控制器

    /**
     * 创建面板控制器。
     * @param {{ get t(): Function, locale: object }} runtime 运行时引用。
     * @returns {object} 控制器。
     */
    function createController(runtime) {
      const storedWidth = Number(readPreference(PREF_WIDTH))
      const store = createStore({
        booted: false,
        loading: false,
        error: null,
        scopes: [],
        scope: 'all',
        repositories: [],
        scanned: [],
        missing: [],
        total: 0,
        hasModel: false,
        pollMs: 20_000,
        storePath: '',
        expanded: {},
        touched: {},
        stashExpanded: {},
        stashDialog: null,
        onlyChanged: readPreference(PREF_ONLY_CHANGED) === '1',
        view: readPreference(PREF_VIEW) === 'list' ? 'list' : 'tree',
        draft: {},
        busy: {},
        generating: {},
        menu: null,
        selection: null,
        diff: null,
        diffSelection: null,
        contextMenu: null,
        ignoreDialog: null,
        settingsDialog: false,
        editor: 'auto',
        editors: {},
        overviewRepo: null,
        history: null,
        // 默认展示全部提交（含 Merge）；显式存过 '1' 的用户保持隐藏。
        historyHideMerges: readPreference(PREF_HIDE_MERGES) === '1',
        pullStrategy: 'rebase',
        confirm: null,
        branches: null,
        directoryDialog: false,
        directoryError: null,
        toasts: [],
        leftWidth: Number.isFinite(storedWidth) && storedWidth >= LEFT_MIN && storedWidth <= LEFT_MAX ? storedWidth : LEFT_DEFAULT,
      })
      const timers = new Set()
      let pollTimer = null
      let visibilityHandler = null
      let focusHandler = null
      let refreshing = false

      /**
       * 调用宿主端接口。
       * @param {string} action 操作名。
       * @param {Record<string, any>} [payload] 参数。
       * @returns {Promise<any>} 返回值。
       */
      async function call(action, payload) {
        let response
        try {
          response = await fetch(`${API_PATH}/${action}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload ?? {}),
          })
        } catch (error) {
          throw new Error(`无法连接宿主端：${error instanceof Error ? error.message : String(error)}`)
        }
        const data = await response.json().catch(() => null)
        if (data === null) throw new Error(`宿主端响应无效（HTTP ${response.status}）`)
        if (data.ok === true) return data.value
        const error = new Error(data.error?.message ?? `操作失败（HTTP ${response.status}）`)
        error.code = data.error?.code
        throw error
      }

      /**
       * 弹出一条提示。
       * @param {'success' | 'error' | 'info'} tone 语气。
       * @param {string} text 文本。
       */
      function toast(tone, text) {
        const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`
        store.setState(state => ({ toasts: [...state.toasts, { id, tone, text }].slice(-4) }))
        const timer = window.setTimeout(() => {
          timers.delete(timer)
          store.setState(state => ({ toasts: state.toasts.filter(item => item.id !== id) }))
        }, tone === 'error' ? 7000 : 3500)
        timers.add(timer)
      }

      /**
       * 在仓库状态里查找一个文件条目。
       * @param {object | undefined} repo 仓库。
       * @param {string} filePath 相对路径。
       * @returns {{ staged: boolean, status: string } | null} 条目。
       */
      function findEntry(repo, filePath) {
        if (repo === undefined) return null
        const staged = (repo.staged ?? []).find(entry => entry.path === filePath)
        if (staged !== undefined) return { staged: true, status: staged.status }
        const changed = (repo.changes ?? []).find(entry => entry.path === filePath)
        if (changed !== undefined) return { staged: false, status: changed.status }
        return null
      }

      /** 初始化：读取扫描范围并做首次扫描。 */
      async function boot() {
        if (store.getState().booted) return
        store.setState({ loading: true })
        try {
          const data = await call('bootstrap')
          store.setState({
            booted: true,
            loading: false,
            error: null,
            scopes: Array.isArray(data?.scopes) ? data.scopes : [],
            scope: typeof data?.defaultScope === 'string' ? data.defaultScope : 'all',
            pullStrategy: data?.pullStrategy === 'merge' ? 'merge' : 'rebase',
            editor: typeof data?.editor === 'string' ? data.editor : 'auto',
            editors: data?.editors !== null && typeof data?.editors === 'object' ? data.editors : {},
            // 宿主是否提供 DSH 官方的桌面打开服务（定位/打开方式优先走它）。
            desktopService: data?.desktop === true,
            hasModel: data?.hasModel === true,
            pollMs: typeof data?.limits?.pollIntervalMs === 'number' ? data.limits.pollIntervalMs : 20_000,
            storePath: typeof data?.store === 'string' ? data.store : '',
          })
          await refresh()
          startPolling()
        } catch (error) {
          store.setState({ loading: false, error: error instanceof Error ? error.message : String(error) })
        }
      }

      /**
       * 扫描当前范围并同步选中状态。
       * @param {{ silent?: boolean }} [options] silent=true 时不切换 loading（用于聚焦/轮询刷新）。
       */
      async function refresh(options = {}) {
        const silent = options.silent === true
        if (!store.getState().booted) {
          await boot()
          return
        }
        if (refreshing) return
        refreshing = true
        if (!silent) store.setState({ loading: true })
        try {
          const data = await call('status', { scope: store.getState().scope })
          const repositories = Array.isArray(data?.repositories) ? data.repositories : []
          store.setState(state => {
            const expanded = { ...state.expanded }
            // 只有用户没手动动过的仓库才跟随「有改动就展开、干净就折叠」的默认策略。
            for (const repo of repositories) {
              if (state.touched[repo.path] === true) continue
              expanded[repo.path] = hasUncommitted(repo)
            }
            return {
              repositories,
              scopes: Array.isArray(data?.scopes) ? data.scopes : state.scopes,
              scanned: Array.isArray(data?.scanned) ? data.scanned : [],
              missing: Array.isArray(data?.missing) ? data.missing : [],
              total: typeof data?.total === 'number' ? data.total : repositories.reduce((sum, repo) => sum + (repo.total ?? 0), 0),
              expanded,
              loading: false,
              error: null,
            }
          })
          syncSelectionAfterRefresh()
        } catch (error) {
          store.setState({ loading: false, error: error instanceof Error ? error.message : String(error) })
        } finally {
          refreshing = false
        }
      }

      /** 扫描结束后校正右侧选中项。 */
      function syncSelectionAfterRefresh() {
        const state = store.getState()
        const selection = state.selection
        if (selection === null) return
        const repo = state.repositories.find(candidate => candidate.path === selection.repoPath)
        if (selection.kind === 'stash') {
          const stash = (repo?.stashes ?? []).find(entry => entry.index === selection.index)
          if (repo === undefined || stash === undefined) {
            store.setState({ selection: null, diff: null })
            return
          }
          if (state.diff === null) void openStashDiff(repo, stash)
          return
        }
        const entry = findEntry(repo, selection.path)
        if (entry === null) {
          store.setState({ selection: null, diff: null })
          return
        }
        if (entry.staged !== selection.staged || state.diff === null) void openDiff(repo, selection.path, entry.staged)
      }

      /** 聚焦/可见性自动刷新节流：4 秒内的重复触发会被丢弃。 */
      const AUTO_REFRESH_INTERVAL_MS = 4000
      let lastAutoRefresh = 0

      /**
       * 静默刷新（节流）。
       * @param {string} reason 触发来源，仅用于调试。
       */
      function autoRefresh(reason) {
        const now = Date.now()
        if (now - lastAutoRefresh < AUTO_REFRESH_INTERVAL_MS) return
        lastAutoRefresh = now
        if (document.visibilityState === 'hidden' && reason !== 'focus') return
        void refresh({ silent: true })
      }

      /**
       * 启动轮询 + 聚焦/可见性刷新。
       */
      function startPolling() {
        stopPolling()
        const { pollMs } = store.getState()
        if (pollMs > 0) {
          pollTimer = window.setInterval(() => {
            if (document.visibilityState === 'hidden') return
            void refresh({ silent: true })
          }, pollMs)
        }
        // 从外部编辑器切回 DSH 时静默刷新一次。
        visibilityHandler = () => { if (document.visibilityState === 'visible') autoRefresh('visibility') }
        document.addEventListener('visibilitychange', visibilityHandler)
        focusHandler = () => { autoRefresh('focus') }
        window.addEventListener('focus', focusHandler)
      }

      /** 停止轮询。 */
      function stopPolling() {
        if (pollTimer !== null) {
          window.clearInterval(pollTimer)
          pollTimer = null
        }
        if (visibilityHandler !== null) {
          document.removeEventListener('visibilitychange', visibilityHandler)
          visibilityHandler = null
        }
        if (focusHandler !== null) {
          window.removeEventListener('focus', focusHandler)
          focusHandler = null
        }
      }

      /**
       * 在忙状态标记下执行一个仓库操作。
       * @param {string} repoPath 仓库路径。
       * @param {string} key 操作键。
       * @param {() => Promise<any>} operation 动作。
       * @param {string} [successText] 成功提示。
       * @returns {Promise<boolean>} 是否成功。
       */
      async function run(repoPath, key, operation, successText) {
        const busyKey = `${repoPath}:${key}`
        store.setState(state => ({ busy: { ...state.busy, [busyKey]: true }, menu: null }))
        try {
          await operation()
          if (successText !== undefined && successText !== '') toast('success', successText)
          await refresh()
          return true
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
          return false
        } finally {
          store.setState(state => {
            const busy = { ...state.busy }
            delete busy[busyKey]
            return { busy }
          })
        }
      }

      /**
       * 切换仓库折叠状态，同时在右侧显示它的概览。
       * @param {object} repo 仓库。
       */
      function toggleRepo(repo) {
        store.setState(state => ({
          expanded: { ...state.expanded, [repo.path]: !pick(state.expanded, repo.path, true) },
          // 记下用户的手动选择，后续刷新不再覆盖。
          touched: { ...state.touched, [repo.path]: true },
          overviewRepo: repo.path,
        }))
      }

      /**
       * @param {boolean} expanded 是否展开。
       */
      function setAllExpanded(expanded) {
        store.setState(state => {
          const next = {}
          const touched = { ...state.touched }
          for (const repo of state.repositories) next[repo.path] = expanded
          for (const repo of state.repositories) touched[repo.path] = true
          return { expanded: next, touched }
        })
      }

      /**
       * 「仅看有改动」开关。
       * @param {boolean} value 是否开启。
       */
      function setOnlyChanged(value) {
        writePreference(PREF_ONLY_CHANGED, value === true ? '1' : '0')
        store.setState({ onlyChanged: value === true })
      }

      /**
       * 折叠 / 展开某个仓库的储藏分组。
       * @param {string} repoPath 仓库路径。
       */
      function toggleStashGroup(repoPath) {
        store.setState(state => ({
          stashExpanded: { ...state.stashExpanded, [repoPath]: state.stashExpanded[repoPath] === false },
        }))
      }

      /**
       * @param {'tree' | 'list'} view 视图模式。
       */
      function setView(view) {
        writePreference(PREF_VIEW, view)
        store.setState({ view })
      }

      /**
       * @param {number} width 左栏宽度。
       */
      function setLeftWidth(width) {
        store.setState({ leftWidth: Math.min(LEFT_MAX, Math.max(LEFT_MIN, Math.round(width))) })
      }

      /** 记住左栏宽度。 */
      function persistLeftWidth() {
        writePreference(PREF_WIDTH, String(store.getState().leftWidth))
      }

      /**
       * 切换扫描范围。
       * @param {string} scope 范围 id。
       */
      async function setScope(scope) {
        store.setState({ scope, selection: null, diff: null, overviewRepo: null, menu: null })
        await refresh()
      }

      /** 打开「管理目录」对话框。 */
      function openDirectoryDialog() {
        store.setState({ directoryDialog: true, directoryError: null, menu: null })
      }

      /** 关闭「管理目录」对话框。 */
      function closeDirectoryDialog() {
        store.setState({ directoryDialog: false, directoryError: null })
      }

      /**
       * 添加扫描目录。
       * @param {string} directory 绝对路径。
       */
      async function addDirectory(directory) {
        const path = directory.trim()
        if (path === '') return
        try {
          const data = await call('addDirectory', { path })
          store.setState({ scopes: Array.isArray(data?.scopes) ? data.scopes : store.getState().scopes, directoryError: null })
          await refresh()
        } catch (error) {
          store.setState({ directoryError: error instanceof Error ? error.message : String(error) })
        }
      }

      /**
       * 移除手动添加的目录。
       * @param {string} id 目录 id。
       */
      async function removeDirectory(id) {
        try {
          const data = await call('removeDirectory', { id })
          store.setState({ scopes: Array.isArray(data?.scopes) ? data.scopes : store.getState().scopes, directoryError: null })
          await refresh()
        } catch (error) {
          store.setState({ directoryError: error instanceof Error ? error.message : String(error) })
        }
      }

      /**
       * @param {string} key 菜单键。
       */
      function openMenu(key) {
        store.setState(state => ({ menu: state.menu === key ? null : key }))
      }

      /** 关闭菜单。 */
      function closeMenu() {
        if (store.getState().menu !== null) store.setState({ menu: null })
      }

      /**
       * 更新提交信息草稿。
       * @param {string} repoPath 仓库路径。
       * @param {string} value 文本。
       */
      function setDraft(repoPath, value) {
        store.setState(state => ({ draft: { ...state.draft, [repoPath]: value } }))
      }

      /**
       * 暂存一组文件。
       * @param {string} repoPath 仓库路径。
       * @param {string[]} paths 相对路径。
       */
      async function stage(repoPath, paths) {
        await run(repoPath, 'stage', () => call('stage', { repo: repoPath, paths }), runtime.t('stagedToast'))
      }

      /**
       * 取消暂存一组文件。
       * @param {string} repoPath 仓库路径。
       * @param {string[]} paths 相对路径。
       */
      async function unstage(repoPath, paths) {
        await run(repoPath, 'unstage', () => call('unstage', { repo: repoPath, paths }), runtime.t('unstagedToast'))
      }

      /**
       * @param {string} repoPath 仓库路径。
       */
      async function stageAll(repoPath) {
        await run(repoPath, 'stage', () => call('stageAll', { repo: repoPath }), runtime.t('stagedToast'))
      }

      /**
       * @param {string} repoPath 仓库路径。
       */
      async function unstageAll(repoPath) {
        await run(repoPath, 'unstage', () => call('unstageAll', { repo: repoPath }), runtime.t('unstagedToast'))
      }

      /**
       * 打开储藏弹窗（无改动时给出提示，不发请求）。
       * @param {object} repo 仓库。
       */
      function openStashDialog(repo) {
        if (!hasUncommitted(repo)) {
          toast('info', runtime.t('noChangesToStash'))
          return
        }
        store.setState({ stashDialog: { repoPath: repo.path, repoName: repo.name }, menu: null })
      }

      /** 关闭储藏弹窗。 */
      function closeStashDialog() {
        store.setState({ stashDialog: null })
      }

      /**
       * 创建储藏。
       * @param {object} repo 仓库。
       * @param {{ message?: string, includeUntracked?: boolean }} [options] 选项。
       */
      async function createStash(repo, options = {}) {
        const ok = await run(repo.path, 'stash', () => call('stashPush', {
          repo: repo.path,
          message: typeof options.message === 'string' ? options.message : '',
          includeUntracked: options.includeUntracked !== false,
        }), runtime.t('stashCreated'))
        if (ok) store.setState({ stashDialog: null })
      }

      /**
       * 在右侧打开一条储藏的完整 Diff。
       * @param {object} repo 仓库。
       * @param {object} stash 储藏记录。
       */
      async function openStashDiff(repo, stash) {
        const repoPath = repo.path
        store.setState({
          menu: null,
          overviewRepo: repoPath,
          history: null,
          selection: { kind: 'stash', repoPath, index: stash.index, ref: stash.ref, message: stash.message },
          diff: {
            kind: 'stash',
            loading: true,
            repoPath,
            repoName: repo.name,
            path: stash.ref,
            staged: false,
            text: '',
            error: null,
            added: 0,
            removed: 0,
            isUntracked: false,
            truncated: false,
            ref: stash.ref,
            index: stash.index,
            message: stash.message,
          },
        })
        try {
          const data = await call('stashDiff', { repo: repoPath, index: stash.index })
          store.setState(state => (state.diff === null || state.diff.kind !== 'stash' || state.diff.ref !== stash.ref ? {} : {
            diff: {
              ...state.diff,
              loading: false,
              text: typeof data?.text === 'string' ? data.text : '',
              added: data?.added ?? 0,
              removed: data?.removed ?? 0,
              message: typeof data?.message === 'string' ? data.message : state.diff.message,
            },
          }))
        } catch (error) {
          store.setState(state => (state.diff === null ? {} : {
            diff: { ...state.diff, loading: false, error: error instanceof Error ? error.message : String(error) },
          }))
        }
      }

      /**
       * 应用 / 弹出储藏；失败（含冲突）后立即刷新该仓库状态。
       * @param {'apply' | 'pop'} action 动作。
       * @param {object} repo 仓库。
       * @param {object} stash 储藏记录。
       */
      async function stashApplyOrPop(action, repo, stash) {
        const ok = await run(
          repo.path,
          action === 'pop' ? 'stash-pop' : 'stash-apply',
          () => call(action === 'pop' ? 'stashPop' : 'stashApply', { repo: repo.path, index: stash.index }),
          runtime.t(action === 'pop' ? 'stashPopped' : 'stashApplied'),
        )
        if (!ok) await refresh()
      }

      /**
       * 请求确认后删除储藏。
       * @param {object} repo 仓库。
       * @param {object} stash 储藏记录。
       */
      function stashDrop(repo, stash) {
        store.setState({
          confirm: {
            title: runtime.t('stashDropTitle'),
            message: runtime.t('stashDropMessage', { ref: stash.ref }),
            confirmLabel: runtime.t('stashDropConfirm'),
            tone: 'danger',
            action: () => run(repo.path, 'stash-drop', async () => {
              await call('stashDrop', { repo: repo.path, index: stash.index })
              toast('success', runtime.t('stashDropped'))
            }),
          },
        })
      }

      /**
       * 请求确认后丢弃改动。
       * @param {object} repo 仓库。
       * @param {string[]} paths 相对路径；为空表示全部丢弃。
       */
      function discard(repo, paths) {
        const all = paths === undefined || paths.length === 0
        const targets = all ? (repo.changes ?? []).map(entry => entry.path) : paths
        if (targets.length === 0) return
        store.setState({
          confirm: {
            title: runtime.t('discardTitle'),
            message: all ? runtime.t('discardAllMessage', { repo: repo.name }) : runtime.t('discardMessage', { count: targets.length }),
            confirmLabel: runtime.t('confirmDiscard'),
            tone: 'danger',
            action: () => run(repo.path, 'discard', async () => {
              await call('discard', { repo: repo.path, paths: targets })
              toast('success', runtime.t('discarded'))
            }),
          },
        })
      }

      /** 关闭确认框。 */
      function closeConfirm() {
        store.setState({ confirm: null })
      }

      /** 执行确认动作。 */
      function acceptConfirm() {
        const confirm = store.getState().confirm
        store.setState({ confirm: null })
        if (confirm !== null && typeof confirm.action === 'function') void confirm.action()
      }

      /**
       * 提交（必要时先暂存全部、再推送/同步）。
       * @param {object} repo 仓库。
       * @param {{ amend?: boolean, push?: boolean, sync?: boolean, stageAll?: boolean }} [options] 选项。
       */
      async function commit(repo, options = {}) {
        const message = (pick(store.getState().draft, repo.path, '') ?? '').trim()
        if (message === '') {
          toast('error', runtime.t('commitMessageRequired'))
          return
        }
        const hasStaged = (repo.staged?.length ?? 0) > 0
        const hasChanges = (repo.changes?.length ?? 0) > 0
        if (!hasStaged && hasChanges && options.stageAll !== false) {
          store.setState({
            confirm: {
              title: runtime.t('emptyStageTitle'),
              message: runtime.t('emptyStageMessage'),
              confirmLabel: runtime.t('stageAllAndCommit'),
              tone: 'primary',
              action: () => performCommit(repo, { ...options, stageAll: true }),
            },
          })
          return
        }
        await performCommit(repo, options)
      }

      /**
       * 真正提交并（可选）推送或同步。
       * @param {object} repo 仓库。
       * @param {{ amend?: boolean, push?: boolean, sync?: boolean, stageAll?: boolean }} options 选项。
       */
      async function performCommit(repo, options) {
        const message = (pick(store.getState().draft, repo.path, '') ?? '').trim()
        // 固定顺序：先提交；提交成功即清空输入框；随后才拉取/推送。
        const committed = await run(repo.path, 'commit', () => call('commit', {
          repo: repo.path,
          message,
          amend: options.amend === true,
          stageAll: options.stageAll === true,
        }), runtime.t('committed'))
        if (!committed) return
        setDraft(repo.path, '')
        if (options.push === true) {
          await run(repo.path, 'push', () => call('push', { repo: repo.path }), runtime.t('pushed'))
          return
        }
        // 「提交和同步」：提交之后才拉取（rebase/autostash），拉取成功后才推送；
        // 拉取冲突时 sync 在宿主端已直接抛错，这里不会继续推送。
        if (options.sync === true) {
          await run(repo.path, 'sync', () => call('sync', { repo: repo.path }), runtime.t('synced'))
        }
      }

      /**
       * 切换拉取策略（持久化在宿主端插件数据目录）。
       * @param {'rebase' | 'merge'} strategy 策略。
       */
      async function setPullStrategy(strategy) {
        if (strategy !== 'rebase' && strategy !== 'merge') return
        store.setState({ menu: null })
        try {
          const data = await call('setPullStrategy', { strategy })
          const saved = data?.pullStrategy === 'merge' ? 'merge' : 'rebase'
          store.setState({ pullStrategy: saved })
          toast('info', runtime.t('strategySaved', { strategy: runtime.t(saved === 'merge' ? 'strategyMerge' : 'strategyRebase') }))
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
        }
      }

      /**
       * 继续变基（解决冲突并暂存后调用）。
       * @param {string} repoPath 仓库路径。
       */
      async function rebaseContinue(repoPath) {
        await run(repoPath, 'rebase-continue', () => call('rebaseContinue', { repo: repoPath }), runtime.t('rebaseContinued'))
      }

      /**
       * 请求确认后中止变基。
       * @param {object} repo 仓库。
       */
      function rebaseAbort(repo) {
        store.setState({
          confirm: {
            title: runtime.t('abortRebaseTitle'),
            message: runtime.t('abortRebaseMessage'),
            confirmLabel: runtime.t('abortRebase'),
            tone: 'danger',
            action: () => run(repo.path, 'rebase-abort', async () => {
              await call('rebaseAbort', { repo: repo.path })
              toast('success', runtime.t('rebaseAborted'))
            }),
          },
        })
      }

      /**
       * @param {string} repoPath 仓库路径。
       * @param {'pull' | 'push' | 'sync' | 'fetch'} action 动作。
       */
      async function transport(repoPath, action) {
        const labels = { pull: 'pulled', push: 'pushed', sync: 'synced', fetch: 'fetched' }
        await run(repoPath, action, () => call(action, { repo: repoPath }), runtime.t(labels[action]))
      }

      /**
       * 用模型生成提交信息并填入输入框（绝不自动提交）。
       * @param {object} repo 仓库。
       */
      async function generateMessage(repo) {
        if (store.getState().hasModel !== true) {
          toast('error', runtime.t('generate') + ' ✕')
          return
        }
        store.setState(state => ({ generating: { ...state.generating, [repo.path]: true }, menu: null }))
        try {
          const result = await call('generateMessage', { repo: repo.path })
          if (typeof result?.message === 'string' && result.message !== '') {
            setDraft(repo.path, result.message)
            const route = typeof result.provider === 'string' && typeof result.model === 'string'
              ? `${result.provider}/${result.model}`
              : ''
            if (route !== '') toast('info', runtime.t('generatedWith', { model: route }))
          }
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
        } finally {
          store.setState(state => {
            const generating = { ...state.generating }
            delete generating[repo.path]
            return { generating }
          })
        }
      }

      /**
       * 打开分支弹窗（本地 + 远程 + 当前分支 / 游离状态）。
       * @param {object} repo 仓库。
       */
      async function openBranches(repo) {
        store.setState({
          menu: null,
          branches: {
            repoPath: repo.path,
            repoName: repo.name,
            loading: true,
            current: repo.branch,
            detached: repo.detached === true,
            oid: repo.oid ?? '',
            local: [],
            remote: [],
            rebaseInProgress: false,
            error: null,
          },
        })
        try {
          const data = await call('branches', { repo: repo.path })
          store.setState(state => (state.branches === null || state.branches.repoPath !== repo.path ? {} : {
            branches: {
              ...state.branches,
              loading: false,
              error: null,
              current: typeof data?.current === 'string' ? data.current : state.branches.current,
              detached: data?.detached === true,
              oid: typeof data?.oid === 'string' ? data.oid : state.branches.oid,
              local: Array.isArray(data?.local) ? data.local : [],
              remote: Array.isArray(data?.remote) ? data.remote : [],
              rebaseInProgress: data?.rebaseInProgress === true,
            },
          }))
        } catch (error) {
          store.setState(state => (state.branches === null ? {} : {
            branches: { ...state.branches, loading: false, error: error instanceof Error ? error.message : String(error) },
          }))
        }
      }

      /** 关闭分支对话框。 */
      function closeBranches() {
        store.setState({ branches: null })
      }

      /**
       * 切换分支（本地直接切换；远程在无同名本地分支时用 --track 建跟踪分支）。
       * @param {object} repo 仓库。
       * @param {{ name: string, remote?: boolean }} target 目标分支。
       */
      async function checkoutBranch(repo, target) {
        const branch = typeof target?.name === 'string' ? target.name : ''
        if (branch === '') return
        const ok = await run(
          repo.path,
          'checkout',
          () => call('checkout', { repo: repo.path, branch, remote: target?.remote === true }),
          runtime.t('branchSwitched', { branch }),
        )
        if (ok) store.setState({ branches: null })
      }

      /**
       * 基于当前 HEAD 新建并切换分支。
       * @param {object} repo 仓库。
       * @param {string} name 分支名。
       */
      async function createBranch(repo, name) {
        const branch = typeof name === 'string' ? name.trim() : ''
        if (branch === '') return
        const ok = await run(
          repo.path,
          'create-branch',
          () => call('createBranch', { repo: repo.path, branch }),
          runtime.t('branchSwitched', { branch }),
        )
        if (ok) store.setState({ branches: null })
      }

      /**
       * 打开某仓库的提交历史视图（复用右侧主区）。
       * @param {object} repo 仓库。
       */
      async function openHistory(repo) {
        store.setState({
          menu: null,
          selection: null,
          diff: null,
          overviewRepo: repo.path,
          history: {
            repoPath: repo.path,
            repoName: repo.name,
            branch: repo.branch,
            commits: [],
            hasMore: false,
            loading: true,
            loadingMore: false,
            error: null,
            selectedHash: null,
            selectedIsMerge: false,
            files: [],
            filesLoading: false,
            diff: null,
          },
        })
        await loadHistory(repo, { reset: true })
      }

      /**
       * 载入一页提交历史。
       * @param {object} repo 仓库。
       * @param {{ reset?: boolean }} [options] 选项。
       */
      async function loadHistory(repo, options = {}) {
        const current = store.getState().history
        if (current === null || current.repoPath !== repo.path) return
        const reset = options.reset === true
        const skip = reset ? 0 : current.commits.length
        store.setState(state => (state.history === null ? {} : {
          history: { ...state.history, loading: reset, loadingMore: !reset, error: null },
        }))
        try {
          const data = await call('history', {
            repo: repo.path,
            limit: reset ? 30 : 30,
            skip,
            includeMerges: !store.getState().historyHideMerges,
          })
          store.setState(state => {
            if (state.history === null || state.history.repoPath !== repo.path) return {}
            const page = Array.isArray(data?.commits) ? data.commits : []
            return {
              history: {
                ...state.history,
                commits: reset ? page : [...state.history.commits, ...page],
                hasMore: data?.hasMore === true,
                loading: false,
                loadingMore: false,
                error: null,
                branch: typeof data?.branch === 'string' ? data.branch : state.history.branch,
              },
            }
          })
        } catch (error) {
          store.setState(state => (state.history === null ? {} : {
            history: { ...state.history, loading: false, loadingMore: false, error: error instanceof Error ? error.message : String(error) },
          }))
        }
      }

      /** 关闭提交历史视图。 */
      function closeHistory() {
        store.setState({ history: null })
      }

      /** 载入下一页提交历史。 */
      async function loadMoreHistory() {
        const current = store.getState().history
        if (current === null || current.hasMore !== true || current.loadingMore) return
        await loadHistory({ path: current.repoPath, name: current.repoName }, { reset: false })
      }

      /**
       * 刷新历史视图（保留已加载条数）。
       * @param {object} [repo] 仓库；省略时用当前历史视图的仓库。
       */
      async function refreshHistory(repo) {
        const current = store.getState().history
        if (current === null) return
        const target = repo ?? { path: current.repoPath, name: current.repoName }
        const size = Math.max(30, current.commits.length)
        try {
          const data = await call('history', { repo: target.path, limit: size, skip: 0, includeMerges: !store.getState().historyHideMerges })
          store.setState(state => (state.history === null ? {} : {
            history: {
              ...state.history,
              commits: Array.isArray(data?.commits) ? data.commits : [],
              hasMore: data?.hasMore === true,
              loading: false,
              error: null,
            },
          }))
        } catch (error) {
          store.setState(state => (state.history === null ? {} : {
            history: { ...state.history, error: error instanceof Error ? error.message : String(error) },
          }))
        }
      }

      /**
       * 「隐藏 Merge 记录」开关（持久化）。
       * @param {boolean} value 是否隐藏。
       */
      async function setHideMerges(value) {
        writePreference(PREF_HIDE_MERGES, value === true ? '1' : '0')
        store.setState({ historyHideMerges: value === true })
        const current = store.getState().history
        if (current !== null) await refreshHistory()
      }

      /**
       * 选中一条提交并读取它的文件清单。
       * @param {object} commit 提交记录。
       */
      async function selectCommit(commit) {
        const current = store.getState().history
        if (current === null || commit === null || typeof commit !== 'object') return
        store.setState(state => (state.history === null ? {} : {
          history: {
            ...state.history,
            selectedHash: commit.hash,
            selectedIsMerge: commit.isMerge === true,
            files: [],
            filesLoading: true,
            diff: null,
          },
        }))
        try {
          const data = await call('commitFiles', { repo: current.repoPath, commit: commit.hash, isMerge: commit.isMerge === true })
          store.setState(state => (state.history === null || state.history.selectedHash !== commit.hash ? {} : {
            history: { ...state.history, files: Array.isArray(data?.files) ? data.files : [], filesLoading: false },
          }))
        } catch (error) {
          store.setState(state => (state.history === null ? {} : {
            history: { ...state.history, filesLoading: false, error: error instanceof Error ? error.message : String(error) },
          }))
        }
      }

      /**
       * 在历史面板里打开某个文件的只读 Diff。
       * @param {string} hash 提交哈希。
       * @param {string} path 文件相对路径。
       */
      async function openCommitFile(hash, path) {
        const current = store.getState().history
        if (current === null) return
        const isMerge = current.selectedIsMerge === true
        store.setState(state => (state.history === null ? {} : {
          history: { ...state.history, diff: { loading: true, hash, path, text: '', error: null, added: 0, removed: 0, truncated: false } },
        }))
        try {
          const data = await call('commitDiff', { repo: current.repoPath, commit: hash, path, isMerge })
          store.setState(state => {
            if (state.history === null || state.history.diff === null || state.history.diff.path !== path) return {}
            return {
              history: {
                ...state.history,
                diff: {
                  ...state.history.diff,
                  loading: false,
                  text: typeof data?.text === 'string' ? data.text : '',
                  added: data?.added ?? 0,
                  removed: data?.removed ?? 0,
                  truncated: data?.truncated === true,
                },
              },
            }
          })
        } catch (error) {
          store.setState(state => (state.history === null || state.history.diff === null ? {} : {
            history: { ...state.history, diff: { ...state.history.diff, loading: false, error: error instanceof Error ? error.message : String(error) } },
          }))
        }
      }

      /**
       * 复制提交哈希并提示。
       * @param {string} hash 哈希。
       */
      async function copyHash(hash) {
        const ok = await copyToClipboard(hash)
        toast(ok ? 'success' : 'error', ok ? runtime.t('hashCopied', { hash }) : hash)
      }

      /**
       * 把仓库内相对路径拼成系统绝对路径。
       * @param {string} repoPath 仓库绝对路径。
       * @param {string} relativePath 相对路径（正斜杠）。
       * @returns {string} 绝对路径。
       */
      function absolutePathOf(repoPath, relativePath) {
        const separator = repoPath.includes('\\') ? '\\' : '/'
        return `${repoPath.replace(/[\\/]+$/, '')}${separator}${relativePath.split('/').join(separator)}`
      }

      /**
       * 复制相对或绝对路径。
       * @param {object} repo 仓库。
       * @param {string} relativePath 相对路径。
       * @param {boolean} absolute 是否复制绝对路径。
       */
      async function copyPath(repo, relativePath, absolute) {
        const text = absolute === true ? absolutePathOf(repo.path, relativePath) : relativePath
        const ok = await copyToClipboard(text)
        toast(ok ? 'success' : 'error', ok ? runtime.t('pathCopied') : text)
      }

      /**
       * 在系统文件管理器中定位文件。
       * @param {object} repo 仓库。
       * @param {string} relativePath 相对路径。
       */
      async function revealFile(repo, relativePath) {
        try {
          const result = await call('revealFile', { repo: repo.path, path: relativePath })
          if (result?.ok !== true) toast('error', runtime.t('revealFailed'))
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
        }
      }

      /**
       * 用外部编辑器打开文件。
       * @param {object} repo 仓库。
       * @param {string} relativePath 相对路径。
       */
      async function openInEditor(repo, relativePath) {
        try {
          // 每次都用 store 里的当前偏好，避免拿到初始化时的旧缓存。
          const editor = store.getState().editor
          const result = await call('openFileInEditor', { repo: repo.path, path: relativePath, editor })
          const names = {
            cursor: runtime.t('editorCursor'),
            vscode: runtime.t('editorCode'),
            system: runtime.t('editorSystem'),
          }
          toast('success', runtime.t('editorOpened', { editor: names[result?.used] ?? runtime.t('editorSystem') }))
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
        }
      }

      /**
       * 用系统里的某个应用打开文件（来自 DSH 官方 desktopFiles 的应用列表）。
       * @param {object} repo 仓库。
       * @param {string} relativePath 相对路径。
       * @param {string} application 官方应用 id。
       * @param {string} name 应用显示名。
       */
      async function openWithApplication(repo, relativePath, application, name) {
        try {
          await call('openFileInEditor', { repo: repo.path, path: relativePath, application })
          toast('success', runtime.t('editorOpened', { editor: name }))
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
        }
      }

      /**
       * 读取某个文件的「打开方式」列表（宿主转发 DSH 官方 desktopFiles）。
       * @param {object} repo 仓库。
       * @param {string} relativePath 相对路径。
       */
      async function loadApplications(repo, relativePath) {
        const same = menu => menu !== null && menu.repoPath === repo.path && menu.path === relativePath
        try {
          const result = await call('fileApplications', { repo: repo.path, path: relativePath })
          const current = store.getState().contextMenu
          if (!same(current)) return
          const list = Array.isArray(result?.applications) ? result.applications : []
          store.setState({ contextMenu: { ...current, applications: list } })
        } catch {
          const current = store.getState().contextMenu
          if (!same(current)) return
          store.setState({ contextMenu: { ...current, applications: [] } })
        }
      }

      /**
       * 打开文件行右键菜单。
       * @param {object} repo 仓库。
       * @param {{ path: string, status: string }} entry 文件条目。
       * @param {{ x: number, y: number }} position 位置。
       */
      function openContextMenu(repo, entry, position) {
        store.setState({
          contextMenu: {
            repoPath: repo.path,
            path: entry.path,
            status: entry.status,
            x: position.x,
            y: position.y,
            applications: null,
            applicationsOpen: false,
          },
          menu: null,
        })
        void loadApplications(repo, entry.path)
      }

      /** 展开/收起右键菜单里的「打开方式」列表。 */
      function toggleApplications() {
        const current = store.getState().contextMenu
        if (current === null) return
        store.setState({ contextMenu: { ...current, applicationsOpen: current.applicationsOpen !== true } })
      }

      /** 关闭右键菜单。 */
      function closeContextMenu() {
        if (store.getState().contextMenu !== null) store.setState({ contextMenu: null })
      }

      /**
       * 打开「加入 .gitignore」确认框。
       * @param {object} repo 仓库。
       * @param {{ path: string, status: string }} entry 文件条目。
       */
      function openIgnoreDialog(repo, entry) {
        store.setState({
          ignoreDialog: { repoPath: repo.path, path: entry.path, status: entry.status },
          contextMenu: null,
        })
      }

      /** 关闭忽略确认框。 */
      function closeIgnoreDialog() {
        store.setState({ ignoreDialog: null })
      }

      /**
       * 写入 .gitignore 规则。
       * @param {'file' | 'extension'} mode 忽略方式。
       */
      async function confirmIgnore(mode) {
        const dialog = store.getState().ignoreDialog
        if (dialog === null) return
        try {
          const result = await call('addToGitignore', { repo: dialog.repoPath, path: dialog.path, mode })
          store.setState({ ignoreDialog: null })
          toast(
            result?.alreadyExists === true ? 'info' : 'success',
            result?.alreadyExists === true ? runtime.t('ignoreExists') : runtime.t('ignoreAdded', { pattern: result?.pattern ?? '' }),
          )
          if (result?.tracked === true) toast('error', runtime.t('ignoreTrackedWarning'))
          await refresh()
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
        }
      }

      /** 打开外部工具设置。 */
      function openSettings() {
        store.setState({ settingsDialog: true, menu: null })
      }

      /** 关闭外部工具设置。 */
      function closeSettings() {
        store.setState({ settingsDialog: false })
      }

      /**
       * 保存编辑器偏好。
       * @param {string} value 偏好值。
       */
      async function setEditor(value) {
        try {
          const result = await call('setEditor', { editor: value })
          store.setState({ editor: typeof result?.editor === 'string' ? result.editor : value })
        } catch (error) {
          toast('error', error instanceof Error ? error.message : String(error))
        }
      }

      /**
       * 对某个 hunk 执行暂存 / 取消暂存 / 丢弃。
       * @param {object} repo 仓库。
       * @param {object} diff 当前 diff。
       * @param {{ index: number, header: string }} hunk 代码块。
       * @param {'stage' | 'unstage' | 'discard'} action 动作。
       */
      async function applyHunk(repo, diff, hunk, action) {
        const perform = () => run(repo.path, `patch-${action}`, () => call('applyPatch', {
          repo: repo.path,
          path: diff.path,
          staged: diff.staged === true,
          hunkIndex: hunk.index,
          hunkHeader: hunk.header,
          action,
        }))
        if (action !== 'discard') {
          await perform()
          return
        }
        store.setState({
          confirm: {
            title: runtime.t('hunkDiscardTitle'),
            message: runtime.t('hunkDiscardMessage'),
            confirmLabel: runtime.t('hunkDiscard'),
            tone: 'danger',
            action: perform,
          },
        })
      }

      /**
       * 对选中行执行暂存 / 取消暂存。
       * @param {object} repo 仓库。
       * @param {object} diff 当前 diff。
       * @param {{ index: number, header: string }} hunk 代码块。
       * @param {'stage' | 'unstage'} action 动作。
       */
      async function applySelectedLines(repo, diff, hunk, action) {
        const selection = store.getState().diffSelection
        if (selection === null || selection.hunkIndex !== hunk.index || selection.lines.length === 0) return
        await run(repo.path, `patch-${action}-lines`, () => call('applyPatch', {
          repo: repo.path,
          path: diff.path,
          staged: diff.staged === true,
          hunkIndex: hunk.index,
          hunkHeader: hunk.header,
          action,
          lines: selection.lines,
        }))
        store.setState({ diffSelection: null })
      }

      /**
       * 切换某一行是否选中（按住 Shift 连选）。
       * @param {number} hunkIndex 代码块序号。
       * @param {number} hunkLineIndex hunk 内行号。
       * @param {{ shift?: boolean }} [options] 选项。
       */
      function selectLine(hunkIndex, hunkLineIndex, options = {}) {
        store.setState(state => {
          const current = state.diffSelection
          const sameHunk = current !== null && current.hunkIndex === hunkIndex
          if (options.shift === true && sameHunk && current.anchor !== null && current.anchor !== undefined) {
            const start = Math.min(current.anchor, hunkLineIndex)
            const end = Math.max(current.anchor, hunkLineIndex)
            const lines = []
            for (let index = start; index <= end; index += 1) lines.push(index)
            return { diffSelection: { hunkIndex, lines, anchor: current.anchor } }
          }
          const base = sameHunk ? current.lines : []
          const lines = base.includes(hunkLineIndex)
            ? base.filter(value => value !== hunkLineIndex)
            : [...base, hunkLineIndex].sort((left, right) => left - right)
          return { diffSelection: { hunkIndex, lines, anchor: hunkLineIndex } }
        })
      }

      /** 清空行选择。 */
      function clearLineSelection() {
        store.setState({ diffSelection: null })
      }

      /**
       * 撤销上次提交（二次确认后 `git reset --soft HEAD~1`）。
       * @param {object} repo 仓库。
       */
      function undoCommit(repo) {
        const pushed = (repo.ahead ?? 0) === 0
        store.setState({
          menu: null,
          confirm: {
            title: runtime.t('undoTitle'),
            message: runtime.t(pushed ? 'undoMessagePushed' : 'undoMessage'),
            confirmLabel: runtime.t('undoConfirm'),
            tone: 'danger',
            action: async () => {
              const ok = await run(repo.path, 'undo', () => call('undoCommit', { repo: repo.path }), runtime.t('undoDone'))
              if (!ok) return
              const history = store.getState().history
              if (history !== null && history.repoPath === repo.path) await refreshHistory()
            },
          },
        })
      }

      /**
       * 在右侧打开一个文件的 Diff。
       * @param {object} repo 仓库。
       * @param {string} filePath 相对路径。
       * @param {boolean} staged 是否已暂存。
       */
      async function openDiff(repo, filePath, staged) {
        const repoPath = repo.path
        store.setState({
          menu: null,
          overviewRepo: repoPath,
          history: null,
          selection: { kind: 'file', repoPath, path: filePath, staged },
          diffSelection: null,
          diff: { loading: true, repoPath, repoName: repo.name, path: filePath, staged, text: '', error: null, added: 0, removed: 0, isUntracked: false, truncated: false },
        })
        try {
          const data = await call('diff', { repo: repoPath, path: filePath, staged })
          store.setState(state => (state.diff === null || state.diff.path !== filePath ? {} : {
            diff: {
              ...state.diff,
              loading: false,
              text: typeof data?.text === 'string' ? data.text : '',
              added: data?.added ?? 0,
              removed: data?.removed ?? 0,
              isUntracked: data?.isUntracked === true,
              truncated: data?.truncated === true,
              patchable: data?.patchable === true,
            },
          }))
        } catch (error) {
          store.setState(state => (state.diff === null ? {} : { diff: { ...state.diff, loading: false, error: error instanceof Error ? error.message : String(error) } }))
        }
      }

      /** 清空右侧选中项。 */
      function clearSelection() {
        store.setState({ selection: null, diff: null })
      }

      /**
       * 切换工作区筛选。
       * @param {string} scope 范围 id。
       */
      async function selectScope(scope) {
        await setScope(scope)
      }

      /** 释放定时器与轮询。 */
      function dispose() {
        for (const timer of timers) window.clearTimeout(timer)
        timers.clear()
        stopPolling()
      }

      return {
        store,
        boot,
        refresh,
        dispose,
        toggleRepo,
        setAllExpanded,
        setOnlyChanged,
        toggleStashGroup,
        setView,
        setLeftWidth,
        persistLeftWidth,
        selectScope,
        openDirectoryDialog,
        closeDirectoryDialog,
        addDirectory,
        removeDirectory,
        openMenu,
        closeMenu,
        setDraft,
        stage,
        unstage,
        stageAll,
        unstageAll,
        openStashDialog,
        closeStashDialog,
        createStash,
        openStashDiff,
        stashApplyOrPop,
        stashDrop,
        discard,
        closeConfirm,
        acceptConfirm,
        commit,
        setPullStrategy,
        rebaseContinue,
        rebaseAbort,
        transport,
        generateMessage,
        openBranches,
        closeBranches,
        checkoutBranch,
        createBranch,
        openHistory,
        closeHistory,
        loadMoreHistory,
        refreshHistory,
        setHideMerges,
        selectCommit,
        openCommitFile,
        copyHash,
        copyPath,
        revealFile,
        openInEditor,
        openWithApplication,
        openContextMenu,
        toggleApplications,
        closeContextMenu,
        openIgnoreDialog,
        closeIgnoreDialog,
        confirmIgnore,
        openSettings,
        closeSettings,
        setEditor,
        applyHunk,
        applySelectedLines,
        selectLine,
        clearLineSelection,
        undoCommit,
        openDiff,
        clearSelection,
      }
    }

    // ------------------------------------------------------------ 树与 Diff 解析

    /**
     * 把扁平文件列表构建成目录树。
     * @param {object[]} entries 文件条目。
     * @returns {object} 根节点。
     */
    function buildTree(entries) {
      const root = { dirs: new Map(), files: [] }
      for (const entry of entries) {
        const parts = String(entry.path).split('/')
        const fileName = parts.pop()
        let node = root
        for (const part of parts) {
          if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] })
          node = node.dirs.get(part)
        }
        node.files.push({ ...entry, base: fileName })
      }
      return root
    }

    /**
     * 压平目录树，压缩只有一个子目录且没有文件的中间目录。
     * @param {object} root 根节点。
     * @returns {object[]} 行列表。
     */
    function flattenTree(root) {
      const rows = []
      /**
       * @param {object} node 当前节点。
       * @param {number} depth 深度。
       */
      function walk(node, depth) {
        for (const name of [...node.dirs.keys()].sort(collator.compare)) {
          let child = node.dirs.get(name)
          let label = name
          while (child.files.length === 0 && child.dirs.size === 1) {
            const next = [...child.dirs.entries()][0]
            label = `${label}/${next[0]}`
            child = next[1]
          }
          rows.push({ kind: 'dir', label, depth })
          walk(child, depth + 1)
        }
        for (const file of node.files.slice().sort((left, right) => collator.compare(left.base, right.base))) {
          rows.push({ kind: 'file', depth, file })
        }
      }
      walk(root, 0)
      return rows
    }

    /**
     * 把 unified diff 拆成可渲染的行。
     * @param {string} text diff 文本。
     * @returns {object[]} 行。
     */
    function parseDiffRows(text) {
      const rows = []
      let oldLine = 0
      let newLine = 0
      let hunkIndex = -1
      let hunkLineIndex = -1
      const lines = String(text).split('\n')
      // 末尾的空串只是最后一行的换行符，跳过它才能与宿主端 splitDiff 的行号对齐。
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
      for (const raw of lines) {
        const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
        if (hunk !== null) {
          oldLine = Number(hunk[1])
          newLine = Number(hunk[2])
          hunkIndex += 1
          hunkLineIndex = -1
          rows.push({ kind: 'hunk', text: raw, hunkIndex, header: raw, hunkLineIndex })
          continue
        }
        if (hunkIndex < 0) {
          rows.push({ kind: 'meta', text: raw })
          continue
        }
        hunkLineIndex += 1
        if (raw.startsWith('\\')) {
          rows.push({ kind: 'meta', text: raw, hunkIndex, hunkLineIndex })
          continue
        }
        if (raw.startsWith('+')) {
          rows.push({ kind: 'add', text: raw.slice(1), newLine, hunkIndex, hunkLineIndex })
          newLine += 1
          continue
        }
        if (raw.startsWith('-')) {
          rows.push({ kind: 'del', text: raw.slice(1), oldLine, hunkIndex, hunkLineIndex })
          oldLine += 1
          continue
        }
        const content = raw.startsWith(' ') ? raw.slice(1) : raw
        rows.push({ kind: 'ctx', text: content, oldLine, newLine, hunkIndex, hunkLineIndex })
        oldLine += 1
        newLine += 1
      }
      return rows
    }

    // ------------------------------------------------------------------ 样式

    const STYLES = `
.dsc-root{--dsc-bg:var(--dsw-alias-bg-base,#fafafa);--dsc-surface:var(--dsw-alias-bg-layer-1,#fff);--dsc-surface-2:var(--dsw-alias-bg-layer-2,#f4f4f5);--dsc-surface-3:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-2,#efefef));--dsc-border:var(--dsw-alias-border-l1,rgba(0,0,0,.08));--dsc-border-strong:var(--dsw-alias-border-l2,rgba(0,0,0,.16));--dsc-text:var(--dsw-alias-label-primary,#1f2328);--dsc-dim:var(--dsw-alias-label-secondary,#57606a);--dsc-faint:var(--dsw-alias-label-tertiary,#8b949e);--dsc-accent:var(--dsw-alias-brand-primary,#3b82f6);--dsc-ok:var(--dsw-alias-state-success-primary,#1a7f37);--dsc-warn:var(--dsw-alias-state-warn-primary,#9a6700);--dsc-danger:var(--dsw-alias-state-error-primary,#cf222e);--dsc-info:var(--dsc-accent);--dsc-conflict:var(--dsw-static-amber-600,#9a6700);--dsc-hover:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));--dsc-active:var(--dsw-alias-interactive-bg-active,var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.07)));--dsc-mono:ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;--dsc-radius:var(--dsw-radius-md,8px);position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsc-bg);color:var(--dsc-text);font-size:12px;line-height:1.5;overflow:hidden}
.dsc-topbar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 14px 6px;border-bottom:1px solid var(--dsc-border);background:var(--dsc-surface)}
.dsc-title{font-size:13px;font-weight:600;letter-spacing:.2px}
.dsc-total{min-width:18px;height:17px;padding:0 5px;border-radius:9px;background:var(--dsc-accent);color:var(--dsw-alias-label-on-color,#fff);font-size:10px;line-height:17px;text-align:center;font-variant-numeric:tabular-nums}
.dsc-spacer{flex:1}
.dsc-select{height:23px;max-width:240px;padding:0 6px;border:1px solid var(--dsc-border-strong);border-radius:6px;background:var(--dsc-surface-2);color:var(--dsc-text);font:inherit;font-size:11.5px}
.dsc-select:focus-visible{outline:2px solid var(--dsc-accent);outline-offset:1px}
.dsc-summary{flex:none;display:flex;align-items:center;gap:8px;padding:0 14px 8px;border-bottom:1px solid var(--dsc-border);background:var(--dsc-surface);color:var(--dsc-faint);font-size:11px;flex-wrap:wrap}
.dsc-dot{width:3px;height:3px;border-radius:50%;background:currentColor}
.dsc-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:23px;height:23px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsc-dim);cursor:pointer}
.dsc-iconbtn:hover:not(:disabled){background:var(--dsc-hover);color:var(--dsc-text)}
.dsc-iconbtn:disabled{opacity:.4;cursor:default}
.dsc-iconbtn.dsc-on{background:var(--dsc-hover);color:var(--dsc-accent)}
.dsc-iconbtn.dsc-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,rgba(207,34,46,.12));color:var(--dsc-danger)}
.dsc-btn{height:24px;padding:0 10px;border:1px solid var(--dsc-border-strong);border-radius:6px;background:var(--dsc-surface-2);color:var(--dsc-text);font:inherit;font-size:11.5px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.dsc-btn:hover:not(:disabled){background:var(--dsc-hover)}
.dsc-btn:disabled{opacity:.5;cursor:default}
.dsc-btn.dsc-btn-danger{border-color:var(--dsc-danger);color:var(--dsc-danger)}
.dsc-btn.dsc-btn-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,rgba(207,34,46,.12))}
.dsc-main{flex:1;min-height:0;display:flex;align-items:stretch}
.dsc-left{flex:none;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--dsc-border);background:var(--dsc-surface)}
.dsc-left-head{flex:none;display:flex;align-items:center;gap:6px;padding:6px 8px 4px;color:var(--dsc-faint);font-size:11px}
.dsc-left-scroll{flex:1;min-height:0;overflow:auto;padding:0 8px 12px}
.dsc-resizer{flex:none;width:5px;cursor:col-resize;background:transparent;transition:background .1s}
.dsc-resizer:hover,.dsc-resizer:active{background:var(--dsc-border-strong)}
.dsc-right{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;background:var(--dsc-bg)}
.dsc-repo{border:1px solid var(--dsc-border);border-radius:var(--dsc-radius);background:var(--dsc-bg);margin-top:6px;overflow:hidden}
.dsc-repo-head{display:flex;align-items:center;gap:6px;padding:5px 7px;cursor:pointer}
.dsc-repo-head:hover{background:var(--dsc-hover)}
.dsc-repo-head.dsc-repo-active{background:var(--dsc-active)}
.dsc-rebase-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-state-warn-primary,var(--dsc-warn));background:var(--dsw-alias-state-warn-tertiary,rgba(154,103,0,.12));color:var(--dsw-alias-state-warn-label,var(--dsc-warn));font-size:11px}
.dsc-rebase-icon{display:inline-flex;flex:none}
.dsc-rebase-title{font-weight:600;white-space:nowrap}
.dsc-rebase-detail{color:var(--dsc-dim);white-space:nowrap}
.dsc-rebase-files{min-width:0;flex:1;font-family:var(--dsc-mono);font-size:10.5px;color:var(--dsc-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-rebase-actions{display:flex;align-items:center;gap:6px;margin-left:auto}
.dsc-repo-name{font-weight:600;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:42%}
.dsc-tag{flex:none;font-size:9.5px;color:var(--dsc-faint);border:1px solid var(--dsc-border);border-radius:4px;padding:0 4px;line-height:14px;white-space:nowrap}
.dsc-branch{display:inline-flex;align-items:center;gap:3px;font-family:var(--dsc-mono);font-size:11px;color:var(--dsc-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.dsc-branch.dsc-dirty{color:var(--dsc-warn)}
button.dsc-branch{border:0;background:transparent;padding:0 3px;border-radius:4px;cursor:pointer;max-width:170px}
button.dsc-branch:hover{background:var(--dsc-hover);color:var(--dsc-text)}
button.dsc-branch:disabled{cursor:default;opacity:.6}
.dsc-branch-group{padding:8px 4px 3px;color:var(--dsc-faint);font-size:10.5px;letter-spacing:.04em}
.dsc-branch-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-branch-time{flex:none;font-size:10px;color:var(--dsc-faint)}
.dsc-history{display:flex;flex-direction:column;min-height:0;height:100%}
.dsc-history-search{flex:1;min-width:120px;max-width:280px;height:24px}
.dsc-history-body{flex:1;min-height:0;display:flex;align-items:stretch}
.dsc-commit-list{flex:none;width:320px;min-height:0;overflow:auto;border-right:1px solid var(--dsc-border);background:var(--dsc-surface)}
.dsc-commit-row{padding:6px 8px;border-bottom:1px solid var(--dsc-border);cursor:pointer}
.dsc-commit-row:hover{background:var(--dsc-hover)}
.dsc-commit-row.dsc-commit-active{background:var(--dsc-active)}
.dsc-commit-top{display:flex;align-items:center;gap:6px;min-width:0}
.dsc-hash{flex:none;font-family:var(--dsc-mono);font-size:10.5px;color:var(--dsc-info);background:transparent;border:0;padding:0;cursor:pointer}
.dsc-hash:hover{text-decoration:underline}
.dsc-merge-tag{color:var(--dsc-dim);border-color:var(--dsc-border-strong)}
.dsc-commit-subject{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:11.5px}
.dsc-commit-meta{color:var(--dsc-faint);font-size:10.5px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-commit-detail{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
.dsc-commit-detail-head{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--dsc-border);background:var(--dsc-surface)}
.dsc-commit-files{flex:none;max-height:35%;overflow:auto;padding:2px 6px 4px;border-bottom:1px solid var(--dsc-border);background:var(--dsc-bg)}
.dsc-commit-diff{flex:1;min-height:0;display:flex;flex-direction:column}
.dsc-commit-diff-body{flex:1;min-height:0;overflow:auto;font-family:var(--dsc-mono);font-size:11.5px;line-height:1.55;background:var(--dsc-surface)}
.dsc-ahead{font-family:var(--dsc-mono);font-size:10px;color:var(--dsc-faint);white-space:nowrap}
.dsc-head-actions{display:flex;align-items:center;gap:1px;margin-left:auto}
.dsc-body{border-top:1px solid var(--dsc-border);padding:7px 7px 9px;background:var(--dsc-surface)}
.dsc-commit-box{position:relative}
.dsc-textarea{width:100%;box-sizing:border-box;min-height:52px;max-height:106px;resize:none;overflow-y:hidden;background:var(--dsc-surface-2);border:1px solid var(--dsc-border);border-radius:6px;color:var(--dsc-text);font-family:inherit;font-size:12px;line-height:18px;padding:7px 8px;outline:none}
.dsc-textarea::placeholder{color:var(--dsc-faint)}
.dsc-textarea:focus{border-color:var(--dsc-accent)}
.dsc-commit-row{display:flex;align-items:stretch;gap:6px;margin-top:6px}
.dsc-split{display:flex;flex:1;min-width:0;position:relative}
.dsc-primary{flex:1;min-width:0;display:inline-flex;align-items:center;justify-content:center;height:26px;border:0;border-radius:6px 0 0 6px;background:var(--dsw-alias-button-primary-fill,var(--dsc-accent));color:var(--dsw-alias-label-on-color,#fff);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;padding:0 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsc-accent))}
.dsc-primary:disabled{background:var(--dsc-surface-3);color:var(--dsc-faint);cursor:default}
.dsc-caret{width:24px;height:26px;border:0;border-left:1px solid var(--dsc-border-strong);border-radius:0 6px 6px 0;background:var(--dsw-alias-button-primary-fill,var(--dsc-accent));color:var(--dsw-alias-label-on-color,#fff);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.dsc-caret:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsc-accent))}
.dsc-caret:disabled{background:var(--dsc-surface-3);color:var(--dsc-faint);cursor:default}
.dsc-menu{position:absolute;z-index:20;top:calc(100% + 4px);left:0;min-width:186px;padding:4px;border:1px solid var(--dsc-border-strong);border-radius:7px;background:var(--dsc-surface);box-shadow:0 10px 28px rgba(0,0,0,.18)}
.dsc-menu.dsc-menu-right{left:auto;right:0}
.dsc-menu-item{display:flex;align-items:center;gap:7px;width:100%;padding:5px 8px;border:0;border-radius:5px;background:transparent;color:var(--dsc-text);font:inherit;font-size:11.5px;text-align:left;cursor:pointer}
.dsc-menu-item:hover{background:var(--dsc-hover)}
.dsc-menu-group-text{flex:1;min-width:0}
.dsc-menu-caret{flex:none;color:var(--dsc-faint);font-size:10px;line-height:1}
.dsc-app-list{max-height:236px;overflow-y:auto;margin:2px 0 2px;padding:2px 0 2px 6px;border-left:1px solid var(--dsc-border)}
.dsc-app-item{padding:4px 8px}
.dsc-app-item.dsc-app-default{font-weight:600}
.dsc-app-icon{flex:none;width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center}
.dsc-app-icon img{width:16px;height:16px;object-fit:contain;border-radius:2px}
.dsc-app-icon-fallback{width:11px;height:11px;border-radius:2px;background:var(--dsc-border-strong)}
.dsc-app-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-app-hint{padding:4px 8px;color:var(--dsc-faint);font-size:11px}
.dsc-menu-sep{height:1px;margin:4px 2px;background:var(--dsc-border)}
.dsc-group{margin-top:6px}
.dsc-group-head{display:flex;align-items:center;gap:6px;height:22px;padding:0 4px;color:var(--dsc-dim);font-size:11px;font-weight:600}
.dsc-count{min-width:16px;height:15px;padding:0 4px;border-radius:8px;background:var(--dsc-surface-3);color:var(--dsc-dim);font-size:9.5px;line-height:15px;text-align:center;font-variant-numeric:tabular-nums}
.dsc-group-actions{display:none;align-items:center;gap:1px;margin-left:auto}
.dsc-group:hover .dsc-group-actions{display:flex}
.dsc-files{margin-top:1px}
.dsc-file{display:flex;align-items:center;gap:6px;height:22px;padding:0 3px;border-radius:4px;cursor:pointer;width:100%;box-sizing:border-box;border:0;background:transparent;color:var(--dsc-text);font:inherit;text-align:left}
.dsc-file:hover{background:var(--dsc-hover)}
.dsc-file.dsc-file-active{background:var(--dsc-active)}
.dsc-file-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-dir-label{color:var(--dsc-faint)}
.dsc-st{flex:none;width:12px;text-align:center;font-family:var(--dsc-mono);font-size:10.5px;font-weight:700}
.dsc-st-warn{color:var(--dsc-warn)}
.dsc-st-ok{color:var(--dsc-ok)}
.dsc-st-danger{color:var(--dsc-danger)}
.dsc-st-info{color:var(--dsc-info)}
.dsc-st-conflict{color:var(--dsc-conflict)}
.dsc-file-actions{display:none;align-items:center;gap:1px;margin-left:auto}
.dsc-file:hover .dsc-file-actions{display:flex}
.dsc-ficon{flex:none;display:inline-flex;align-items:center;justify-content:center}
.dsc-counts{flex:none;display:inline-flex;align-items:center;gap:4px;margin-left:auto;font-family:var(--dsc-mono);font-size:10px;font-variant-numeric:tabular-nums}
.dsc-counts+.dsc-st{margin-left:4px}
.dsc-count-add{color:var(--dsc-ok)}
.dsc-count-del{color:var(--dsc-danger)}
.dsc-line-mark{flex:none;width:12px;text-align:center;font-size:9.5px;line-height:1;color:var(--dsc-info);user-select:none}
.dsc-line-mark-active{cursor:pointer;opacity:.55}
.dsc-line-mark-active:hover{opacity:1}
.dsc-line-selected{background:var(--dsw-alias-bg-multi-select,rgba(59,130,246,.16))}
.dsc-hunk-row{align-items:center;gap:10px}
.dsc-hunk-actions{position:sticky;right:0;display:inline-flex;align-items:center;gap:4px;padding:2px 8px;background:var(--dsc-surface-2);border-left:1px solid var(--dsc-border)}
.dsc-mini{height:18px;padding:0 6px;border:1px solid var(--dsc-border-strong);border-radius:4px;background:var(--dsc-surface);color:var(--dsc-dim);font:inherit;font-size:10px;cursor:pointer;white-space:nowrap}
.dsc-mini:hover{background:var(--dsc-hover);color:var(--dsc-text)}
.dsc-mini-danger{color:var(--dsc-danger);border-color:var(--dsc-danger)}
.dsc-context-menu{position:fixed;z-index:70;min-width:208px;padding:4px;border:1px solid var(--dsc-border-strong);border-radius:8px;background:var(--dsc-surface);box-shadow:0 12px 32px rgba(0,0,0,.28)}
.dsc-list{max-height:240px;overflow:auto;margin:6px 0}
.dsc-stash-head{cursor:pointer}
.dsc-stash-chevron{display:inline-flex;flex:none;color:var(--dsc-faint)}
.dsc-stash-row{cursor:pointer;gap:7px}
.dsc-stash-ref{flex:none;font-family:var(--dsc-mono);font-size:10.5px;color:var(--dsc-info)}
.dsc-stash-time{flex:none;font-size:10px;color:var(--dsc-faint);margin-left:4px}
.dsc-check{display:flex;align-items:center;gap:6px;margin-top:10px;font-size:11.5px;color:var(--dsc-dim);cursor:pointer}
.dsc-check input{width:13px;height:13px;accent-color:var(--dsc-accent)}
.dsc-switch{position:relative;display:inline-block;width:22px;height:12px;border-radius:6px;background:var(--dsc-border-strong);transition:background .12s}
.dsc-switch[data-on='true']{background:var(--dsc-accent)}
.dsc-switch::after{content:'';position:absolute;top:1.5px;left:1.5px;width:9px;height:9px;border-radius:50%;background:var(--dsc-surface);transition:transform .12s}
.dsc-switch[data-on='true']::after{transform:translateX(10px)}
.dsc-dir-row{display:flex;align-items:center;height:22px;padding:0 3px;color:var(--dsc-faint);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;height:100%;padding:24px;text-align:center;color:var(--dsc-dim)}
.dsc-empty-title{font-size:13px;font-weight:600;color:var(--dsc-text)}
.dsc-note{color:var(--dsc-faint);font-size:11px;padding:2px 4px}
.dsc-error{margin:6px 0;padding:7px 9px;border:1px solid var(--dsc-danger);border-radius:6px;background:var(--dsw-alias-interactive-bg-hover-danger,rgba(207,34,46,.08));color:var(--dsc-danger);font-size:11.5px;word-break:break-word}
.dsc-right-head{flex:none;display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--dsc-border);background:var(--dsc-surface);flex-wrap:wrap}
.dsc-path{min-width:0;flex:1;font-family:var(--dsc-mono);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-pill{flex:none;font-size:10px;border:1px solid var(--dsc-border-strong);border-radius:9px;padding:0 6px;line-height:16px;color:var(--dsc-dim)}
.dsc-right-body{flex:1;min-height:0;overflow:auto;font-family:var(--dsc-mono);font-size:11.5px;line-height:1.55;background:var(--dsc-surface)}
.dsc-diff-row{display:flex;white-space:pre;min-width:max-content}
.dsc-ln{flex:none;width:44px;padding:0 6px;text-align:right;color:var(--dsc-faint);user-select:none;font-size:10.5px;border-right:1px solid var(--dsc-border)}
.dsc-code{flex:1;padding:0 10px 0 8px}
.dsc-add{background:var(--dsw-alias-file-diff-added-bg,rgba(26,127,55,.1))}
.dsc-add .dsc-code{color:var(--dsw-alias-state-success-primary,var(--dsc-ok))}
.dsc-del{background:var(--dsw-alias-file-diff-deleted-bg,rgba(207,34,46,.1))}
.dsc-del .dsc-code{color:var(--dsw-alias-state-error-primary,var(--dsc-danger))}
.dsc-hunk-row{color:var(--dsc-info);background:var(--dsc-surface-2)}
.dsc-meta-row{color:var(--dsc-faint)}
.dsc-overview{padding:16px 18px;display:flex;flex-direction:column;gap:10px;max-width:560px}
.dsc-overview-title{font-size:13px;font-weight:600}
.dsc-kv{display:grid;grid-template-columns:88px 1fr;gap:4px 10px;font-size:11.5px}
.dsc-kv-key{color:var(--dsc-faint)}
.dsc-kv-value{color:var(--dsc-text);word-break:break-word}
.dsc-mask{position:absolute;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.32))}
.dsc-modal{width:min(520px,92%);max-height:82%;display:flex;flex-direction:column;border:1px solid var(--dsc-border-strong);border-radius:10px;background:var(--dsc-surface);box-shadow:0 18px 48px rgba(0,0,0,.28);padding:14px}
.dsc-modal-title{font-size:13px;font-weight:600;margin-bottom:6px}
.dsc-modal-text{color:var(--dsc-dim);font-size:11.5px;margin-bottom:12px}
.dsc-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:10px}
.dsc-dir-list{flex:1;min-height:80px;max-height:300px;overflow:auto;border:1px solid var(--dsc-border);border-radius:6px;background:var(--dsc-surface-2)}
.dsc-dir-row2{display:flex;align-items:center;gap:8px;padding:5px 8px;font-size:11.5px;border-bottom:1px solid var(--dsc-border)}
.dsc-dir-row2:last-child{border-bottom:0}
.dsc-dir-path{flex:1;min-width:0;font-family:var(--dsc-mono);font-size:10.5px;color:var(--dsc-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-input{width:100%;box-sizing:border-box;height:26px;padding:0 8px;border:1px solid var(--dsc-border-strong);border-radius:6px;background:var(--dsc-surface-2);color:var(--dsc-text);font-family:var(--dsc-mono);font-size:11px;outline:none}
.dsc-input:focus{border-color:var(--dsc-accent)}
.dsc-add-row{display:flex;gap:6px;margin-top:10px}
.dsc-branch-list{flex:1;min-height:80px;max-height:320px;overflow:auto;margin-bottom:8px}
.dsc-branch-item{display:flex;align-items:center;gap:7px;width:100%;padding:5px 8px;border:0;border-radius:5px;background:transparent;color:var(--dsc-text);font:inherit;font-size:11.5px;text-align:left;cursor:pointer;font-family:var(--dsc-mono)}
.dsc-branch-item:hover{background:var(--dsc-hover)}
.dsc-branch-item.dsc-current{color:var(--dsc-ok);cursor:default}
.dsc-toasts{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:60;display:flex;flex-direction:column;gap:6px;align-items:center;pointer-events:none}
.dsc-toast{max-width:520px;padding:6px 12px;border-radius:8px;font-size:11.5px;color:var(--dsw-alias-toast-label,var(--dsc-text));background:var(--dsw-alias-toast-bg,var(--dsc-surface));border:1px solid var(--dsc-border-strong);box-shadow:0 8px 24px rgba(0,0,0,.2);white-space:pre-wrap;word-break:break-word}
.dsc-toast{background:light-dark(#ffffff,#24292f);color:light-dark(#1f2328,#eef1f4);border-color:light-dark(rgba(0,0,0,.14),rgba(255,255,255,.18))}
.dsc-toast.dsc-toast-success{background:light-dark(#eef8f0,#16301f);color:light-dark(#0f5c25,#b7f7c1);border-color:light-dark(#9ad3a9,#2f6b3a)}
.dsc-toast.dsc-toast-error{background:light-dark(#fdecec,#4a1d1f);color:light-dark(#8f1d1d,#ffd7d5);border-color:light-dark(#f0a8a4,#a33a3a)}
.dsc-radio{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsc-text);font:inherit;font-size:11.5px;text-align:left;cursor:pointer}
.dsc-radio:hover{background:var(--dsc-hover)}
.dsc-radio.dsc-radio-active{background:var(--dsc-active);border-color:var(--dsc-accent)}
.dsc-radio-dot{flex:none;width:11px;height:11px;border-radius:50%;border:1.5px solid var(--dsc-border-strong)}
.dsc-radio-dot[data-on='true']{border-color:var(--dsc-ok);background:var(--dsc-ok);box-shadow:inset 0 0 0 2px var(--dsc-surface)}
.dsc-radio-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`

    // ---------------------------------------------------------------- 组件

    /**
     * 图标按钮。
     * @param {{ title: string, onClick?: Function, disabled?: boolean, children: any, tone?: string, active?: boolean }} props 属性。
     * @returns {object} 元素。
     */
    function IconButton({ title, onClick, disabled, children, tone, active }) {
      return h('button', {
        type: 'button',
        className: `dsc-iconbtn${tone === undefined ? '' : ` ${tone}`}${active === true ? ' dsc-on' : ''}`,
        title,
        'aria-label': title,
        disabled,
        onClick: event => {
          event.stopPropagation()
          if (onClick !== undefined) onClick(event)
        },
      }, children)
    }

    /**
     * 文件行。
     * @param {{ file: object, depth: number, staged: boolean, active: boolean, repo: object, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function FileRow({ file, depth, staged, active, repo, controller, t, showDirectory }) {
      const separator = String(file.path).lastIndexOf('/')
      const directory = separator >= 0 ? String(file.path).slice(0, separator + 1) : ''
      const name = separator >= 0 ? String(file.path).slice(separator + 1) : String(file.path)
      const additions = Number(file.additions ?? 0)
      const deletions = Number(file.deletions ?? 0)
      const showCounts = file.binary !== true && (additions > 0 || deletions > 0)
      const open = () => { void controller.openDiff(repo, file.path, staged) }
      return h('div', {
        role: 'button',
        tabIndex: 0,
        className: `dsc-file${active ? ' dsc-file-active' : ''}`,
        style: { paddingLeft: `${2 + depth * 12}px` },
        title: file.path,
        onClick: open,
        onKeyDown: event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            open()
          }
        },
        onContextMenu: event => {
          event.preventDefault()
          controller.openContextMenu(repo, file, { x: event.clientX, y: event.clientY })
        },
      },
        h(FileIcon, { key: 'icon', name: file.path }),
        h('span', { key: 'name', className: 'dsc-file-name' },
          // 树形视图上方已有目录行，文件名只显示 basename；平铺列表才补目录前缀。
          showDirectory === true && directory !== '' ? h('span', { className: 'dsc-dir-label' }, directory) : null,
          h('span', null, name)),
        showCounts
          ? h('span', {
            key: 'counts',
            className: 'dsc-counts',
            title: t('lineCounts', { additions, deletions }),
          },
            additions > 0 ? h('span', { key: 'add', className: 'dsc-count-add' }, `+${additions}`) : null,
            deletions > 0 ? h('span', { key: 'del', className: 'dsc-count-del' }, `-${deletions}`) : null)
          : null,
        h('span', { key: 'st', className: `dsc-st ${statusClass(file.status)}` }, file.status),
        h('span', { key: 'actions', className: 'dsc-file-actions' },
          staged
            ? h(IconButton, { key: 'unstage', title: t('unstage'), onClick: () => { void controller.unstage(repo.path, [file.path]) } }, Icons.minus(13))
            : h(IconButton, { key: 'discard', title: t('discard'), tone: 'dsc-danger', onClick: () => controller.discard(repo, [file.path]) }, Icons.undo(13)),
          staged
            ? null
            : h(IconButton, { key: 'stage', title: t('stage'), onClick: () => { void controller.stage(repo.path, [file.path]) } }, Icons.plus(13))))
    }

    /**
     * 一个更改分组。
     * @param {{ title: string, entries: object[], staged: boolean, view: string, selection: object | null, repo: object, controller: object, t: Function }} props 属性。
     * @returns {object | null} 元素。
     */
    function ChangeGroup({ title, entries, staged, view, selection, repo, controller, t }) {
      if (entries.length === 0) return null
      const rows = view === 'tree'
        ? flattenTree(buildTree(entries))
        : entries.slice().sort((left, right) => collator.compare(left.path, right.path)).map(file => ({ kind: 'file', depth: 0, file }))
      const actions = staged
        ? h(IconButton, { key: 'minus', title: t('unstageAll'), onClick: () => { void controller.unstageAll(repo.path) } }, Icons.minus(13))
        : [
          h(IconButton, { key: 'discard', title: t('discardAll'), tone: 'dsc-danger', onClick: () => controller.discard(repo, []) }, Icons.undo(13)),
          h(IconButton, { key: 'plus', title: t('stageAll'), onClick: () => { void controller.stageAll(repo.path) } }, Icons.plus(13)),
        ]
      return h('div', { className: 'dsc-group' },
        h('div', { key: 'head', className: 'dsc-group-head' },
          h('span', null, title),
          h('span', { className: 'dsc-count' }, String(entries.length)),
          h('span', { className: 'dsc-group-actions' }, actions)),
        h('div', { key: 'files', className: 'dsc-files' }, rows.map((row, index) => {
          if (row.kind === 'dir') {
            return h('div', {
              key: `dir-${row.label}-${index}`,
              className: 'dsc-dir-row',
              style: { paddingLeft: `${8 + row.depth * 12}px` },
            }, `${row.label}/`)
          }
          const active = selection !== null && selection.repoPath === repo.path && selection.path === row.file.path
          return h(FileRow, {
            key: `file-${row.file.path}`,
            file: row.file,
            depth: row.depth,
            staged,
            active,
            repo,
            controller,
            t,
            showDirectory: view === 'list',
          })
        })))
    }

    /**
     * 提交信息输入框：随内容自动增高（1~5 行），超过 5 行后内部滚动。
     * @param {{ value: string, placeholder: string, onChange: (value: string) => void, onSubmit: () => void }} props 属性。
     * @returns {object} 元素。
     */
    function CommitInput({ value, placeholder, onChange, onSubmit }) {
      const ref = React.useRef(null)
      React.useEffect(() => {
        const node = ref.current
        if (node === null || typeof node.style !== 'object') return
        // 先归零再量，才能把收缩也算对；+2 抵消 border-box 的上下边框。
        node.style.height = 'auto'
        const content = (node.scrollHeight || 0) + 2
        node.style.height = `${Math.min(INPUT_MAX_HEIGHT, Math.max(INPUT_MIN_HEIGHT, content))}px`
        node.style.overflowY = content > INPUT_MAX_HEIGHT ? 'auto' : 'hidden'
      }, [value])
      return h('textarea', {
        ref,
        className: 'dsc-textarea',
        value,
        placeholder,
        spellCheck: false,
        rows: 1,
        onChange: event => onChange(event.target.value),
        onKeyDown: event => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            onSubmit()
          }
        },
      })
    }

    /**
     * 储藏分组：无储藏时不渲染任何节点，不占空间。
     * @param {{ repo: object, state: any, controller: object, t: Function }} props 属性。
     * @returns {object | null} 元素。
     */
    function StashGroup({ repo, state, controller, t }) {
      const stashes = repo.stashes ?? []
      if (stashes.length === 0) return null
      const open = pick(state.stashExpanded, repo.path, true) !== false
      const selection = state.selection
      const busy = key => state.busy[`${repo.path}:${key}`] === true
      return h('div', { className: 'dsc-group' },
        h('div', {
          key: 'head',
          className: 'dsc-group-head dsc-stash-head',
          role: 'button',
          tabIndex: 0,
          'aria-expanded': open,
          onClick: () => controller.toggleStashGroup(repo.path),
          onKeyDown: event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              controller.toggleStashGroup(repo.path)
            }
          },
        },
          h('span', { key: 'chevron', className: 'dsc-stash-chevron' }, Icons.chevron(10, !open)),
          h('span', null, t('stashGroup')),
          h('span', { className: 'dsc-count' }, String(stashes.length))),
        !open ? null : h('div', { key: 'rows', className: 'dsc-files' }, stashes.map(stash => {
          const active = selection !== null && selection.kind === 'stash' && selection.repoPath === repo.path && selection.index === stash.index
          return h('div', {
            key: stash.ref,
            className: `dsc-file dsc-stash-row${active ? ' dsc-file-active' : ''}`,
            title: stash.message === '' ? stash.ref : `${stash.ref} · ${stash.message}`,
            onClick: () => { void controller.openStashDiff(repo, stash) },
          },
            h('span', { key: 'ref', className: 'dsc-stash-ref' }, stash.ref),
            h('span', { key: 'msg', className: 'dsc-file-name' }, stash.message === '' ? '—' : stash.message),
            h('span', { key: 'time', className: 'dsc-stash-time' }, formatRelativeTime(stash.timestamp, t)),
            h('span', { key: 'actions', className: 'dsc-file-actions' },
              h(IconButton, {
                key: 'apply',
                title: t('stashApplyTip'),
                disabled: busy('stash-apply'),
                onClick: () => { void controller.stashApplyOrPop('apply', repo, stash) },
              }, Icons.apply(13)),
              h(IconButton, {
                key: 'pop',
                title: t('stashPopTip'),
                disabled: busy('stash-pop'),
                onClick: () => { void controller.stashApplyOrPop('pop', repo, stash) },
              }, Icons.pop(13)),
              h(IconButton, {
                key: 'drop',
                title: t('stashDropTip'),
                tone: 'dsc-danger',
                onClick: () => controller.stashDrop(repo, stash),
              }, Icons.drop(13))))
        })))
    }

    /**
     * 储藏弹窗：备注（可空）+ 是否包含未跟踪文件。
     * @param {{ repo: object, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function StashDialog({ repo, controller, t }) {
      const [message, setMessage] = React.useState('')
      const [includeUntracked, setIncludeUntracked] = React.useState(true)
      const submit = () => { void controller.createStash(repo, { message, includeUntracked }) }
      return h('div', { className: 'dsc-mask', onClick: () => controller.closeStashDialog() },
        h('div', { className: 'dsc-modal', role: 'dialog', 'aria-modal': true, onClick: event => event.stopPropagation() },
          h('div', { className: 'dsc-modal-title' }, `${t('stashTitle')} · ${repo.name}`),
          h('input', {
            className: 'dsc-input',
            value: message,
            placeholder: t('stashMessagePlaceholder'),
            spellCheck: false,
            onChange: event => setMessage(event.target.value),
            onKeyDown: event => { if (event.key === 'Enter') { event.preventDefault(); submit() } },
          }),
          h('label', { className: 'dsc-check' },
            h('input', {
              type: 'checkbox',
              checked: includeUntracked,
              onChange: event => setIncludeUntracked(event.target.checked),
            }),
            t('stashIncludeUntracked')),
          h('div', { className: 'dsc-modal-actions' },
            h('button', { type: 'button', className: 'dsc-btn', onClick: () => controller.closeStashDialog() }, t('cancel')),
            h('button', { type: 'button', className: 'dsc-btn', onClick: submit }, t('stashCreate')))))
    }

    /**
     * 仓库卡片。
     * @param {{ repo: object, state: any, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function RepositoryCard({ repo, state, controller, t }) {
      const expanded = pick(state.expanded, repo.path, true)
      const draft = pick(state.draft, repo.path, '')
      const menu = state.menu
      const generating = state.generating[repo.path] === true
      const busy = key => state.busy[`${repo.path}:${key}`] === true
      const staged = repo.staged ?? []
      const changes = repo.changes ?? []
      const dirty = staged.length + changes.length > 0
      const canCommit = dirty || (repo.ahead ?? 0) > 0
      const primaryDisabled = !canCommit || busy('commit')
      const isOverview = state.overviewRepo === repo.path
      const activeFile = state.selection !== null && state.selection.repoPath === repo.path ? state.selection.path : null

      /** 下拉菜单项。 */
      const menuItem = (key, label, onClick, icon, disabled) => h('button', {
        key,
        type: 'button',
        className: 'dsc-menu-item',
        disabled: disabled === true,
        onClick: () => { onClick() },
      }, icon === undefined ? null : icon, label)

      const moreMenu = menu !== `${repo.path}:more` ? null : h('div', { className: 'dsc-menu dsc-menu-right' },
        menuItem('stash', t('stashChanges'), () => controller.openStashDialog(repo), Icons.apply(12), !dirty),
        h('div', { key: 'sep-stash', className: 'dsc-menu-sep' }),
        menuItem('history', t('viewHistory'), () => { void controller.openHistory(repo) }, Icons.history(12)),
        menuItem('undo', t('undoCommit'), () => controller.undoCommit(repo), Icons.undo(12)),
        h('div', { key: 'sep-undo', className: 'dsc-menu-sep' }),
        menuItem('fetch', t('fetch'), () => { void controller.transport(repo.path, 'fetch') }, Icons.refresh(12)),
        menuItem('push', t('push'), () => { void controller.transport(repo.path, 'push') }, Icons.push(12)),
        h('div', { key: 'sep', className: 'dsc-menu-sep' }),
        menuItem('branches', t('branches'), () => { void controller.openBranches(repo) }, Icons.branch(12)))

      const splitMenu = menu !== `${repo.path}:split` ? null : h('div', { className: 'dsc-menu' },
        menuItem('commit', t('commitOnly'), () => { void controller.commit(repo, {}) }),
        menuItem('commit-push', t('commitAndPush'), () => { void controller.commit(repo, { push: true }) }),
        menuItem('amend', t('commitAmend'), () => { void controller.commit(repo, { amend: true, stageAll: false }) }),
        h('div', { key: 'sep', className: 'dsc-menu-sep' }),
        menuItem('pull', t('pull'), () => { void controller.transport(repo.path, 'pull') }),
        menuItem('push', t('push'), () => { void controller.transport(repo.path, 'push') }),
        menuItem('sync', t('sync'), () => { void controller.transport(repo.path, 'sync') }))

      const headActions = h('span', { key: 'actions', className: 'dsc-head-actions', onClick: event => event.stopPropagation() },
        h(IconButton, { key: 'pull', title: t('pull'), disabled: busy('pull'), onClick: () => { void controller.transport(repo.path, 'pull') } }, Icons.pull(13)),
        h(IconButton, { key: 'sync', title: t('sync'), disabled: busy('sync'), onClick: () => { void controller.transport(repo.path, 'sync') } }, Icons.sync(13)),
        h(IconButton, { key: 'commit', title: t('commitOnly'), disabled: primaryDisabled, onClick: () => { void controller.commit(repo, { push: false }) } }, Icons.commit(13)),
        h(IconButton, { key: 'history', title: t('viewHistory'), onClick: () => { void controller.openHistory(repo) } }, Icons.history(13)),
        h('span', { key: 'more', style: { position: 'relative' } },
          h(IconButton, { title: t('more'), onClick: () => controller.openMenu(`${repo.path}:more`) }, Icons.more(13)),
          moreMenu))

      const head = h('div', {
        key: 'head',
        className: `dsc-repo-head${isOverview ? ' dsc-repo-active' : ''}`,
        onClick: () => controller.toggleRepo(repo),
        role: 'button',
        tabIndex: 0,
        'aria-expanded': expanded,
        onKeyDown: event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            controller.toggleRepo(repo)
          }
        },
      },
        h('span', { key: 'chevron', style: { display: 'inline-flex', color: 'var(--dsc-faint)', transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .12s' } }, Icons.chevron(12)),
        h('span', { key: 'name', className: 'dsc-repo-name', title: repo.path }, repo.name),
        h('span', { key: 'tag', className: 'dsc-tag' }, 'Git'),
        h('button', {
          key: 'branch',
          type: 'button',
          className: `dsc-branch${dirty ? ' dsc-dirty' : ''}`,
          title: (repo.upstream === null || repo.upstream === undefined ? t('noUpstream') : `${repo.branch} → ${repo.upstream}`) + ` · ${t('branches')}`,
          // 阻止冒泡：点分支名只开分支弹窗，不折叠/展开卡片。
          onClick: event => {
            event.stopPropagation()
            void controller.openBranches(repo)
          },
        }, Icons.branch(11), `${repo.detached === true ? `detached@${repo.oid === '' || repo.oid === undefined ? 'HEAD' : repo.oid}` : repo.branch}${dirty ? '*' : ''}`),
        (repo.ahead ?? 0) > 0 ? h('span', { key: 'ahead', className: 'dsc-ahead' }, `↑${repo.ahead}`) : null,
        headActions)

      // 输入框自身不再放 AI 按钮：唯一入口是下方「提交和同步」旁的那个 ✨。
      const commitBox = h('div', { key: 'commit', className: 'dsc-commit-box' },
        h(CommitInput, {
          key: 'input',
          value: draft,
          placeholder: t('commitPlaceholder', { branch: repo.branch }),
          onChange: value => controller.setDraft(repo.path, value),
          onSubmit: () => { void controller.commit(repo, { push: false }) },
        }))

      const splitButton = h('div', { className: 'dsc-split' },
        h('button', {
          key: 'primary',
          type: 'button',
          className: 'dsc-primary',
          disabled: primaryDisabled,
          onClick: () => { void controller.commit(repo, { sync: true }) },
        }, busy('commit') ? '…' : t('commitAndSync')),
        h('button', {
          key: 'caret',
          type: 'button',
          className: 'dsc-caret',
          title: t('more'),
          'aria-label': t('more'),
          disabled: primaryDisabled,
          onClick: () => controller.openMenu(`${repo.path}:split`),
        }, Icons.chevron(11, true)),
        splitMenu)

      const aiButton = h('button', {
        key: 'ai-wide',
        type: 'button',
        className: 'dsc-btn',
        disabled: generating || state.hasModel !== true,
        title: t('generate'),
        onClick: () => { void controller.generateMessage(repo) },
      }, Icons.sparkle(12), generating ? t('generating') : '✨')

      const body = !expanded ? null : h('div', { key: 'body', className: 'dsc-body' },
        repo.error === undefined ? null : h('div', { key: 'error', className: 'dsc-error' }, `${t('loadFailed')}: ${repo.error}`),
        commitBox,
        h('div', { key: 'row', className: 'dsc-commit-row' }, splitButton, aiButton),
        h(ChangeGroup, { key: 'staged', title: t('stagedGroup'), entries: staged, staged: true, view: state.view, selection: state.selection, repo, controller, t }),
        h(ChangeGroup, { key: 'changes', title: t('changesGroup'), entries: changes, staged: false, view: state.view, selection: state.selection, repo, controller, t }),
        h(StashGroup, { key: 'stashes', repo, state, controller, t }),
        dirty ? null : h('div', { key: 'clean', className: 'dsc-note' }, t('clean')))

      // 变基冲突提示条：固定在卡片顶部，提供「继续变基 / 中止变基」两个出口。
      const rebaseBar = repo.rebase?.inProgress !== true ? null : h('div', { key: 'rebase', className: 'dsc-rebase-bar' },
        h('span', { key: 'icon', className: 'dsc-rebase-icon' }, Icons.alert(13)),
        h('span', { key: 'title', className: 'dsc-rebase-title' }, t('rebaseTitle')),
        h('span', { key: 'count', className: 'dsc-rebase-detail' }, t('rebaseDetail', { count: repo.rebase.conflicts?.length ?? 0 })),
        (repo.rebase.conflicts ?? []).length === 0
          ? null
          : h('span', { key: 'files', className: 'dsc-rebase-files', title: (repo.rebase.conflicts ?? []).join('\n') }, (repo.rebase.conflicts ?? []).slice(0, 3).join('、')),
        h('span', { key: 'actions', className: 'dsc-rebase-actions' },
          h('button', {
            key: 'continue',
            type: 'button',
            className: 'dsc-btn',
            disabled: busy('rebase-continue'),
            onClick: () => { void controller.rebaseContinue(repo.path) },
          }, t('continueRebase')),
          h('button', {
            key: 'abort',
            type: 'button',
            className: 'dsc-btn dsc-btn-danger',
            onClick: () => controller.rebaseAbort(repo),
          }, t('abortRebase'))))

      return h('section', { className: 'dsc-repo', 'data-active-file': activeFile ?? undefined }, rebaseBar, head, body)
    }

    /**
     * 渲染 unified diff 的行，文件 / 储藏 / 单次提交三种视图共用。
     *
     * `patchable` 为真（工作区或已暂存的文本差异）时，hunk 头部带整块操作按钮，
     * 变更行的行号槽可点选行（Shift 连选）。
     * @param {{ rows: object[], patchable?: boolean, selection?: object | null, diff?: object, repo?: object, controller?: object, t?: Function }} props 属性。
     * @returns {object[] | null} 行元素。
     */
    function DiffRows({ rows, patchable, selection, diff, repo, controller, t }) {
      if (!Array.isArray(rows) || rows.length === 0) return null
      const canPatch = patchable === true && diff !== undefined && diff !== null && controller !== undefined
      return rows.map((row, index) => {
        if (row.kind === 'hunk') {
          const hunk = { index: row.hunkIndex, header: row.header }
          const selectedCount = selection !== null && selection !== undefined && selection.hunkIndex === row.hunkIndex
            ? selection.lines.length
            : 0
          const actions = !canPatch ? null : h('span', { key: 'actions', className: 'dsc-hunk-actions' },
            diff.staged === true
              ? h('button', {
                key: 'unstage',
                type: 'button',
                className: 'dsc-mini',
                title: t('hunkUnstage'),
                onClick: () => { void controller.applyHunk(repo, diff, hunk, 'unstage') },
              }, t('hunkUnstage'))
              : [
                h('button', {
                  key: 'stage',
                  type: 'button',
                  className: 'dsc-mini',
                  title: t('hunkStage'),
                  onClick: () => { void controller.applyHunk(repo, diff, hunk, 'stage') },
                }, t('hunkStage')),
                h('button', {
                  key: 'discard',
                  type: 'button',
                  className: 'dsc-mini dsc-mini-danger',
                  title: t('hunkDiscard'),
                  onClick: () => { void controller.applyHunk(repo, diff, hunk, 'discard') },
                }, t('hunkDiscard')),
              ],
            selectedCount > 0
              ? [
                h('button', {
                  key: 'apply-lines',
                  type: 'button',
                  className: 'dsc-mini',
                  title: diff.staged === true ? t('unstageSelected', { count: selectedCount }) : t('stageSelected', { count: selectedCount }),
                  onClick: () => { void controller.applySelectedLines(repo, diff, hunk, diff.staged === true ? 'unstage' : 'stage') },
                }, diff.staged === true ? t('unstageSelected', { count: selectedCount }) : t('stageSelected', { count: selectedCount })),
                h('button', {
                  key: 'clear',
                  type: 'button',
                  className: 'dsc-mini',
                  title: t('clearSelection'),
                  onClick: () => controller.clearLineSelection(),
                }, t('clearSelection')),
              ]
              : null)
          return h('div', { key: index, className: 'dsc-diff-row dsc-hunk-row' },
            h('span', { className: 'dsc-code' }, row.text),
            actions)
        }
        if (row.kind === 'meta') {
          return h('div', { key: index, className: 'dsc-diff-row dsc-meta-row' },
            h('span', { className: 'dsc-line-mark' }),
            h('span', { className: 'dsc-code' }, row.text))
        }
        const tone = row.kind === 'add' ? 'dsc-add' : (row.kind === 'del' ? 'dsc-del' : '')
        const selectable = canPatch && (row.kind === 'add' || row.kind === 'del')
        const selected = selectable && selection !== null && selection !== undefined
          && selection.hunkIndex === row.hunkIndex && selection.lines.includes(row.hunkLineIndex)
        const toggle = event => {
          if (!selectable) return
          controller.selectLine(row.hunkIndex, row.hunkLineIndex, { shift: event.shiftKey === true })
        }
        return h('div', {
          key: index,
          className: `dsc-diff-row ${tone}${selected ? ' dsc-line-selected' : ''}`,
          onClick: selectable ? toggle : undefined,
        },
          selectable
            ? h('span', {
              className: 'dsc-line-mark dsc-line-mark-active',
              role: 'checkbox',
              'aria-checked': selected,
              title: t('lineHint'),
            }, selected ? '✓' : '')
            : h('span', { className: 'dsc-line-mark' }),
          h('span', { className: 'dsc-ln' }, row.oldLine === undefined ? '' : String(row.oldLine)),
          h('span', { className: 'dsc-ln' }, row.newLine === undefined ? '' : String(row.newLine)),
          h('span', { className: 'dsc-code' }, row.text === '' ? ' ' : row.text))
      })
    }

    /**
     * 右侧 Diff 视图。
     * @param {{ diff: object, controller: object, t: Function, repo: object | undefined }} props 属性。
     * @returns {object} 元素。
     */
    function DiffPane({ diff, controller, t, repo, selection }) {
      const rows = React.useMemo(() => (diff.loading === true ? [] : parseDiffRows(diff.text ?? '')), [diff.loading, diff.text])
      const isStash = diff.kind === 'stash'
      const canPatch = isStash !== true && diff.patchable === true && repo !== undefined
      const activeSelection = selection ?? null
      const selectionHunk = canPatch && activeSelection !== null && activeSelection.lines.length > 0
        ? (() => {
          const row = rows.find(item => item.kind === 'hunk' && item.hunkIndex === activeSelection.hunkIndex)
          return row === undefined ? null : { index: row.hunkIndex, header: row.header }
        })()
        : null
      const stashTarget = isStash ? { index: diff.index, ref: diff.ref } : null
      const actions = isStash
        ? [
          h('button', {
            key: 'stash-apply',
            type: 'button',
            className: 'dsc-btn',
            disabled: repo === undefined,
            onClick: () => { if (repo !== undefined) void controller.stashApplyOrPop('apply', repo, stashTarget) },
          }, Icons.apply(12), t('stashApplyTip')),
          h('button', {
            key: 'stash-pop',
            type: 'button',
            className: 'dsc-btn',
            disabled: repo === undefined,
            onClick: () => { if (repo !== undefined) void controller.stashApplyOrPop('pop', repo, stashTarget) },
          }, Icons.pop(12), t('stashPopTip')),
        ]
        : (diff.staged
          ? h('button', { key: 'unstage', type: 'button', className: 'dsc-btn', onClick: () => { void controller.unstage(diff.repoPath, [diff.path]) } }, Icons.minus(12), t('unstage'))
          : h('button', { key: 'stage', type: 'button', className: 'dsc-btn', onClick: () => { void controller.stage(diff.repoPath, [diff.path]) } }, Icons.plus(12), t('stage')))
      const discardButton = isStash || repo === undefined ? null : h('button', {
        key: 'discard',
        type: 'button',
        className: 'dsc-btn dsc-btn-danger',
        onClick: () => controller.discard(repo, [diff.path]),
      }, Icons.undo(12), t('discard'))
      const title = isStash ? diff.ref : diff.path
      const subtitle = isStash && typeof diff.message === 'string' && diff.message !== '' ? ` · ${diff.message}` : ''

      return h(React.Fragment, null,
        h('div', { key: 'head', className: 'dsc-right-head' },
          isStash ? null : h(FileIcon, { key: 'icon', name: diff.path, size: 16 }),
          h('span', { className: 'dsc-path', title: `${title}${subtitle}` }, `${title}${subtitle}`),
          isStash
            ? h('span', { className: 'dsc-pill' }, t('stashPill'))
            : h('span', { className: 'dsc-pill' }, diff.staged ? t('diffStaged') : t('diffUnstaged')),
          h('span', { className: 'dsc-pill', style: { color: 'var(--dsc-ok)' } }, `+${diff.added}`),
          h('span', { className: 'dsc-pill', style: { color: 'var(--dsc-danger)' } }, `-${diff.removed}`),
          diff.truncated ? h('span', { className: 'dsc-pill' }, t('truncated')) : null,
          selectionHunk === null ? null : h('span', { key: 'line-actions', className: 'dsc-hunk-actions' },
            h('button', {
              key: 'apply',
              type: 'button',
              className: 'dsc-mini',
              title: diff.staged === true
                ? t('unstageSelected', { count: activeSelection.lines.length })
                : t('stageSelected', { count: activeSelection.lines.length }),
              onClick: () => {
                void controller.applySelectedLines(repo, diff, selectionHunk, diff.staged === true ? 'unstage' : 'stage')
              },
            }, diff.staged === true
              ? t('unstageSelected', { count: activeSelection.lines.length })
              : t('stageSelected', { count: activeSelection.lines.length })),
            h('button', {
              key: 'clear',
              type: 'button',
              className: 'dsc-mini',
              title: t('clearSelection'),
              onClick: () => controller.clearLineSelection(),
            }, t('clearSelection'))),
          actions,
          discardButton,
          h(IconButton, { key: 'close', title: t('close'), onClick: () => controller.clearSelection() }, Icons.close(13))),
        h('div', { key: 'body', className: 'dsc-right-body' },
          diff.loading === true ? h('div', { className: 'dsc-note', style: { padding: '10px' } }, t('loading')) : null,
          diff.error !== null && diff.error !== undefined ? h('div', { className: 'dsc-error', style: { margin: '10px' } }, diff.error) : null,
          h(DiffRows, {
            key: 'rows',
            rows,
            patchable: canPatch,
            selection: activeSelection,
            diff,
            repo,
            controller,
            t,
          })))
    }

    /**
     * 右侧仓库概览。
     * @param {{ repo: object, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function RepoOverview({ repo, controller, t }) {
      const row = (key, label, value) => [
        h('div', { key: `${key}-k`, className: 'dsc-kv-key' }, label),
        h('div', { key: `${key}-v`, className: 'dsc-kv-value' }, value),
      ]
      return h('div', { className: 'dsc-overview' },
        h('div', { className: 'dsc-overview-title' }, `${t('overviewTitle')} · ${repo.name}`),
        h('div', { className: 'dsc-kv' },
          row('path', t('scope'), repo.path),
          row('workspace', t('scope'), repo.workspaceTitle ?? '—'),
          row('branch', t('overviewBranch'), repo.branch),
          row('upstream', t('overviewUpstream'), repo.upstream ?? t('noUpstream')),
          row('ahead', t('overviewAhead'), String(repo.ahead ?? 0)),
          row('behind', t('overviewBehind'), String(repo.behind ?? 0)),
          row('changes', t('overviewChanges'), `${(repo.staged ?? []).length} / ${(repo.changes ?? []).length}`)),
        h('div', { className: 'dsc-note' }, t('overviewHint')),
        h('div', null,
          h('button', {
            type: 'button',
            className: 'dsc-btn',
            onClick: () => { void controller.refresh() },
          }, Icons.refresh(12), t('refresh'))))
    }

    /**
     * 「管理目录」对话框。
     * @param {{ state: any, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function DirectoryDialog({ state, controller, t }) {
      const [draft, setDraft] = React.useState('')
      const kindLabel = kind => t(kind === 'workspace' ? 'kindWorkspace' : (kind === 'manual' ? 'kindManual' : (kind === 'session' ? 'kindSession' : 'kindConfig')))
      return h('div', { className: 'dsc-mask', onClick: () => controller.closeDirectoryDialog() },
        h('div', { className: 'dsc-modal', role: 'dialog', 'aria-modal': true, onClick: event => event.stopPropagation() },
          h('div', { className: 'dsc-modal-title' }, t('directoriesTitle')),
          h('div', { className: 'dsc-modal-text' }, t('directoriesHint')),
          h('div', { className: 'dsc-dir-list' },
            state.scopes.length === 0 ? h('div', { className: 'dsc-note', style: { padding: '8px' } }, t('directoriesEmpty')) : null,
            state.scopes.map(scope => h('div', { key: scope.id, className: 'dsc-dir-row2' },
              h('span', { className: 'dsc-tag' }, kindLabel(scope.kind)),
              h('span', { style: { minWidth: 0 } }, h('span', { className: 'dsc-dir-path', title: scope.path }, `${scope.title}`)),
              h('span', { className: 'dsc-dir-path' }, scope.path),
              scope.kind === 'manual'
                ? h('button', { type: 'button', className: 'dsc-btn', onClick: () => { void controller.removeDirectory(scope.id) } }, t('remove'))
                : null))),
          state.directoryError === null || state.directoryError === undefined
            ? null
            : h('div', { className: 'dsc-error' }, state.directoryError),
          h('div', { className: 'dsc-add-row' },
            h('input', {
              className: 'dsc-input',
              value: draft,
              placeholder: t('directoryPlaceholder'),
              spellCheck: false,
              onChange: event => setDraft(event.target.value),
              onKeyDown: event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void controller.addDirectory(draft)
                  setDraft('')
                }
              },
            }),
            h('button', {
              type: 'button',
              className: 'dsc-btn',
              onClick: () => { void controller.addDirectory(draft); setDraft('') },
            }, t('add'))),
          state.storePath === '' ? null : h('div', { className: 'dsc-note', style: { marginTop: '8px' } }, t('directoriesStored', { path: state.storePath })),
          h('div', { className: 'dsc-modal-actions' },
            h('button', { type: 'button', className: 'dsc-btn', onClick: () => controller.closeDirectoryDialog() }, t('close')))))
    }

    /**
     * 二次确认对话框。
     * @param {{ confirm: object, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function ConfirmDialog({ confirm, controller, t }) {
      return h('div', { className: 'dsc-mask', onClick: () => controller.closeConfirm() },
        h('div', { className: 'dsc-modal', role: 'alertdialog', 'aria-modal': true, onClick: event => event.stopPropagation() },
          h('div', { className: 'dsc-modal-title' }, confirm.title),
          h('div', { className: 'dsc-modal-text' }, confirm.message),
          h('div', { className: 'dsc-modal-actions' },
            h('button', { type: 'button', className: 'dsc-btn', onClick: () => controller.closeConfirm() }, t('cancel')),
            h('button', {
              type: 'button',
              className: confirm.tone === 'danger' ? 'dsc-btn dsc-btn-danger' : 'dsc-btn',
              onClick: () => controller.acceptConfirm(),
            }, confirm.confirmLabel))))
    }

    /**
     * 分支弹窗：搜索、本地/远程分组、新建分支。
     * @param {{ branches: object, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function BranchDialog({ branches, controller, t }) {
      const [search, setSearch] = React.useState('')
      const [newBranch, setNewBranch] = React.useState('')
      const repo = { path: branches.repoPath, name: branches.repoName }
      const needle = search.trim().toLowerCase()
      const match = branch => needle === '' || String(branch.name).toLowerCase().includes(needle)
      const local = (branches.local ?? []).filter(match)
      const remote = (branches.remote ?? []).filter(match)
      const blocked = branches.rebaseInProgress === true

      const row = (branch, isRemote) => h('button', {
        key: `${isRemote ? 'remote' : 'local'}:${branch.name}`,
        type: 'button',
        className: `dsc-branch-item${branch.current === true ? ' dsc-current' : ''}`,
        disabled: blocked || (!isRemote && branch.current === true),
        title: branch.name,
        onClick: () => { void controller.checkoutBranch(repo, { name: branch.name, remote: isRemote }) },
      },
        Icons.branch(12),
        h('span', { className: 'dsc-branch-name' }, branch.name),
        branch.current === true ? h('span', { className: 'dsc-tag' }, '●') : null,
        h('span', { className: 'dsc-branch-time' }, formatRelativeTime(branch.timestamp, t)))

      return h('div', { className: 'dsc-mask', onClick: () => controller.closeBranches() },
        h('div', { className: 'dsc-modal dsc-branch-modal', role: 'dialog', 'aria-modal': true, onClick: event => event.stopPropagation() },
          h('div', { className: 'dsc-modal-title' }, `${t('branches')} · ${branches.repoName}`),
          branches.detached === true
            ? h('div', { className: 'dsc-note' }, t('branchDetachedNotice', { oid: branches.oid === '' ? 'HEAD' : branches.oid }))
            : null,
          blocked
            ? h('div', { className: 'dsc-rebase-bar' }, h('span', { className: 'dsc-rebase-icon' }, Icons.alert(13)), t('branchRebaseBlocked'))
            : null,
          h('input', {
            className: 'dsc-input',
            value: search,
            placeholder: t('branchSearch'),
            spellCheck: false,
            onChange: event => setSearch(event.target.value),
          }),
          h('div', { className: 'dsc-branch-list' },
            local.length > 0 ? h('div', { key: 'local-title', className: 'dsc-branch-group' }, t('localBranches')) : null,
            local.map(branch => row(branch, false)),
            remote.length > 0 ? h('div', { key: 'remote-title', className: 'dsc-branch-group' }, t('remoteBranches')) : null,
            remote.map(branch => row(branch, true)),
            local.length === 0 && remote.length === 0 && branches.loading !== true
              ? h('div', { key: 'empty', className: 'dsc-note', style: { padding: '6px' } }, t('noBranches'))
              : null,
            branches.loading === true ? h('div', { key: 'loading', className: 'dsc-note', style: { padding: '6px' } }, t('loading')) : null,
            branches.error !== null && branches.error !== undefined
              ? h('div', { key: 'error', className: 'dsc-error' }, branches.error)
              : null),
          h('div', { className: 'dsc-add-row' },
            h('input', {
              className: 'dsc-input',
              value: newBranch,
              placeholder: t('newBranchPlaceholder'),
              spellCheck: false,
              onChange: event => setNewBranch(event.target.value),
              onKeyDown: event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (blocked !== true && newBranch.trim() !== '') void controller.createBranch(repo, newBranch)
                }
              },
            }),
            h('button', {
              type: 'button',
              className: 'dsc-btn',
              disabled: blocked || newBranch.trim() === '',
              onClick: () => { void controller.createBranch(repo, newBranch) },
            }, t('createBranchAction'))),
          h('div', { className: 'dsc-modal-actions' },
            h('button', { type: 'button', className: 'dsc-btn', onClick: () => controller.closeBranches() }, t('close')))))
    }

    /**
     * 提交历史视图（常驻右侧主区）。
     * @param {{ history: object, hideMerges: boolean, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function HistoryPanel({ history, hideMerges, controller, t }) {
      const [search, setSearch] = React.useState('')
      const diffRows = React.useMemo(
        () => (history.diff === null || history.diff.loading === true ? [] : parseDiffRows(history.diff.text ?? '')),
        [history.diff === null ? null : history.diff.text, history.diff === null ? null : history.diff.loading],
      )
      const needle = search.trim().toLowerCase()
      const commits = needle === ''
        ? history.commits
        : history.commits.filter(commit => `${commit.subject} ${commit.author} ${commit.hash} ${commit.short}`.toLowerCase().includes(needle))
      const selected = history.selectedHash === null
        ? null
        : history.commits.find(commit => commit.hash === history.selectedHash) ?? null

      return h('div', { className: 'dsc-history' },
        h('div', { key: 'head', className: 'dsc-right-head' },
          h(IconButton, { key: 'back', title: t('back'), onClick: () => controller.closeHistory() }, Icons.chevron(13)),
          h('span', { key: 'title', className: 'dsc-path', title: `${history.repoName} · ${history.branch}` }, `${history.repoName} · ${history.branch}`),
          h('span', { key: 'count', className: 'dsc-pill' }, String(history.commits.length)),
          h('input', {
            key: 'search',
            className: 'dsc-input dsc-history-search',
            value: search,
            placeholder: t('searchCommits'),
            spellCheck: false,
            onChange: event => setSearch(event.target.value),
          }),
          h('button', {
            key: 'hide',
            type: 'button',
            className: 'dsc-btn',
            title: t('hideMerges'),
            'aria-pressed': hideMerges === true,
            onClick: () => { void controller.setHideMerges(!hideMerges) },
          },
            h('span', { className: 'dsc-switch', 'data-on': hideMerges === true ? 'true' : 'false' }),
            t('hideMerges')),
          h(IconButton, { key: 'refresh', title: t('refresh'), onClick: () => { void controller.refreshHistory() } }, Icons.refresh(13))),
        h('div', { key: 'body', className: 'dsc-history-body' },
          h('div', { key: 'list', className: 'dsc-commit-list' },
            history.loading === true ? h('div', { key: 'loading', className: 'dsc-note', style: { padding: '8px' } }, t('loading')) : null,
            history.error !== null && history.error !== undefined ? h('div', { key: 'error', className: 'dsc-error', style: { margin: '8px' } }, history.error) : null,
            commits.length === 0 && history.loading !== true
              ? h('div', { key: 'empty', className: 'dsc-note', style: { padding: '8px' } }, t('noCommits'))
              : null,
            commits.map(commit => h('div', {
              key: commit.hash,
              className: `dsc-commit-row${commit.hash === history.selectedHash ? ' dsc-commit-active' : ''}`,
              onClick: () => { void controller.selectCommit(commit) },
            },
              h('div', { key: 'top', className: 'dsc-commit-top' },
                h('button', {
                  key: 'hash',
                  type: 'button',
                  className: 'dsc-hash',
                  title: t('copyHash'),
                  onClick: event => {
                    event.stopPropagation()
                    void controller.copyHash(commit.hash)
                  },
                }, commit.short),
                commit.isMerge === true ? h('span', { key: 'merge', className: 'dsc-tag dsc-merge-tag' }, t('mergeTag')) : null,
                h('span', { key: 'subject', className: 'dsc-commit-subject', title: commit.subject }, commit.subject)),
              h('div', { key: 'meta', className: 'dsc-commit-meta' }, `${commit.author} · ${formatRelativeTime(commit.timestamp, t)}`))),
            history.hasMore === true
              ? h('button', {
                key: 'more',
                type: 'button',
                className: 'dsc-btn',
                style: { margin: '8px' },
                disabled: history.loadingMore === true,
                onClick: () => { void controller.loadMoreHistory() },
              }, history.loadingMore === true ? t('loading') : t('loadMore'))
              : null),
          h('div', { key: 'detail', className: 'dsc-commit-detail' },
            selected === null
              ? h('div', { key: 'hint', className: 'dsc-empty', style: { height: 'auto', padding: '28px 12px' } }, t('selectCommitHint'))
              : h(React.Fragment, null,
                h('div', { key: 'head', className: 'dsc-commit-detail-head' },
                  h('span', { className: 'dsc-hash' }, selected.short),
                  selected.isMerge === true ? h('span', { className: 'dsc-tag dsc-merge-tag' }, t('mergeTag')) : null,
                  h('span', { className: 'dsc-commit-subject' }, selected.subject)),
                h('div', { key: 'files', className: 'dsc-commit-files' },
                  h('div', { key: 'title', className: 'dsc-left-head' }, t('commitFiles'), h('span', { className: 'dsc-count', style: { marginLeft: 'auto' } }, String(history.files.length))),
                  history.filesLoading === true ? h('div', { key: 'loading', className: 'dsc-note', style: { padding: '4px 8px' } }, t('loading')) : null,
                  history.files.map(file => h('button', {
                    key: `${file.status}:${file.path}`,
                    type: 'button',
                    className: `dsc-file${history.diff !== null && history.diff.path === file.path ? ' dsc-file-active' : ''}`,
                    title: file.path,
                    onClick: () => { void controller.openCommitFile(selected.hash, file.path) },
                  },
                    h(FileIcon, { key: 'icon', name: file.path }),
                    h('span', { className: 'dsc-file-name' }, file.origPath === null || file.origPath === undefined ? file.path : `${file.origPath} → ${file.path}`),
                    h('span', { key: 'st', className: `dsc-st ${statusClass(file.status)}` }, file.status)))),
                h('div', { key: 'diff', className: 'dsc-commit-diff' },
                  history.diff === null ? null : h(React.Fragment, null,
                    h('div', { key: 'head', className: 'dsc-right-head' },
                      h('span', { className: 'dsc-path', title: history.diff.path }, history.diff.path),
                      h('span', { className: 'dsc-pill' }, t('readonly')),
                      h('span', { className: 'dsc-pill', style: { color: 'var(--dsc-ok)' } }, `+${history.diff.added ?? 0}`),
                      h('span', { className: 'dsc-pill', style: { color: 'var(--dsc-danger)' } }, `-${history.diff.removed ?? 0}`),
                      history.diff.truncated === true ? h('span', { className: 'dsc-pill' }, t('truncated')) : null),
                    h('div', { key: 'body', className: 'dsc-commit-diff-body' },
                      history.diff.loading === true ? h('div', { className: 'dsc-note', style: { padding: '10px' } }, t('loading')) : null,
                      history.diff.error !== null && history.diff.error !== undefined ? h('div', { className: 'dsc-error', style: { margin: '10px' } }, history.diff.error) : null,
                      h(DiffRows, { rows: diffRows }))))))))
    }

    /**
     * 文件行右键菜单：位置自动收进视口，点外部 / 按 Esc / 滚动都会关闭。
     * @param {{ menu: object, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function ContextMenu({ menu, controller, t }) {
      const ref = React.useRef(null)
      const [position, setPosition] = React.useState({ left: menu.x, top: menu.y })
      React.useEffect(() => {
        const node = ref.current
        if (node === null) return
        const width = node.offsetWidth || 208
        const height = node.offsetHeight || 180
        const margin = 8
        setPosition({
          left: Math.max(margin, Math.min(menu.x, window.innerWidth - width - margin)),
          top: Math.max(margin, Math.min(menu.y, window.innerHeight - height - margin)),
        })
      }, [menu.x, menu.y])
      React.useEffect(() => {
        const onPointerDown = event => {
          if (ref.current !== null && ref.current.contains(event.target)) return
          controller.closeContextMenu()
        }
        const onKeyDown = event => { if (event.key === 'Escape') controller.closeContextMenu() }
        const onScroll = () => controller.closeContextMenu()
        window.addEventListener('mousedown', onPointerDown)
        window.addEventListener('keydown', onKeyDown)
        window.addEventListener('scroll', onScroll, true)
        return () => {
          window.removeEventListener('mousedown', onPointerDown)
          window.removeEventListener('keydown', onKeyDown)
          window.removeEventListener('scroll', onScroll, true)
        }
      }, [controller])

      const repo = { path: menu.repoPath }
      const entry = { path: menu.path, status: menu.status }
      const state = controller.store.getState()
      const preference = state.editor
      const detected = state.editors ?? {}
      // 菜单文字直接反映“这次会用什么打开”，方便一眼确认偏好已生效。
      const effective = preference === 'auto'
        ? (detected.cursor != null ? 'cursor' : (detected.vscode != null ? 'vscode' : 'system'))
        : (preference === 'cursor' || preference === 'vscode' || preference === 'system' ? preference : 'system')
      const editorText = effective === 'cursor'
        ? t('openWithCursor')
        : (effective === 'vscode' ? t('openWithVSCode') : t('openWithSystem'))
      const item = (key, label) => h('button', {
        key,
        type: 'button',
        className: 'dsc-menu-item',
        onClick: event => {
          event.stopPropagation()
          controller.closeContextMenu()
          return label.run()
        },
      }, label.icon ?? null, label.text)

      // 「打开方式」直接读 DSH 官方 desktopFiles 的应用列表（含图标），与官方菜单一致。
      const applications = Array.isArray(menu.applications) ? menu.applications : []
      const applicationsOpen = menu.applicationsOpen === true
      const applicationRow = app => h('button', {
        key: `app-${app.id}`,
        type: 'button',
        className: `dsc-menu-item dsc-app-item${app.default === true ? ' dsc-app-default' : ''}`,
        onClick: event => {
          event.stopPropagation()
          controller.closeContextMenu()
          void controller.openWithApplication(repo, menu.path, app.id, app.name)
        },
      },
        h('span', { key: 'icon', className: 'dsc-app-icon', 'aria-hidden': true },
          app.icon === null ? h('span', { className: 'dsc-app-icon-fallback' }) : h('img', { src: app.icon, alt: '' })),
        h('span', { key: 'name', className: 'dsc-app-name' }, app.name))
      const applicationsPanel = !applicationsOpen ? null : h('div', { key: 'apps', className: 'dsc-app-list' },
        menu.applications === null
          ? h('div', { className: 'dsc-app-hint' }, t('openWithLoading'))
          : (applications.length === 0
            ? h('div', { className: 'dsc-app-hint' }, t('openWithEmpty'))
            : applications.map(applicationRow)))

      return h('div', {
        ref,
        className: 'dsc-context-menu',
        role: 'menu',
        style: { left: `${position.left}px`, top: `${position.top}px` },
        onContextMenu: event => event.preventDefault(),
      },
        item('relative', { text: t('copyRelativePath'), run: () => { void controller.copyPath(repo, menu.path, false) } }),
        item('absolute', { text: t('copyAbsolutePath'), run: () => { void controller.copyPath(repo, menu.path, true) } }),
        h('div', { key: 'sep-1', className: 'dsc-menu-sep' }),
        item('reveal', { text: t('revealInFolder'), run: () => { void controller.revealFile(repo, menu.path) } }),
        h('button', {
          key: 'open-with',
          type: 'button',
          className: 'dsc-menu-item dsc-menu-group',
          'aria-expanded': applicationsOpen,
          onClick: event => {
            event.stopPropagation()
            controller.toggleApplications()
          },
        },
          h('span', { key: 'text', className: 'dsc-menu-group-text' }, t('openWith')),
          h('span', { key: 'caret', className: 'dsc-menu-caret' }, applicationsOpen ? '▾' : '▸')),
        applicationsPanel,
        // 系统应用列表拿不到时，保留按偏好直接打开的那一项。
        applications.length === 0
          ? item('editor', { text: editorText, run: () => { void controller.openInEditor(repo, menu.path) } })
          : null,
        h('div', { key: 'sep-2', className: 'dsc-menu-sep' }),
        item('ignore', { text: t('addToGitignore'), run: () => controller.openIgnoreDialog(repo, entry) }))
    }

    /**
     * 「加入 .gitignore」确认框。
     * @param {{ dialog: object, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function IgnoreDialog({ dialog, controller, t }) {
      const dot = dialog.path.lastIndexOf('.')
      const slash = dialog.path.lastIndexOf('/')
      const extension = dot > slash + 1 ? `*${dialog.path.slice(dot)}` : ''
      return h('div', { className: 'dsc-mask', onClick: () => controller.closeIgnoreDialog() },
        h('div', { className: 'dsc-modal', role: 'dialog', 'aria-modal': true, onClick: event => event.stopPropagation() },
          h('div', { className: 'dsc-modal-title' }, t('ignoreTitle')),
          dialog.status !== 'U' ? h('div', { className: 'dsc-error' }, t('ignoreTrackedWarning')) : null,
          h('div', { className: 'dsc-add-row' },
            h('button', {
              type: 'button',
              className: 'dsc-btn',
              onClick: () => { void controller.confirmIgnore('file') },
            }, t('ignoreFile', { path: dialog.path })),
            extension === '' ? null : h('button', {
              type: 'button',
              className: 'dsc-btn',
              onClick: () => { void controller.confirmIgnore('extension') },
            }, t('ignoreExtension', { pattern: extension }))),
          h('div', { className: 'dsc-modal-actions' },
            h('button', { type: 'button', className: 'dsc-btn', onClick: () => controller.closeIgnoreDialog() }, t('cancel')))))
    }

    /**
     * 外部工具设置：编辑器偏好（自动 / Cursor / VS Code / 系统默认）。
     * @param {{ state: any, controller: object, t: Function }} props 属性。
     * @returns {object} 元素。
     */
    function SettingsDialog({ state, controller, t }) {
      const options = [
        ['auto', t('editorAuto')],
        ['cursor', t('editorCursor')],
        ['vscode', t('editorCode')],
        ['system', t('editorSystem')],
      ]
      const detected = Object.entries(state.editors ?? {})
        .filter(([, value]) => typeof value === 'string' && value !== '')
        .map(([id]) => (id === 'cursor' ? 'Cursor' : 'VS Code'))
      return h('div', { className: 'dsc-mask', onClick: () => controller.closeSettings() },
        h('div', { className: 'dsc-modal', role: 'dialog', 'aria-modal': true, onClick: event => event.stopPropagation() },
          h('div', { className: 'dsc-modal-title' }, t('externalTools')),
          h('div', { className: 'dsc-modal-text' }, t('editorPreference')),
          h('div', { className: 'dsc-list' }, options.map(([value, label]) => h('button', {
            key: value,
            type: 'button',
            className: `dsc-radio${state.editor === value ? ' dsc-radio-active' : ''}`,
            'aria-pressed': state.editor === value,
            onClick: () => { void controller.setEditor(value) },
          },
            h('span', {
              key: 'dot',
              className: 'dsc-radio-dot',
              'data-on': state.editor === value ? 'true' : 'false',
            }),
            h('span', { key: 'label', className: 'dsc-radio-label' }, label)))),
          h('div', { className: 'dsc-note' }, detected.length === 0 ? t('editorsNone') : t('editorsDetected', { list: detected.join(', ') })),
          h('div', { className: 'dsc-note' }, t(state.desktopService === true ? 'desktopOfficial' : 'desktopBuiltin')),
          h('div', { className: 'dsc-modal-actions' },
            h('button', { type: 'button', className: 'dsc-btn', onClick: () => controller.closeSettings() }, t('close')))))
    }

    /**
     * 主面板：顶部工具栏 + 左侧列表 + 右侧 Diff。
     * @param {{ sourceControl: object }} props 属性。
     * @returns {object} 元素。
     */
    function SourceControlPanel(props) {
      const controller = props.sourceControl
      const state = useSnapshot(controller.store)
      const runtime = controller.runtime
      const t = runtime.t
      useLocaleTick(runtime)
      React.useEffect(() => { void controller.boot() }, [controller])
      React.useEffect(() => {
        if (state.menu === null) return undefined
        const close = () => controller.closeMenu()
        const timer = window.setTimeout(() => {
          window.addEventListener('click', close)
          window.addEventListener('keydown', close)
        }, 0)
        return () => {
          window.clearTimeout(timer)
          window.removeEventListener('click', close)
          window.removeEventListener('keydown', close)
        }
      }, [state.menu, controller])
      React.useEffect(() => {
        const onKey = event => {
          if (event.key !== 'Escape') return
          if (state.confirm !== null) controller.closeConfirm()
          else if (state.contextMenu !== null) controller.closeContextMenu()
          else if (state.ignoreDialog !== null) controller.closeIgnoreDialog()
          else if (state.settingsDialog === true) controller.closeSettings()
          else if (state.branches !== null) controller.closeBranches()
          else if (state.directoryDialog === true) controller.closeDirectoryDialog()
          else if (state.diffSelection !== null) controller.clearLineSelection()
          else if (state.selection !== null) controller.clearSelection()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [state.confirm, state.contextMenu, state.ignoreDialog, state.settingsDialog, state.branches, state.directoryDialog, state.diffSelection, state.selection, controller])

      /**
       * 拖动分隔条调整左栏宽度。
       * @param {object} event 指针事件。
       */
      const startResize = event => {
        event.preventDefault()
        const startX = event.clientX
        const startWidth = controller.store.getState().leftWidth
        const move = e => controller.setLeftWidth(startWidth + (e.clientX - startX))
        const up = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          controller.persistLeftWidth()
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }

      const repos = state.repositories
      const selection = state.selection
      const selectedRepo = selection === null ? undefined : repos.find(repo => repo.path === selection.repoPath)
      const overviewRepo = selectedRepo !== undefined
        ? selectedRepo
        : (state.overviewRepo === null ? undefined : repos.find(repo => repo.path === state.overviewRepo))

      const toolbar = h('div', { key: 'toolbar', className: 'dsc-topbar' },
        h('span', { key: 'title', className: 'dsc-title' }, t('panel')),
        h('span', { key: 'total', className: 'dsc-total', title: t('overviewChanges') }, String(state.total)),
        h('select', {
          key: 'scope',
          className: 'dsc-select',
          title: t('scope'),
          value: state.scope,
          onChange: event => { void controller.selectScope(event.target.value) },
        },
          h('option', { key: 'all', value: 'all' }, t('allWorkspaces')),
          state.scopes.map(scope => h('option', { key: scope.id, value: scope.id }, `${scope.title} — ${scope.path}`))),
        h('button', { key: 'dirs', type: 'button', className: 'dsc-btn', onClick: () => controller.openDirectoryDialog() }, Icons.folder(12), t('manageDirectories')),
        h('span', { key: 'strategy', style: { position: 'relative' } },
          h('button', {
            type: 'button',
            className: 'dsc-btn',
            title: t('pullStrategy'),
            onClick: () => controller.openMenu('strategy'),
          },
            state.pullStrategy === 'merge' ? Icons.merge(12) : Icons.branch(12),
            state.pullStrategy === 'merge' ? 'Merge' : 'Rebase',
            Icons.chevron(10, true)),
          state.menu !== 'strategy' ? null : h('div', { className: 'dsc-menu dsc-menu-right' },
            h('button', {
              key: 'rebase',
              type: 'button',
              className: 'dsc-menu-item',
              onClick: () => { void controller.setPullStrategy('rebase') },
            }, state.pullStrategy === 'rebase' ? '✓' : '', t('strategyRebase')),
            h('button', {
              key: 'merge',
              type: 'button',
              className: 'dsc-menu-item',
              onClick: () => { void controller.setPullStrategy('merge') },
            }, state.pullStrategy === 'merge' ? '✓' : '', t('strategyMerge')))),
        h('button', {
          key: 'only-changed',
          type: 'button',
          className: 'dsc-btn',
          title: t('onlyChangedTip'),
          'aria-pressed': state.onlyChanged === true,
          onClick: () => controller.setOnlyChanged(!state.onlyChanged),
        },
          h('span', { className: 'dsc-switch', 'data-on': state.onlyChanged === true ? 'true' : 'false' }),
          t('onlyChanged')),
        h('span', { key: 'spacer', className: 'dsc-spacer' }),
        h(IconButton, { key: 'external', title: t('externalTools'), onClick: () => controller.openSettings() }, Icons.settings(14)),
        h(IconButton, { key: 'refresh', title: t('refresh'), onClick: () => { void controller.refresh() } }, Icons.refresh(14)),
        h(IconButton, { key: 'expand', title: t('expandAll'), onClick: () => controller.setAllExpanded(true) }, Icons.expand(14)),
        h(IconButton, { key: 'collapse', title: t('collapseAll'), onClick: () => controller.setAllExpanded(false) }, Icons.collapse(14)),
        h(IconButton, { key: 'tree', title: t('viewTree'), active: state.view === 'tree', onClick: () => controller.setView('tree') }, Icons.tree(14)),
        h(IconButton, { key: 'list', title: t('viewList'), active: state.view === 'list', onClick: () => controller.setView('list') }, Icons.list(14)))

      const summaryParts = [
        t('scanned', { count: state.scanned.length }),
        t('found', { count: repos.length }),
      ]
      if (state.missing.length > 0) summaryParts.push(t('missing', { count: state.missing.length }))
      const summary = h('div', { key: 'summary', className: 'dsc-summary' },
        summaryParts.map((part, index) => [
          index === 0 ? null : h('span', { key: `dot-${index}`, className: 'dsc-dot' }),
          h('span', { key: `part-${index}` }, part),
        ]),
        state.loading ? h('span', { key: 'loading', style: { marginLeft: 'auto' } }, t('scanning')) : null,
        state.error === null ? null : h('span', { key: 'error', style: { color: 'var(--dsc-danger)', marginLeft: 'auto' } }, state.error))

      // 排序：有改动 → 待推送/有储藏 → 干净；同级按仓库名；「仅看有改动」再过滤一层。
      const visibleRepos = filterRepositories(sortRepositories(repos), state.onlyChanged)
      const stashRepo = state.stashDialog === null
        ? undefined
        : repos.find(repo => repo.path === state.stashDialog.repoPath)

      const left = h('aside', { key: 'left', className: 'dsc-left', style: { width: `${state.leftWidth}px` } },
        h('div', { className: 'dsc-left-scroll' },
          h('div', { className: 'dsc-left-head' },
            h('span', null, t('panel')),
            state.onlyChanged
              ? h('span', { className: 'dsc-tag', title: t('onlyChangedTip') }, t('onlyChanged'))
              : null,
            h('span', { className: 'dsc-count', style: { marginLeft: 'auto' } }, `${visibleRepos.length}/${repos.length}`)),
          visibleRepos.length === 0 && !state.loading
            ? h('div', { className: 'dsc-empty', style: { height: 'auto', paddingTop: '28px' } },
              h('div', { className: 'dsc-empty-title' }, repos.length === 0 ? t('emptyTitle') : t('noChangedRepos')),
              h('div', null, repos.length === 0 ? t('emptyHint') : t('onlyChangedTip')))
            : visibleRepos.map(repo => h(RepositoryCard, { key: repo.path, repo, state, controller, t }))))

      const rightContent = state.history !== null
        ? h(HistoryPanel, { key: 'history', history: state.history, hideMerges: state.historyHideMerges, controller, t })
        : (state.diff !== null
          ? h(DiffPane, { key: 'diff', diff: state.diff, controller, t, repo: selectedRepo, selection: state.diffSelection })
          : (overviewRepo !== undefined
          ? h(RepoOverview, { key: 'overview', repo: overviewRepo, controller, t })
          : h('div', { key: 'placeholder', className: 'dsc-empty' },
            h('div', { className: 'dsc-empty-title' }, t('selectFileTitle')),
            h('div', null, t('selectFileHint')),
            h('div', { className: 'dsc-note' }, t('scanned', { count: state.scanned.length })))))

      const body = h('div', { key: 'body', className: 'dsc-main' },
        left,
        h('div', {
          key: 'resizer',
          className: 'dsc-resizer',
          role: 'separator',
          'aria-orientation': 'vertical',
          onPointerDown: startResize,
        }),
        h('main', { key: 'right', className: 'dsc-right' }, rightContent))

      return h('div', { className: 'dsc-root' },
        h('style', { key: 'style' }, STYLES),
        toolbar,
        summary,
        body,
        state.directoryDialog ? h(DirectoryDialog, { key: 'dirs', state, controller, t }) : null,
        state.stashDialog !== null && stashRepo !== undefined
          ? h(StashDialog, { key: 'stash-dialog', repo: stashRepo, controller, t })
          : null,
        state.confirm !== null ? h(ConfirmDialog, { key: 'confirm', confirm: state.confirm, controller, t }) : null,
        state.branches !== null ? h(BranchDialog, { key: 'branches', branches: state.branches, controller, t }) : null,
        state.contextMenu !== null ? h(ContextMenu, { key: 'context-menu', menu: state.contextMenu, controller, t }) : null,
        state.ignoreDialog !== null ? h(IgnoreDialog, { key: 'ignore-dialog', dialog: state.ignoreDialog, controller, t }) : null,
        state.settingsDialog === true ? h(SettingsDialog, { key: 'settings-dialog', state, controller, t }) : null,
        h('div', { key: 'toasts', className: 'dsc-toasts' }, state.toasts.map(item => h('div', {
          key: item.id,
          className: `dsc-toast dsc-toast-${item.tone}`,
        }, item.text))))
    }

    /**
     * 侧边栏入口图标。
     * @param {{ size: number }} props 属性。
     * @returns {object} 元素。
     */
    function PanelIcon({ size }) {
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: size, height: size } }, Icons.branch(size))
    }

    /**
     * 侧边栏入口的未提交改动数角标。
     * @returns {object | null} 元素。
     */
    function PanelBadge() {
      const runtime = panelRuntime
      const store = runtime === null ? EMPTY_STORE : runtime.controller.store
      const total = useSnapshot(store).total
      React.useEffect(() => { if (runtime !== null) void runtime.controller.boot() }, [runtime])
      if (!(total > 0)) return null
      return h('span', {
        title: `${runtime.t('panel')}: ${total}`,
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: '15px',
          height: '15px',
          padding: '0 3px',
          borderRadius: '8px',
          background: 'var(--dsw-alias-brand-primary, #3b82f6)',
          color: 'var(--dsw-alias-label-on-color, #fff)',
          fontSize: '9.5px',
          fontWeight: 700,
          lineHeight: '15px',
          fontVariantNumeric: 'tabular-nums',
          boxShadow: '0 0 0 1.5px var(--dsw-specific-sidebar-fill, transparent)',
        },
      }, total > 99 ? '99+' : String(total))
    }

    /** 面板运行时句柄（apply 时赋值，供图标/角标组件读取）。 */
    let panelRuntime = null

    /** 运行时尚未就绪时的空状态，保证 Hook 调用顺序稳定。 */
    const EMPTY_STORE = createStore({ total: 0 })

    /**
     * 订阅 locale，使闭包里的 `t` 变化后组件重新渲染。
     * @param {{ locale: object }} runtime 运行时。
     * @returns {number} 版本号。
     */
    function useLocaleTick(runtime) {
      const [tick, setTick] = React.useState(0)
      React.useEffect(() => runtime.locale.subscribe(() => setTick(value => value + 1)), [runtime])
      return tick
    }

    // ------------------------------------------------------------------ 插件

    return {
      inject: ['slots', 'locale'],
      /**
       * 注册面板入口、角标与主面板。
       * @param {object} ctx Client 上下文。
       */
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'source-control: dictionaries')
        const runtime = { t: ctx.locale.bind(NS), locale: ctx.locale, controller: null }
        const controller = createController({ get t() { return runtime.t }, locale: ctx.locale })
        runtime.controller = controller
        controller.runtime = runtime
        panelRuntime = runtime
        ctx.effect(() => () => {
          controller.dispose()
          panelRuntime = null
        }, 'source-control: runtime')

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          locale: NS,
          label: () => runtime.t('panel'),
        }, PanelIcon))

        ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
          name: 'sidebar.panellist.trailing',
          id: PANEL_ID,
          order: 0,
        }, PanelBadge))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ sourceControl: controller }),
        }, SourceControlPanel))
      },
    }
  },
})
