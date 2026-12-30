/**
 * 浏览器半的渲染冒烟测试：用假 React 与真实宿主端数据驱动面板组件，确认
 * 双栏布局、主题令牌、工作区筛选/管理目录、仓库卡片、更改树、右侧 Diff 都能渲染。
 *
 * 运行：node test/client-render.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsc-render-'))
try {
process.env.DSH_PROFILE_DIR = path.join(root, 'profile')

const { discoverRepositories, readRepositoryStatus } = await import('../src/host/repos.js')
const { createGitRunner } = await import('../src/host/git.js')
const { buildFileDiff } = await import('../src/host/diff.js')

const exec = promisify(execFile)
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 在指定目录执行 git。 */
async function git(cwd, args) {
  const { stdout } = await exec('git', ['-c', 'core.quotepath=false', ...args], { cwd, windowsHide: true })
  return stdout
}

/** 创建已初始化并提交一次的仓库。 */
async function initRepository(directory) {
  await fsp.mkdir(directory, { recursive: true })
  await git(directory, ['init', '-q', '-b', 'master'])
  await git(directory, ['config', 'user.email', 'test@example.com'])
  await git(directory, ['config', 'user.name', 'Test'])
  await git(directory, ['config', 'commit.gpgsign', 'false'])
  await fsp.writeFile(path.join(directory, 'README.md'), '# demo\n', 'utf8')
  await git(directory, ['add', '-A'])
  await git(directory, ['commit', '-q', '-m', 'chore: init'])
}

// 两个独立工作区：alpha 里嵌套改动，beta 根目录即仓库
const workspaceA = path.join(root, 'ws-alpha')
const workspaceB = path.join(root, 'ws-beta')
const repoA = path.join(workspaceA, 'alpha')
await initRepository(repoA)
await initRepository(workspaceB)
await fsp.mkdir(path.join(repoA, 'src', 'config'), { recursive: true })
await fsp.writeFile(path.join(repoA, 'src', 'config', 'app.config.js'), 'export default {}\n', 'utf8')
await fsp.writeFile(path.join(repoA, 'README.md'), '# demo\nchanged\n', 'utf8')
await fsp.writeFile(path.join(repoA, 'staged.md'), 'staged\n', 'utf8')
await git(repoA, ['add', 'staged.md'])

const gitRunner = createGitRunner()
const scopes = [
  { id: 'workspace:w-a', title: 'alpha-ws', path: workspaceA, kind: 'workspace' },
  { id: 'workspace:w-b', title: 'beta-ws', path: workspaceB, kind: 'workspace' },
  { id: 'manual:x', title: 'manual-dir', path: path.join(root, 'manual'), kind: 'manual' },
]
const repositories = []
for (const entry of [workspaceA, workspaceB]) {
  for (const repository of await discoverRepositories(entry, { maxDepth: 2 })) {
    const status = await readRepositoryStatus(gitRunner, repository)
    repositories.push({
      ...status,
      workspacePath: entry,
      workspaceTitle: entry === workspaceA ? 'alpha-ws' : 'beta-ws',
      workspaceKind: 'workspace',
      stashes: [],
      rebase: { inProgress: false, conflicts: [] },
      merge: { inProgress: false, conflicts: [] },
    })
  }
}
// 合成一个「干净但有待推送 + 两条储藏」的仓库，用来覆盖排序/筛选/储藏分组。
const nowSeconds = Math.floor(Date.now() / 1000)
/** 提交历史用的两条记录：普通提交 + 合并提交。 */
const normalCommit = {
  hash: 'abc1234def5678',
  short: 'abc1234',
  subject: 'feat: 中文提交标题',
  author: 'Tester',
  relative: '1 hour ago',
  timestamp: nowSeconds - 3600,
  parents: ['parent1'],
  isMerge: false,
}
const mergeCommit = {
  hash: 'def5678abc1234',
  short: 'def5678',
  subject: "Merge branch 'topic'",
  author: 'Tester',
  relative: '2 hours ago',
  timestamp: nowSeconds - 7200,
  parents: ['parent1', 'parent2'],
  isMerge: true,
}
const gammaStashes = [
  { index: 0, ref: 'stash@{0}', timestamp: nowSeconds - 600, message: '中文储藏备注' },
  { index: 1, ref: 'stash@{1}', timestamp: nowSeconds - 90000, message: '旧储藏' },
]
repositories.push({
  name: 'gamma',
  path: path.join(root, 'gamma-repo'),
  primary: false,
  workspacePath: workspaceA,
  workspaceTitle: 'alpha-ws',
  workspaceKind: 'workspace',
  branch: 'master',
  detached: false,
  upstream: 'origin/master',
  ahead: 2,
  behind: 0,
  staged: [],
  changes: [],
  total: 0,
  stashes: gammaStashes,
  rebase: { inProgress: false, conflicts: [] },
})
// 完全干净、无储藏、无待推送的仓库：排序沉底。
repositories.push({
  name: 'delta',
  path: path.join(root, 'delta-repo'),
  primary: false,
  workspacePath: workspaceB,
  workspaceTitle: 'beta-ws',
  workspaceKind: 'workspace',
  branch: 'master',
  detached: false,
  upstream: 'origin/master',
  ahead: 0,
  behind: 0,
  staged: [],
  changes: [],
  total: 0,
  stashes: [],
  rebase: { inProgress: false, conflicts: [] },
})
// 行数统计由宿主端 numstat 提供，这里给真实条目补上确定值。
for (const repo of repositories) {
  for (const entry of repo.staged) {
    entry.additions = entry.path === 'staged.md' ? 5 : 1
    entry.deletions = 0
  }
  for (const entry of repo.changes) {
    entry.additions = entry.path === 'README.md' ? 2 : 1
    entry.deletions = entry.path === 'README.md' ? 1 : 0
  }
}
const routes = {
  bootstrap: { scopes, defaultScope: 'all', pullStrategy: 'rebase', editor: 'auto', editors: { cursor: null, vscode: null }, hasModel: true, limits: { maxDiffChars: 12_000, pollIntervalMs: 0, maxScanDepth: 2 }, store: '/tmp/directories.json' },
  status: {
    scope: 'all',
    scopes,
    scanned: scopes.slice(0, 2),
    missing: [],
    repositories,
    total: repositories.reduce((sum, repo) => sum + repo.total, 0),
  },
  repoStatus: payload => ({
    repository: repositories.find(repo => repo.path === payload?.repo) ?? null,
  }),
  diff: await buildFileDiff(gitRunner, repoA, 'README.md'),
  stashDiff: {
    ref: 'stash@{0}',
    index: 0,
    message: '中文储藏备注',
    timestamp: nowSeconds - 600,
    text: 'diff --git a/s.txt b/s.txt\n@@ -1 +1 @@\n-old line\n+new line\n',
    added: 1,
    removed: 1,
    truncated: false,
  },
  branches: {
    current: 'master',
    detached: false,
    oid: '',
    rebaseInProgress: false,
    local: [
      { name: 'master', timestamp: nowSeconds - 60, sha: 'aaaaaaa', current: true },
      { name: 'feature/中文', timestamp: nowSeconds - 3600, sha: 'bbbbbbb', current: false },
    ],
    remote: [
      { name: 'origin/master', timestamp: nowSeconds - 60, sha: 'aaaaaaa', remote: 'origin' },
      { name: 'origin/remote-only', timestamp: nowSeconds - 7200, sha: 'ccccccc', remote: 'origin' },
    ],
  },
  history: payload => ({
    branch: 'master',
    detached: false,
    oid: '',
    hasMore: false,
    commits: payload?.includeMerges === true ? [normalCommit, mergeCommit] : [normalCommit],
  }),
  commitFiles: {
    hash: 'def5678',
    files: [
      { status: 'M', path: 'README.md', origPath: null },
      { status: 'A', path: 'new.txt', origPath: null },
    ],
  },
  commitDiff: {
    text: 'diff --git a/README.md b/README.md\n@@ -1 +1 @@\n-from base\n+to head\n',
    added: 1,
    removed: 1,
    truncated: false,
    path: 'README.md',
  },
  // DSH 官方 desktopFiles 的「打开方式」列表（含图标 data URL）。
  revealFile: { ok: true, via: 'desktop', path: 'README.md', absolutePath: 'D:\\repo\\README.md' },
  fileApplications: {
    applications: [
      { id: 'code.exe', name: 'Visual Studio Code', default: true, icon: 'data:image/png;base64,iVBORw0KGgo=' },
      { id: 'notepad.exe', name: '记事本', default: false, icon: null },
    ],
    desktopAvailable: true,
    path: 'README.md',
    absolutePath: 'D:\\repo\\README.md',
  },
}

// ------------------------------------------------------------ 假浏览器环境
let captured = null
/** 复制路径的断言用。 */
const clipboardLog = []
const windowListeners = new Map()
const fakeWindow = {
  __ModuleLoader__: { load(spec) { captured = spec } },
  localStorage: { getItem: () => null, setItem: () => {} },
  navigator: { clipboard: { writeText: async text => { clipboardLog.push(text) } } },
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener: (name, fn) => {
    if (!windowListeners.has(name)) windowListeners.set(name, new Set())
    windowListeners.get(name).add(fn)
  },
  removeEventListener: (name, fn) => {
    windowListeners.get(name)?.delete(fn)
  },
  // toast / 菜单等内部用 window.setTimeout，这里接真实定时器以便 await。
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: id => clearTimeout(id),
  setInterval: () => 0,
  clearInterval: () => {},
}
const fakeDocument = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} }
/** 记录客户端调用了哪些宿主端动作，并可让指定动作失败。 */
const callLog = []
/** 同时记录动作参数，供「隐藏 Merge 是否真的带给宿主」这类断言使用。 */
const calls = []
const failActions = new Set()
const fakeFetch = async (url, init) => {
  assert.equal(init?.headers?.['x-dsh-source-control'], '1', '请求必须携带 CSRF 自定义头')
  assert.equal(init?.headers?.['content-type'], 'application/json', '请求必须带 application/json')
  const action = String(url).split('/').pop()
  let payload = {}
  try {
    payload = init?.body ? JSON.parse(init.body) : {}
  } catch {
    payload = {}
  }
  callLog.push(action)
  calls.push({ action, payload })
  if (failActions.has(action)) {
    return { status: 400, json: async () => ({ ok: false, error: { code: 'rebase-conflict', message: '拉取时变基冲突，已停止（不会推送）。冲突文件：README.md' } }) }
  }
  const route = routes[action]
  const value = await (typeof route === 'function' ? route(payload) : route)
  return { status: 200, json: async () => ({ ok: true, value: value ?? {} }) }
}

const node = (type, props, children) => ({ type, props: props ?? {}, children })
const fakeReact = {
  Component: class FakeComponent {
    constructor(props) { this.props = props; this.state = {} }
    render() { return this.props.children ?? null }
  },
  memo(fn) { return fn },
  createElement(type, props, ...children) { return node(type, props, children) },
  Fragment: Symbol.for('fragment'),
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
  useEffect() {},
  useMemo(factory) { return factory() },
  useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
  useRef(value) { return { current: value } },
  useCallback(fn) { return fn },
  useId() { return 'id' },
}

const source = fs.readFileSync(path.join(packageRoot, 'client.js'), 'utf8')
const run = new Function(
  'window', 'document', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  `${source}\n//# sourceURL=client.js`,
)
run(fakeWindow, fakeDocument, fakeFetch, () => 0, () => {}, () => 0, () => {})

const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
assert.equal(captured?.id, pkg.name)
assert.equal(captured?.id, '@lumiacgn/dsh-source-control')
/** 官方 primitives 的替身：记录官方图标/菜单被调用的次数与参数。 */
const iconLog = []
const menuLog = []
const fakeIcon = name => props => {
  if (name === 'FileTypeIcon') iconLog.push({ path: props.path, size: props.size })
  return node(`icon:${name}`, props, [])
}
const fakePrimitives = {
  FileTypeIcon: fakeIcon('FileTypeIcon'),
  Menu: props => {
    menuLog.push(props)
    return node('dsh-menu', {}, props.items.map(item => (
      item.type === 'separator'
        ? node('dsh-menu-separator', { id: item.id }, [])
        : node('dsh-menu-item', { id: item.id, label: item.label, danger: item.danger, submenu: item.submenu }, [])
    )))
  },
}
for (const name of ['IconPanelLeftOutlineRegular', 'IconRightUpOutlineRegular', 'IconFolderOpenOutlineRegular', 'IconCopyOutlineRegular', 'IconPlusOutlineRegular', 'IconCheckOutlineRegular', 'IconTrashOutlineRegular', 'IconEyeOffOutlineRegular', 'IconQuoteOutlineRegular', 'IconCodeOutlineRegular']) {
  fakePrimitives[name] = fakeIcon(name)
}
const plugin = captured.factory(id => (id === 'react' ? fakeReact : (id === '@deepseek-ai/dsh-client-ui-primitives/client' ? fakePrimitives : {})))
assert.deepEqual(plugin.inject, ['slots', 'locale'])

const registrations = []
let dictionary = {}
/** 官方服务替身：通知、侧边栏、对话引用、会话列表。 */
const notifyLog = []
const sidebarLog = []
const referenceLog = []
let sessionRoot = ''
const fakeCtx = {
  effect(callback) { callback(); return () => {} },
  get(name) {
    if (name === 'contextMenus') {
      return { notify(text, success) { notifyLog.push({ text, success }) } }
    }
    if (name === 'sessions') {
      return {
        list: {
          getSnapshot: () => ({
            byId: sessionRoot === ''
              ? {}
              : { s1: { id: 's1', retainedBy: { mainView: 1 }, projectionValues: { workingDirectory: sessionRoot } } },
          }),
        },
        binding: () => ({ ctx: {} }),
      }
    }
    if (name === 'sidebarRight') {
      return { openResourceIn(sessionId, address, options) { sidebarLog.push({ sessionId, address, options }) } }
    }
    if (name === 'conversation') {
      return {
        input: {
          for: () => ({
            canInsertReferences: () => true,
            addReferences: refs => { referenceLog.push(refs); return true },
            focus: () => {},
          }),
        },
      }
    }
    return undefined
  },
  locale: {
    register(_namespace, dictionaries) { dictionary = dictionaries.zh; return () => {} },
    bind: () => (key, params) => {
      const value = dictionary[key] ?? key
      return params === undefined ? value : value.replace(/\{(\w+)\}/g, (_, name) => String(params[name]))
    },
    subscribe: () => () => {},
    getLocale: () => ({ id: 'zh' }),
  },
  slots: {
    inject(_key, callback) { callback(); return () => {} },
    register(options, Component) { registrations.push({ options, Component }); return () => {} },
  },
}
plugin.apply(fakeCtx)
assert.deepEqual(registrations.map(item => `${item.options.name}#${item.options.key ?? item.options.id}`), [
  'sidebar.panellist#source-control',
  'sidebar.panellist.trailing#source-control',
  'main#source-control',
])

// ---------------------------------------------------------------- 渲染遍历
function walk(value, visit) {
  if (value === null || value === undefined || typeof value !== 'object') return
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return }
  visit(value)
  if (typeof value.type === 'function') {
    if (value.type.prototype && typeof value.type.prototype.render === 'function') {
      const instance = new value.type({ ...value.props, children: value.children })
      try {
        walk(instance.render(), visit)
      } catch (err) {
        if (typeof value.type.getDerivedStateFromError === 'function') {
          instance.state = { ...instance.state, ...value.type.getDerivedStateFromError(err) }
          walk(instance.render(), visit)
        } else {
          throw err
        }
      }
      return
    }
    walk(value.type({ ...value.props, children: value.children }), visit)
    return
  }
  for (const child of value.children ?? []) walk(child, visit)
}
function textOf(value) {
  if (value === null || value === undefined || value === false || value === true) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(textOf).join('')
  if (typeof value.type === 'function') {
    if (value.type.prototype && typeof value.type.prototype.render === 'function') {
      const instance = new value.type({ ...value.props, children: value.children })
      try {
        return textOf(instance.render())
      } catch (err) {
        if (typeof value.type.getDerivedStateFromError === 'function') {
          instance.state = { ...instance.state, ...value.type.getDerivedStateFromError(err) }
          return textOf(instance.render())
        }
        throw err
      }
    }
    return textOf(value.type({ ...value.props, children: value.children }))
  }
  return (value.children ?? []).map(textOf).join('')
}
function collect(tree, key) {
  const out = []
  walk(tree, item => {
    const value = item.props?.[key]
    if (typeof value === 'string') out.push(value)
  })
  return out
}

const main = registrations.find(item => item.options.name === 'main')
const face = main.options.inject()
const controller = face.sourceControl
await controller.boot()
await new Promise(resolve => setTimeout(resolve, 30))
const state = controller.store.getState()
assert.equal(state.total, 3, '有改动仓库的改动总数')
assert.deepEqual(state.repositories.map(repo => `${repo.workspaceTitle}/${repo.name}`).sort(), ['alpha-ws/alpha', 'alpha-ws/gamma', 'beta-ws/delta', 'beta-ws/ws-beta'])
assert.equal(state.scanned.length, 2)

let tree = main.Component({ ...face })
let text = textOf(tree)
const classNames = collect(tree, 'className')

// 布局：左右双栏 + 可拖动分隔条
assert.ok(classNames.includes('dsc-root'))
assert.ok(classNames.includes('dsc-main'), '应有双栏容器')
assert.ok(classNames.includes('dsc-left'), '左栏存在')
assert.ok(classNames.includes('dsc-right'), '右栏存在')
assert.ok(classNames.includes('dsc-resizer'), '分隔条存在')
const leftPane = (() => { let found = null; walk(tree, item => { if (item.props?.className === 'dsc-left') found = item }); return found })()
assert.match(leftPane?.props?.style?.width ?? '', /^3\d\dp?x$/, '左栏应使用固定像素宽度')

// 顶部：工作区筛选、管理目录、扫描摘要
assert.ok(text.includes('全部工作区'), '筛选应默认全部工作区')
assert.ok(text.includes('管理目录'), '应有管理目录按钮')
assert.ok(text.includes('已扫描 2 个工作区目录'), '应展示扫描到的目录数')
assert.ok(text.includes('发现 4 个仓库'), '应展示发现的仓库数')
assert.equal(collect(tree, 'title').includes('工作区筛选'), true)

// 左侧列表：仓库、分支、分组、压缩目录、悬停提示
assert.ok(text.includes('alpha') && text.includes('ws-beta'))
assert.ok(text.includes('master*'), '有改动时分支带星号')
assert.ok(text.includes('暂存的更改') && text.includes('更改'))
assert.ok(text.includes('src/config/'), '空父目录应压缩')
const placeholders = collect(tree, 'placeholder')
assert.ok(placeholders.includes('消息（Ctrl+Enter 提交到 master）'))
const titles = collect(tree, 'title')
for (const label of ['重新扫描仓库', '展开全部仓库', '折叠全部仓库', '树形视图', '列表视图', '全部取消暂存', '全部丢弃', '全部暂存', '取消暂存', '丢弃更改', '暂存', '拉取', '同步', '更多操作', 'AI 生成提交信息']) {
  assert.ok(titles.includes(label), `悬停提示缺少「${label}」`)
}

// AI 入口只保留一个单色星标图标，且无重复 ✨ Emoji
assert.equal(classNames.includes('dsc-ai'), false, '输入框内的 AI 图标应已移除')
assert.equal(titles.filter(title => title === 'AI 生成提交信息').length, 1, '每个展开的仓库只剩一个 AI 按钮')
assert.equal((text.match(/✨/gu) ?? []).length, 0, 'AI 按钮不再叠加 ✨ Emoji')

// 输入框：单行起步、自适应高度上限、无内部右侧留白、不可手动缩放
const textareas = []
walk(tree, item => { if (item.type === 'textarea') textareas.push(item) })
assert.equal(textareas.length, 1, '默认只有有改动的仓库展开')
for (const area of textareas) {
  assert.equal(area.props.rows, 1, '输入框从 1 行起步')
  assert.equal(typeof area.props.ref, 'object', '输入框应绑定 ref 以自动量高')
}

// ── V2：排序 / 默认折叠 / 仅看有改动 ──────────────────────────────────────
/** 从渲染树里按顺序取出仓库名。 */
function repoNamesInOrder(tree) {
  const names = []
  walk(tree, item => {
    if (item.props?.className === 'dsc-repo-name') names.push(textOf(item))
  })
  return names
}
assert.deepEqual(repoNamesInOrder(tree), ['alpha', 'gamma', 'delta', 'ws-beta'], '有改动 → 待推送/有储藏 → 干净（同级按名称）')
/** 找某个仓库卡片节点。 */
function cardOf(tree, name) {
  let found = null
  walk(tree, item => {
    if (item.props?.className !== 'dsc-repo') return
    const names = []
    walk(item, inner => { if (inner.props?.className === 'dsc-repo-name') names.push(textOf(inner)) })
    if (names[0] === name) found = item
  })
  return found
}
assert.ok(cardOf(tree, 'alpha') && textOf(cardOf(tree, 'alpha')).includes('暂存的更改'), '有改动的仓库默认展开')
assert.equal(textOf(cardOf(tree, 'ws-beta')).includes('暂存的更改'), false, '干净仓库默认折叠')

// 用户手动展开后，刷新不应被重置
controller.toggleRepo(state.repositories.find(repo => repo.name === 'ws-beta'))
tree = main.Component({ ...face })
assert.ok(textOf(cardOf(tree, 'ws-beta')).includes('暂存的更改') || textOf(cardOf(tree, 'ws-beta')).includes('没有改动'), '手动展开生效')
await controller.refresh()
tree = main.Component({ ...face })
assert.equal(controller.store.getState().touched[state.repositories.find(repo => repo.name === 'ws-beta').path], true, '应记录手动操作')
assert.equal(textOf(cardOf(tree, 'ws-beta')).includes('暂存的更改'), false, '干净仓库展开后没有更改分组（仍是展开态）')
controller.toggleRepo(state.repositories.find(repo => repo.name === 'ws-beta'))

// 刷新不清空草稿
controller.setDraft(state.repositories.find(repo => repo.name === 'alpha').path, 'feat: 未提交草稿')
await controller.refresh()
assert.equal(controller.store.getState().draft[state.repositories.find(repo => repo.name === 'alpha').path], 'feat: 未提交草稿', '刷新不应清空草稿')

// 「仅看有改动」：只剩有改动或有储藏的仓库
controller.setOnlyChanged(true)
tree = main.Component({ ...face })
text = textOf(tree)
assert.deepEqual(repoNamesInOrder(tree), ['alpha', 'gamma'], '仅看有改动应过滤干净仓库')
assert.ok(text.includes('仅看有改动'), '左栏标题旁应提示筛选已开启')
controller.setOnlyChanged(false)
tree = main.Component({ ...face })
assert.deepEqual(repoNamesInOrder(tree), ['alpha', 'gamma', 'delta', 'ws-beta'], '关闭筛选恢复全部仓库')

// ── V2：储藏分组与操作 ───────────────────────────────────────────────────
controller.toggleRepo(state.repositories.find(repo => repo.name === 'gamma'))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('储藏'), '应渲染储藏分组')
assert.ok(text.includes('stash@{0}') && text.includes('stash@{1}'), '应列出储藏引用')
assert.ok(text.includes('中文储藏备注'), '应显示储藏备注（中文不乱码）')
assert.ok(text.includes('10 分钟前'), '应显示相对时间')
const stashTitles = collect(tree, 'title')
assert.ok(stashTitles.includes('应用（Apply，保留记录）'), '每条储藏应有 Apply 按钮')
assert.ok(stashTitles.includes('弹出（Pop，应用并移除）'), '每条储藏应有 Pop 按钮')
assert.ok(stashTitles.includes('删除（Drop）'), '每条储藏应有 Drop 按钮')

// 点击储藏 → 右栏显示储藏 Diff
callLog.length = 0
await controller.openStashDiff(controller.store.getState().repositories.find(repo => repo.name === 'gamma'), gammaStashes[0])
await new Promise(resolve => setTimeout(resolve, 10))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(callLog.includes('stashDiff'), '应请求储藏补丁')
assert.ok(text.includes('stash@{0}') && text.includes('储藏'), '右栏显示储藏引用与标记')
assert.ok(text.includes('+old line') || text.includes('new line'), '右栏应渲染储藏 Diff 内容')
assert.equal(collect(tree, 'className').some(name => name.includes('dsc-del')), true, '储藏 Diff 应有删除行样式')

// Pop / Drop 走对应动作，Drop 需二次确认
callLog.length = 0
await controller.stashApplyOrPop('pop', controller.store.getState().repositories.find(repo => repo.name === 'gamma'), gammaStashes[0])
await new Promise(resolve => setTimeout(resolve, 20))
assert.ok(callLog.includes('stashPop'), 'Pop 应调用 stashPop')
controller.stashDrop(controller.store.getState().repositories.find(repo => repo.name === 'gamma'), gammaStashes[0])
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('确认删除这条储藏？'), 'Drop 必须二次确认')
controller.closeConfirm()

// 储藏弹窗：备注 + 包含未跟踪文件
controller.openStashDialog(controller.store.getState().repositories.find(repo => repo.name === 'alpha'))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('储藏更改'), '应渲染储藏弹窗标题')
assert.ok(collect(tree, 'placeholder').includes('可选的储藏备注（留空使用 Git 默认说明）'), '弹窗应有备注输入框')
assert.ok(text.includes('包含未跟踪文件（-u）'), '弹窗应有 -u 复选框')
callLog.length = 0
await controller.createStash(controller.store.getState().repositories.find(repo => repo.name === 'alpha'), { message: '中文储藏备注', includeUntracked: true })
await new Promise(resolve => setTimeout(resolve, 20))
assert.ok(callLog.includes('stashPush'), '确认后应调用 stashPush')
controller.closeStashDialog()

// 清理：这些 V2 断言会改动选中态，恢复成「无选中」供后面的右侧断言使用
controller.clearSelection()
controller.store.setState({ overviewRepo: null })
tree = main.Component({ ...face })
text = textOf(tree)

// 主题令牌：不使用写死的暗色
const styleText = (() => {
  let found = ''
  walk(tree, item => { if (item.type === 'style') found = textOf(item) })
  return found
})()
assert.ok(styleText.includes('var(--dsw-alias-bg-base'), '背景应使用主题令牌')
assert.ok(styleText.includes('var(--dsw-alias-label-primary'), '主文字应使用主题令牌')
assert.ok(styleText.includes('var(--dsw-alias-border-l1'), '边框应使用主题令牌')
assert.ok(styleText.includes('var(--dsw-alias-file-diff-added-bg'), 'Diff 新增色应使用主题令牌')
assert.ok(styleText.includes('.dsc-textarea{') && styleText.includes('min-height:52px') && styleText.includes('max-height:106px'), '输入框应有 2~5 行的高度区间')
assert.ok(styleText.includes('line-height:18px') && styleText.includes('resize:none'), '输入框应行高固定、禁止手动缩放')
assert.equal(styleText.includes('padding:6px 30px 6px 8px'), false, '输入框不应再给右侧图标留白')
assert.equal(styleText.includes('.dsc-ai{'), false, '旧的内嵌 AI 图标样式应已删除')
assert.ok(styleText.includes('dsc-toast-error{background:light-dark(#fdecec,#4a1d1f)'), '错误提示应为高对比度浅/深双色')
assert.ok(styleText.includes('color:light-dark(#8f1d1d,#ffd7d5)'), '错误提示文字应清晰可读')
assert.ok(styleText.includes('var(--dsw-alias-toast-bg,light-dark('), '提示条背景应优先使用主题令牌')
assert.equal(styleText.includes('dsc-radio-dot[data-on=\'true\']{border-color:var(--dsc-ok)'), false, '单选圆点不应硬用绿色')
assert.ok(styleText.includes('--dsc-on-primary:var(--dsw-alias-label-primary-foreground'), '主按钮与角标前景必须使用与品牌色配对的令牌（修复原生深色白底白字）')
assert.equal(styleText.includes('--dsw-alias-label-on-color'), false, '不应再在主按钮/角标使用会导致原生深色白底白字的 --dsw-alias-label-on-color')
assert.ok(styleText.includes('--dsc-diff-add:var(--dsw-alias-file-diff-added-marker'), '新增行数颜色应优先使用官方 diff marker')
assert.ok(styleText.includes('--dsc-diff-del:var(--dsw-alias-file-diff-deleted-marker'), '删除行数颜色应优先使用官方 diff marker')
assert.ok(styleText.includes('.dsc-head-quick{display:none'), '仓库标题栏次要图标应悬停显现')
assert.ok(styleText.includes('.dsc-group-head{position:sticky;top:0'), '分组标题应吸顶')
assert.ok(styleText.includes('.dsc-left-foot{'), '扫描摘要应沉入左栏底部')
assert.ok(styleText.includes('.dsc-menu-surface{'), '兜底菜单应使用统一浮层样式')
assert.ok(styleText.includes('.dsc-select-btn{'), '工作区筛选应改为 PortalMenu 按钮')
assert.ok(styleText.includes('.dsc-empty-icon{'), '空状态应有图标徽章样式')
assert.ok(styleText.includes('color-mix(in srgb,var(--dsc-on-primary)'), '分裂按钮分割线应基于 --dsc-on-primary 自适应主题')
assert.equal(styleText.includes('.dsc-menu{'), false, '不应残留易被裁切的旧内联下拉 .dsc-menu')
assert.equal(styleText.includes('.dsc-menu.dsc-menu-right{'), false, '不应残留旧内联下拉 .dsc-menu-right')
assert.equal(styleText.includes('.dsc-select{'), false, '不应残留原生 .dsc-select 样式')
assert.equal(styleText.includes('.dsc-context-menu{'), false, '不应残留旧 .dsc-context-menu 样式')
for (const legacy of ['#101216', '#1a1d22', '#20242a', '#e8ebef', 'dsc-bg:#15171a']) {
  assert.equal(styleText.includes(legacy), false, `不应残留写死颜色 ${legacy}`)
}

// 角标
const badge = registrations.find(item => item.options.name === 'sidebar.panellist.trailing').Component({ wide: false, active: true })
assert.equal(textOf(badge), '3')
assert.match(badge.props.style.background, /--dsw-alias-brand-primary/)
assert.match(badge.props.style.color, /--dsw-alias-label-primary-foreground/)

// 右侧：默认占位 → 仓库概览 → 文件 Diff
assert.ok(text.includes('选择一个文件查看 Diff'))
assert.ok(collect(tree, 'className').includes('dsc-empty-icon'), '默认空状态应渲染图标徽章')
controller.toggleRepo(state.repositories.find(repo => repo.name === 'alpha'))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('仓库概览'), '点击仓库后右栏显示概览')
assert.ok(text.includes('路径') && text.includes('所属工作区'), '概览应显示正确的路径与所属工作区标签')
assert.ok(text.includes('已暂存 1 · 未暂存 2'), '概览改动数应可读')
assert.ok(text.includes('查看首个改动文件'), '有改动仓库概览应提供查看首个改动文件快捷按钮')
assert.equal(textOf((() => { let found = null; walk(tree, i => { if (i.props?.className === 'dsc-overview') found = i }); return found })()).includes('工作区筛选'), false, '概览不应误显示工作区筛选')
assert.ok(text.includes('alpha-ws'), '概览应显示所属工作区')
controller.toggleRepo(state.repositories.find(repo => repo.name === 'alpha')) // 重新展开左侧卡片

await controller.openDiff(state.repositories.find(repo => repo.name === 'alpha'), 'README.md', false)
await new Promise(resolve => setTimeout(resolve, 10))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('工作区') && text.includes('+1'), 'Diff 顶部显示来源与新增数')
assert.ok(text.includes('@@ -1 +1,2 @@'), '应渲染 hunk 头')
assert.ok(collect(tree, 'className').some(name => name.includes('dsc-add')), '应有新增行样式')
assert.ok(text.includes('暂存') && text.includes('丢弃更改'), 'Diff 顶部应可直接暂存/丢弃')

// 分裂下拉、更多操作下拉、丢弃确认、分支对话框：全部走官方 PortalMenu
menuLog.length = 0
controller.openMenu(`${state.repositories.find(repo => repo.name === 'alpha').path}:split`)
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(menuLog.length >= 1, 'split 菜单应使用官方 PRIMITIVES.Menu')
const splitMenuProps = menuLog.at(-1)
assert.equal(splitMenuProps?.portal, true, 'split 菜单应 portal 到 body')
assert.equal(splitMenuProps?.contextual, true, 'split 菜单应为 contextual 模式')
const splitLabels = splitMenuProps.items.map(item => item.label).filter(label => typeof label === 'string')
for (const label of ['仅提交', '提交并推送', '提交（修正 Amend）']) assert.ok(splitLabels.includes(label), `下拉缺少「${label}」`)
controller.closeMenu()

menuLog.length = 0
controller.openMenu(`${state.repositories.find(repo => repo.name === 'alpha').path}:more`)
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(menuLog.length >= 1, 'more 菜单应使用官方 PRIMITIVES.Menu')
const moreMenuProps = menuLog.at(-1)
assert.equal(moreMenuProps?.portal, true, 'more 菜单应 portal 到 body 防止被卡片裁切')
assert.equal(moreMenuProps?.contextual, true, 'more 菜单应为 contextual 模式')
const moreLabels = moreMenuProps.items.map(item => item.label).filter(label => typeof label === 'string')
for (const label of ['储藏更改（Stash）', '查看提交历史', '撤销上次提交', '切换分支']) assert.ok(moreLabels.includes(label), `more 菜单缺少「${label}」`)
controller.closeMenu()

controller.discard(state.repositories.find(repo => repo.name === 'alpha'), [])
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('确认丢弃更改？'), '丢弃必须二次确认')
controller.closeConfirm()

controller.store.setState({
  branches: {
    repoPath: repoA,
    repoName: 'alpha',
    current: 'master',
    detached: false,
    oid: '',
    loading: false,
    error: null,
    rebaseInProgress: false,
    local: [
      { name: 'master', timestamp: nowSeconds, current: true },
      { name: 'feature/x', timestamp: nowSeconds, current: false },
    ],
    remote: [],
  },
})
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('feature/x'), '分支对话框应列出分支')
controller.closeBranches()

// 管理目录对话框：手动态可移除
controller.openDirectoryDialog()
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('管理扫描目录'))
assert.ok(text.includes('DSH 工作区') && text.includes('手动添加'))
assert.ok(text.includes('移除'), '手动目录应有移除按钮')
assert.ok(text.includes('/tmp/directories.json'), '应展示持久化位置')
controller.closeDirectoryDialog()

// ── 拉取策略、变基冲突提示条、提交→同步顺序 ──────────────────────────────

// 顶部策略切换与工作区筛选：均走官方 PortalMenu
assert.ok(textOf(tree).includes('Rebase'), '顶部应显示当前拉取策略')
menuLog.length = 0
controller.openMenu('strategy')
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(menuLog.length >= 1, 'strategy 菜单应使用官方 PRIMITIVES.Menu')
const strategyMenuProps = menuLog.at(-1)
assert.equal(strategyMenuProps?.portal, true, 'strategy 菜单应 portal 到 body')
assert.equal(strategyMenuProps?.contextual, true, 'strategy 菜单应为 contextual 模式')
const strategyLabels = strategyMenuProps.items.map(item => item.label).filter(label => typeof label === 'string')
assert.ok(strategyLabels.includes('Rebase（推荐，线性历史）'), '策略菜单应有 Rebase 选项')
assert.ok(strategyLabels.includes('Merge（保留合并提交）'), '策略菜单应有 Merge 选项')
controller.closeMenu()

menuLog.length = 0
controller.openMenu('scope')
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(menuLog.length >= 1, 'scope 菜单应使用官方 PRIMITIVES.Menu')
const scopeMenuProps = menuLog.at(-1)
assert.equal(scopeMenuProps?.portal, true, 'scope 菜单应 portal 到 body')
assert.equal(scopeMenuProps?.contextual, true, 'scope 菜单应为 contextual 模式')
const scopeLabels = scopeMenuProps.items.map(item => item.label).filter(label => typeof label === 'string')
assert.ok(scopeLabels.includes('全部工作区') && scopeLabels.some(label => label.includes('alpha-ws')), 'scope 菜单应列出全部工作区与具体工作区')
controller.closeMenu()

// 变基冲突：卡片顶部出现提示条 + 两个出口按钮
const alphaRepo = () => controller.store.getState().repositories.find(repo => repo.name === 'alpha')
controller.store.setState(state => ({
  repositories: state.repositories.map(repo => (repo.name === 'alpha'
    ? { ...repo, rebase: { inProgress: true, conflicts: ['README.md', 'staged.md'] } }
    : repo)),
}))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('变基冲突处理中'), '应显示变基冲突提示条')
assert.ok(text.includes('2 个冲突文件待解决'), '应显示冲突文件数')
assert.ok(text.includes('继续变基') && text.includes('中止变基'), '应提供继续/中止两个按钮')
assert.ok(text.includes('README.md'), '应展示冲突文件摘要')

// 中止变基需要二次确认
controller.rebaseAbort(alphaRepo())
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('确认中止变基？'), '中止变基必须二次确认')
controller.closeConfirm()
controller.store.setState(state => ({
  repositories: state.repositories.map(repo => (repo.name === 'alpha' ? { ...repo, rebase: { inProgress: false, conflicts: [] } } : repo)),
}))

// 提交和同步：先 commit 再 sync，且绝不会先 push
const alphaPathNow = alphaRepo().path
callLog.length = 0
controller.setDraft(alphaPathNow, 'feat: 顺序校验')
await controller.commit(alphaRepo(), { sync: true })
await new Promise(resolve => setTimeout(resolve, 30))
const order = callLog.filter(action => action !== 'status')
assert.deepEqual(order.slice(0, 2), ['commit', 'sync'], `应先提交再同步，实际 ${order.join(' → ')}`)
assert.equal(order.includes('push'), false, '同步里不应再单独调用 push')

// sync 拉取失败时：不再有后续 push，且给出错误
callLog.length = 0
failActions.add('sync')
controller.setDraft(alphaPathNow, 'feat: 失败校验')
await controller.commit(alphaRepo(), { sync: true })
await new Promise(resolve => setTimeout(resolve, 30))
const failedOrder = callLog.filter(action => action !== 'status')
assert.deepEqual(failedOrder.slice(0, 2), ['commit', 'sync'])
assert.equal(failedOrder.includes('push'), false, '拉取冲突后严禁推送')
failActions.delete('sync')

// ── V3：分支切换 / 提交历史 / 撤销提交 ────────────────────────────────────
const alphaRepoV3 = () => controller.store.getState().repositories.find(repo => repo.name === 'alpha')

// 分支标签是可点击按钮
tree = main.Component({ ...face })
const branchElements = []
walk(tree, item => {
  if (item.type === 'button' && typeof item.props?.className === 'string' && item.props.className.startsWith('dsc-branch')) branchElements.push(item)
})
assert.ok(branchElements.length > 0, '分支标签应是 button，便于点击切换分支')
assert.ok(branchElements.some(item => item.props.className.includes('dsc-dirty')), '有改动时分支标签带 dirty 样式')
assert.ok(branchElements.every(item => item.props.type === 'button'), '所有分支标签都应是按钮')

// 游离头指针显示短哈希
controller.store.setState(state => ({
  repositories: state.repositories.map(repo => (repo.name === 'delta' ? { ...repo, detached: true, oid: 'abc1234', branch: 'HEAD' } : repo)),
}))
controller.toggleRepo(controller.store.getState().repositories.find(repo => repo.name === 'delta'))
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('detached@abc1234'), '游离头指针应显示 detached@<短哈希>')
controller.toggleRepo(controller.store.getState().repositories.find(repo => repo.name === 'delta'))
controller.store.setState(state => ({
  repositories: state.repositories.map(repo => (repo.name === 'delta' ? { ...repo, detached: false, oid: '', branch: 'master' } : repo)),
}))

// 分支弹窗：分组、搜索框、新建入口
calls.length = 0
await controller.openBranches(alphaRepoV3())
await new Promise(resolve => setTimeout(resolve, 10))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(calls.some(entry => entry.action === 'branches'), '应请求分支列表')
assert.ok(text.includes('本地分支') && text.includes('远程分支'), '应分组展示本地与远程分支')
assert.ok(text.includes('feature/中文') && text.includes('origin/remote-only'), '应列出中文分支与远程分支')
assert.ok(collect(tree, 'placeholder').includes('新分支名（基于当前 HEAD）'), '底部应有新建分支输入框')
assert.ok(text.includes('创建并切换'), '应有新建并切换按钮')
assert.ok(collect(tree, 'placeholder').includes('搜索分支…'), '应有分支搜索框')

// 切换本地 / 远程 / 新建
calls.length = 0
await controller.checkoutBranch(alphaRepoV3(), { name: 'feature/中文', remote: false })
await new Promise(resolve => setTimeout(resolve, 10))
assert.deepEqual(
  calls.find(entry => entry.action === 'checkout')?.payload,
  { repo: alphaRepoV3().path, branch: 'feature/中文', remote: false },
)
assert.equal(controller.store.getState().branches, null, '切换成功后应关闭弹窗')

calls.length = 0
await controller.openBranches(alphaRepoV3())
await controller.checkoutBranch(alphaRepoV3(), { name: 'origin/remote-only', remote: true })
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal(calls.find(entry => entry.action === 'checkout')?.payload.remote, true, '远程分支应标记 remote')

calls.length = 0
await controller.createBranch(alphaRepoV3(), 'feature/new')
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal(calls.find(entry => entry.action === 'createBranch')?.payload.branch, 'feature/new')

// 变基中禁用分支切换
const originalBranchesRoute = routes.branches
routes.branches = { ...originalBranchesRoute, rebaseInProgress: true }
await controller.openBranches(alphaRepoV3())
await new Promise(resolve => setTimeout(resolve, 10))
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('仓库正在变基中'), '变基中应提示不能切换分支')
controller.closeBranches()
routes.branches = originalBranchesRoute

// 提交历史：默认隐藏 Merge
calls.length = 0
await controller.openHistory(alphaRepoV3())
await new Promise(resolve => setTimeout(resolve, 15))
assert.equal(controller.store.getState().historyHideMerges, false, '默认展示全部提交（隐藏 Merge 关闭）')
assert.equal(calls.find(entry => entry.action === 'history')?.payload.includeMerges, true, '默认请求应包含 Merge 提交')
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('alpha') && text.includes('master'), '历史面板顶部应显示仓库与分支')
assert.ok(text.includes('feat: 中文提交标题'), '应列出提交标题')
assert.equal(collect(tree, 'className').some(name => name.includes('dsc-merge-tag')), true, '默认展示 Merge 提交并带标签')

// 关闭隐藏 Merge：出现合并提交与标签
await controller.setHideMerges(true)
await new Promise(resolve => setTimeout(resolve, 15))
assert.equal(calls.filter(entry => entry.action === 'history').at(-1)?.payload.includeMerges, false, '开启隐藏后应请求 --no-merges')
tree = main.Component({ ...face })
text = textOf(tree)
assert.equal(text.includes("Merge branch 'topic'"), false, '隐藏后列表不应出现合并提交')
assert.equal(collect(tree, 'className').some(name => name.includes('dsc-merge-tag')), false, '隐藏后不应有 Merge 标签')

// 选中提交 → 文件清单 → 只读 Diff
await controller.setHideMerges(false) // 恢复展示，才能选中合并提交
await new Promise(resolve => setTimeout(resolve, 10))
calls.length = 0
await controller.selectCommit(mergeCommit)
await new Promise(resolve => setTimeout(resolve, 10))
assert.deepEqual(
  calls.find(entry => entry.action === 'commitFiles')?.payload,
  { repo: alphaRepoV3().path, commit: mergeCommit.hash, isMerge: true },
  '合并提交应带 isMerge 以启用 -m --first-parent',
)
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('改动文件') && text.includes('new.txt'), '应列出该次提交的文件清单')
assert.ok(text.includes('点击上方改动文件查看只读 Diff'), '未选文件时历史面板下方应展示引导提示')

calls.length = 0
await controller.openCommitFile(mergeCommit.hash, 'README.md')
await new Promise(resolve => setTimeout(resolve, 10))
tree = main.Component({ ...face })
text = textOf(tree)
assert.deepEqual(
  calls.find(entry => entry.action === 'commitDiff')?.payload,
  { repo: alphaRepoV3().path, commit: mergeCommit.hash, path: 'README.md', isMerge: true },
)
assert.ok(text.includes('只读'), '提交 Diff 应标注只读')
assert.ok(text.includes('to head'), '应渲染该次提交的红绿 diff')
assert.ok(collect(tree, 'className').some(name => name.includes('dsc-add')), '应有新增行样式')
let historyPane = null
walk(tree, item => { if (item.props?.className === 'dsc-history') historyPane = item })
const historyPaneText = textOf(historyPane)
assert.equal(historyPaneText.includes('丢弃更改'), false, '提交 Diff 不应出现丢弃按钮')
assert.equal(historyPaneText.includes('取消暂存'), false, '提交 Diff 不应出现暂存按钮')

// 点左侧文件 → 自动切回 Diff 预览
await controller.openDiff(alphaRepoV3(), 'README.md', false)
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal(controller.store.getState().history, null, '点文件应关闭历史视图')

// 返回按钮
await controller.openHistory(alphaRepoV3())
await new Promise(resolve => setTimeout(resolve, 15))
controller.closeHistory()
assert.equal(controller.store.getState().history, null, '返回应关闭历史视图')

// 撤销上次提交：二次确认 + ahead=0 时额外提醒
controller.undoCommit(alphaRepoV3())
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('确认撤销上次提交？'), '撤销需二次确认')
assert.ok(text.includes('git reset --soft HEAD~1'), '文案应写明具体命令')
assert.ok(text.includes('可能已推送到远程'), 'ahead=0 时应提醒可能已推送')
controller.closeConfirm()

controller.undoCommit(controller.store.getState().repositories.find(repo => repo.name === 'gamma'))
tree = main.Component({ ...face })
assert.equal(textOf(tree).includes('可能已推送到远程'), false, '有未推送提交时不应出现该提醒')
controller.closeConfirm()

calls.length = 0
controller.undoCommit(alphaRepoV3())
controller.acceptConfirm()
await new Promise(resolve => setTimeout(resolve, 20))
assert.equal(calls.find(entry => entry.action === 'undoCommit')?.payload.repo, alphaRepoV3().path, '确认后应调用 undoCommit')

// ── V4：增删行数 / 文件图标 / 右键菜单 / Hunk 与行级操作 ────────────────────
const alphaRepoV4 = () => controller.store.getState().repositories.find(repo => repo.name === 'alpha')
await controller.openDiff(alphaRepoV4(), 'README.md', false)
await new Promise(resolve => setTimeout(resolve, 15))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('+2') && text.includes('-1'), '文件行应显示增删行数')
assert.ok(collect(tree, 'className').includes('dsc-count-add'), '新增行数应有专属样式')
assert.ok(collect(tree, 'className').includes('dsc-count-del'), '删除行数应有专属样式')
assert.ok(collect(tree, 'className').filter(name => name === 'dsc-ficon').length > 0, '文件行应渲染类型图标')
// 图标改为官方 FileTypeIcon：逐个文件把路径交给官方组件，尺寸与官方文件树一致（16px）
assert.ok(iconLog.length > 0, '应调用官方 FileTypeIcon 渲染图标')
assert.ok(iconLog.some(item => item.path.endsWith('app.config.js')), 'js 配置文件应交给官方图标组件')
assert.ok(iconLog.some(item => item.path.endsWith('README.md')), 'markdown 文件应交给官方图标组件')
assert.ok(iconLog.every(item => item.size === 16), '图标尺寸应与官方文件树一致（16px）')
assert.equal(text.includes('<svg'), false, '不应再自绘内联 SVG 图标')

// 树形视图：文件行只显示 basename；平铺列表才补目录前缀
function rowTextFor(tree, needle) {
  let found = null
  walk(tree, (item) => {
    if (typeof item.props?.className !== 'string' || !item.props.className.startsWith('dsc-file')) return
    const rowText = textOf(item)
    if (rowText.includes(needle)) found = rowText
  })
  return found
}
const treeRow = rowTextFor(tree, 'app.config.js')
assert.ok(treeRow !== null, '应渲染 app.config.js 行')
assert.equal(treeRow.includes('src/config/'), false, '树形视图里文件名不应重复目录前缀')
controller.setView('list')
tree = main.Component({ ...face })
const listRow = rowTextFor(tree, 'app.config.js')
assert.ok(listRow !== null && listRow.includes('src/config/'), '平铺列表应显示相对目录')
controller.setView('tree')
tree = main.Component({ ...face })
let contextRow = null
walk(tree, (item) => {
  if (item.props?.onContextMenu !== undefined && typeof item.props.className === 'string' && item.props.className.startsWith('dsc-file')) contextRow = item
})
assert.ok(contextRow !== null, '文件行应绑定右键菜单')

// 右键菜单：五项齐备，位置与行为正确
sessionRoot = alphaRepoV4().path
menuLog.length = 0
controller.openContextMenu(alphaRepoV4(), { path: 'README.md', status: 'M' }, { x: 30, y: 30 })
await new Promise(resolve => setTimeout(resolve, 0)) // 等官方应用列表回来
tree = main.Component({ ...face })
text = textOf(tree) // 展开函数组件，菜单才会真正渲染
assert.ok(menuLog.length >= 1, '右键菜单应使用官方 Menu 组件渲染')
const menuProps = menuLog[menuLog.length - 1]
assert.equal(menuProps.portal, true, '菜单应 portal 到 body 并自动收进视口')
assert.equal(menuProps.contextual, true, '应按指针位置弹出（contextual）')
const menuLabels = menuProps.items.map(item => item.label).filter(label => typeof label === 'string')
for (const label of ['在侧边栏打开', '在浮窗中打开', '在文件夹显示', '用系统默认程序打开', '打开方式', '复制相对路径', '复制绝对路径', '暂存', '丢弃更改', '加入 .gitignore', '添加到对话']) {
  assert.ok(menuLabels.includes(label), `右键菜单缺少「${label}」`)
}
const itemIds = menuProps.items.map(item => item.id)
assert.ok(itemIds.indexOf('sidebar') < itemIds.indexOf('reveal'), '浏览分组应排在最前')
assert.ok(itemIds.indexOf('reveal') < itemIds.indexOf('open-editor'), '直达外部编辑器应在显示文件夹之后')
assert.ok(itemIds.indexOf('open-editor') < itemIds.indexOf('open-with'), '直达外部编辑器应在打开方式之前')
assert.ok(itemIds.indexOf('open-with') < itemIds.indexOf('copy-relative'), '系统与外部操作应在复制路径之前')
assert.ok(itemIds.indexOf('copy-absolute') < itemIds.indexOf('stage'), 'Git 快捷操作应在复制之后')
assert.ok(itemIds.indexOf('stage') < itemIds.indexOf('add-to-chat'), 'AI 联动应排在最后')
assert.equal(menuProps.items.find(item => item.id === 'discard').danger, true, '丢弃更改应为危险样式')
const openRow = menuProps.items.find(item => item.id === 'open-with')
assert.equal(openRow.submenu.length, 2, '打开方式应列出官方返回的应用')
assert.ok(openRow.submenu[0].icon !== null && openRow.submenu[0].icon !== undefined, '应用行应带官方图标')
assert.equal(menuProps.items.find(item => item.id === 'reveal').icon !== null, true, '菜单项应带官方图标')

// 菜单动作走官方路径：侧边栏/浮窗用官方地址，添加到对话用官方引用接口
sidebarLog.length = 0
menuProps.onSelect('float')
assert.equal(sidebarLog.length, 1, '应调用官方 sidebarRight.openResourceIn')
assert.equal(sidebarLog[0].options.destination, 'float', '浮窗落点应传给官方服务')
assert.ok(sidebarLog[0].address.startsWith('dsh-resource://file/session/s1/'), '地址应为官方 session 作用域形式')
assert.ok(sidebarLog[0].address.includes('README.md'), '地址应指向该文件')
referenceLog.length = 0
menuProps.onSelect('add-to-chat')
assert.equal(referenceLog.length, 1, '应调用官方 addReferences')
assert.equal(referenceLog[0][0].appearance, 'file', '引用类型应为 file')
assert.ok(referenceLog[0][0].ref.endsWith('README.md'), '引用内容应是该文件路径')
notifyLog.length = 0
await controller.revealFile(alphaRepoV4(), 'README.md')
assert.equal(notifyLog.length, 0, '成功提示走官方通知前不应有失败提示')
await controller.copyPath(alphaRepoV4(), 'README.md', false)
assert.equal(notifyLog.length, 1, '提示应走官方 contextMenus.notify')
assert.equal(notifyLog[0].success, true, '复制成功应为成功语气')
clipboardLog.length = 0
await controller.copyPath(alphaRepoV4(), 'README.md', false)
assert.deepEqual(clipboardLog, ['README.md'], '复制相对路径')
clipboardLog.length = 0
await controller.copyPath(alphaRepoV4(), 'README.md', true)
assert.ok(clipboardLog[0].includes(alphaRepoV4().path) && clipboardLog[0].endsWith('README.md'), '复制绝对路径')

callLog.length = 0
await controller.revealFile(alphaRepoV4(), 'README.md')
await controller.openInEditor(alphaRepoV4(), 'README.md')
assert.ok(callLog.includes('revealFile'), '应调用定位接口')
assert.ok(callLog.includes('openFileInEditor'), '应调用外部编辑器接口')

// 加入 .gitignore：确认框带柔和警告条与选项卡片
controller.openIgnoreDialog(alphaRepoV4(), { path: 'README.md', status: 'M' })
tree = main.Component({ ...face })
text = textOf(tree)
const ignoreClasses = collect(tree, 'className')
assert.ok(text.includes('加入 .gitignore'))
assert.ok(text.includes('忽略此文件') && text.includes('README.md'))
assert.ok(text.includes('忽略该扩展名') && text.includes('*.md'))
assert.ok(text.includes('仅对未跟踪文件生效'), '已跟踪文件应提示 .gitignore 不生效')
assert.ok(ignoreClasses.includes('dsc-option-card'), '忽略规则应渲染为选项卡片')
assert.ok(ignoreClasses.some(name => name.includes('dsc-callout-warn')), '已跟踪提示应使用柔和警告条')
assert.equal(ignoreClasses.includes('dsc-error'), false, '不应再使用刺眼的红色错误框')
calls.length = 0
await controller.confirmIgnore('extension')
assert.deepEqual(
  calls.find(entry => entry.action === 'addToGitignore')?.payload,
  { repo: alphaRepoV4().path, path: 'README.md', mode: 'extension' },
  '应提交扩展名规则',
)
controller.closeContextMenu()

// 外部工具设置：编辑器偏好可切换，带检测徽章与说明卡片
controller.openSettings()
tree = main.Component({ ...face })
text = textOf(tree)
const settingsClasses = collect(tree, 'className')
assert.ok(text.includes('外部工具') && text.includes('编辑器偏好'), '应有外部工具设置')
assert.ok(text.includes('自动（优先 Cursor / VS Code）'), '应有自动选项')
assert.ok(settingsClasses.includes('dsc-badge-ok') || settingsClasses.includes('dsc-badge-muted'), 'Cursor / VS Code 行应展示检测状态徽章')
assert.ok(settingsClasses.some(name => name.includes('dsc-callout-info')), '底部说明应收入信息提示卡片')
calls.length = 0
await controller.setEditor('vscode')
assert.deepEqual(calls.find(entry => entry.action === 'setEditor')?.payload, { editor: 'vscode' })
assert.equal(controller.store.getState().editor, 'vscode')
tree = main.Component({ ...face })
const radios = []
walk(tree, (item) => {
  if (typeof item.props?.className === 'string' && item.props.className.startsWith('dsc-radio')) radios.push(item)
})
const activeRadios = radios.filter(item => item.props.className.includes('dsc-radio-active'))
assert.equal(activeRadios.length, 1, '只有当前偏好那一项应高亮')
assert.ok(textOf(activeRadios[0]).includes('VS Code'), '高亮项应是 VS Code')
const onDots = []
walk(tree, (item) => { if (item.props?.['data-on'] === 'true') onDots.push(item) })
assert.equal(onDots.length, 1, '绿点只应出现在选中项')
controller.closeSettings()

// 打开方式来自宿主转发的 DSH 官方 desktopFiles 应用列表（含图标）
// 前面已右键过 .md 命中 LRU 缓存，这里用尚未缓存的 .txt 验证首次拉取与菜单渲染
callLog.length = 0
controller.openContextMenu(alphaRepoV4(), { path: 'NOTES.txt', status: 'M' }, { x: 20, y: 20 })
await new Promise(resolve => setTimeout(resolve, 0))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(callLog.includes('fileApplications'), '应请求官方应用列表')
const appsMenuProps = menuLog[menuLog.length - 1]
const openApps = appsMenuProps.items.find(item => item.id === 'open-with').submenu
assert.equal(openApps[0].label, 'Visual Studio Code', '默认应用应排在前面')
assert.equal(openApps[0].icon.props.src, 'data:image/png;base64,iVBORw0KGgo=', '应用行应显示官方图标')
calls.length = 0
appsMenuProps.onSelect('open-app:notepad.exe')
assert.equal(calls.find(entry => entry.action === 'openFileInEditor')?.payload.application, 'notepad.exe', '点击应用行应把官方 app id 传给宿主')
controller.closeContextMenu()
tree = main.Component({ ...face })
callLog.length = 0
calls.length = 0
await controller.openInEditor(alphaRepoV4(), 'README.md')
assert.equal(calls.find(entry => entry.action === 'openFileInEditor')?.payload.editor, 'vscode', '应显式带上当前偏好')
await controller.setEditor('auto')

// Hunk 与行级操作：仅工作区/已暂存的文本差异可用
const originalDiffRoute = routes.diff
routes.diff = {
  text: 'diff --git a/README.md b/README.md\nindex 111..222 100644\n--- a/README.md\n+++ b/README.md\n@@ -1,3 +1,4 @@\n line one\n-old two\n+new two\n+new three\n line four\n',
  added: 2,
  removed: 1,
  truncated: false,
  isUntracked: false,
  patchable: true,
}
await controller.openDiff(alphaRepoV4(), 'README.md', false)
await new Promise(resolve => setTimeout(resolve, 15))
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('暂存此块') && text.includes('丢弃此块'), '未暂存 Diff 应有 Hunk 操作按钮')
controller.selectLine(0, 2)
controller.selectLine(0, 3, { shift: true })
tree = main.Component({ ...face })
text = textOf(tree)
assert.ok(text.includes('暂存选中行（2）'), '选中两行后应出现行级暂存按钮')
assert.equal(collect(tree, 'className').filter(name => name.includes('dsc-line-selected')).length, 2, '两行应高亮')
calls.length = 0
await controller.applySelectedLines(
  alphaRepoV4(),
  { path: 'README.md', staged: false },
  { index: 0, header: '@@ -1,3 +1,4 @@' },
  'stage',
)
await new Promise(resolve => setTimeout(resolve, 20))
const linePatch = calls.find(entry => entry.action === 'applyPatch')
assert.deepEqual(linePatch?.payload.lines, [2, 3], '应提交选中行号')
assert.equal(linePatch?.payload.action, 'stage')
assert.equal(linePatch?.payload.hunkHeader, '@@ -1,3 +1,4 @@')

// 已暂存视图：只有取消暂存整块
await controller.openDiff(alphaRepoV4(), 'README.md', true)
await new Promise(resolve => setTimeout(resolve, 15))
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('取消暂存此块'), '已暂存 Diff 应提供取消暂存此块')

// 丢弃 hunk 需二次确认
controller.applyHunk(alphaRepoV4(), { path: 'README.md', staged: false }, { index: 0, header: '@@ -1,3 +1,4 @@' }, 'discard')
tree = main.Component({ ...face })
assert.ok(textOf(tree).includes('确认丢弃此块改动？'), '丢弃 Hunk 必须二次确认')
controller.closeConfirm()
controller.clearLineSelection()

// 提交历史/储藏不做行级操作（patchable 缺省为 false）
assert.equal(controller.store.getState().diff?.patchable, true)

// R04: applyHunk 成功后应触发重新拉取 diff（且走单仓库 repoStatus 而非全量 status）
calls.length = 0
await controller.openDiff(alphaRepoV4(), 'README.md', false)
await new Promise(resolve => setTimeout(resolve, 15))
calls.length = 0
await controller.applyHunk(alphaRepoV4(), { path: 'README.md', staged: false }, { index: 0, header: '@@ -1,3 +1,4 @@' }, 'stage')
await new Promise(resolve => setTimeout(resolve, 20))
assert.ok(calls.some(entry => entry.action === 'diff'), 'applyHunk 成功后应重新加载 Diff')
assert.ok(calls.some(entry => entry.action === 'repoStatus'), 'applyHunk 后应增量刷新 repoStatus')
assert.equal(calls.some(entry => entry.action === 'status'), false, 'applyHunk 后不应触发全量 status 重扫')

// R10: MM 文件仅高亮当前选中一侧，且右键菜单透传 staged
controller.store.setState(prev => ({
  repositories: prev.repositories.map(repo => (repo.name === 'alpha'
    ? {
      ...repo,
      staged: [...repo.staged, { path: 'README.md', status: 'M', staged: true }],
    }
    : repo)),
}))
await controller.openDiff(alphaRepoV4(), 'README.md', false)
await new Promise(resolve => setTimeout(resolve, 15))
tree = main.Component({ ...face })
assert.equal(collect(tree, 'className').filter(name => name.includes('dsc-file-active')).length, 1, 'MM 文件仅应高亮当前选中那一侧')
controller.openContextMenu(alphaRepoV4(), { path: 'README.md', status: 'M' }, { x: 10, y: 10 }, false)
assert.equal(controller.store.getState().contextMenu?.staged, false, '工作区右键 MM 文件应保持 staged=false')
controller.closeContextMenu()

// R12: 干净仓库下拉箭头仍可用；干净但 ahead>0 时主按钮直接同步
tree = main.Component({ ...face })
const gammaCard = cardOf(tree, 'gamma')
assert.ok(gammaCard !== null)
let gammaPrimary = null
let gammaCaret = null
walk(gammaCard, item => {
  if (typeof item.props?.className === 'string' && item.props.className === 'dsc-primary') gammaPrimary = item
  if (typeof item.props?.className === 'string' && item.props.className.startsWith('dsc-caret')) gammaCaret = item
})
assert.ok(gammaPrimary !== null && textOf(gammaPrimary).includes('同步（↑2）'), '干净且 ahead>0 仓库主按钮应显示同步')
assert.equal(gammaCaret?.props?.disabled, false, '下拉箭头不应因无未提交改动被禁用')

// R14: 干净且 ahead=0 的 delta 展开时下拉箭头依然可点
controller.toggleRepo(controller.store.getState().repositories.find(repo => repo.name === 'delta'))
tree = main.Component({ ...face })
let deltaCaret = null
walk(cardOf(tree, 'delta'), item => {
  if (typeof item.props?.className === 'string' && item.props.className.startsWith('dsc-caret')) deltaCaret = item
})
assert.equal(deltaCaret?.props?.disabled, false, '完全干净仓库的下拉箭头也应可点（用于 Amend/拉取/推送）')
controller.toggleRepo(controller.store.getState().repositories.find(repo => repo.name === 'delta'))

// R14: 官方 Menu 渲染抛错时 SafeBoundary 自动降级到兜底菜单并显示子菜单触发项
const origMenu = fakePrimitives.Menu
fakePrimitives.Menu = () => { throw new Error('upstream menu crash') }
controller.openContextMenu(alphaRepoV4(), { path: 'README.md', status: 'M' }, { x: 100, y: 100 }, false)
await new Promise(resolve => setTimeout(resolve, 0))
tree = main.Component({ ...face })
const fallbackText = textOf(tree)
assert.ok(fallbackText.includes('打开方式'), 'Menu 抛错时应优雅降级至兜底菜单')
fakePrimitives.Menu = origMenu
controller.closeContextMenu()

routes.diff = originalDiffRoute

// PERF: 乐观暂存（0ms 立即生效）+ 增量 repoStatus + 慢全量 status 不得覆盖新状态
{
  const perfRepo = controller.store.getState().repositories.find(repo => repo.name === 'alpha')
  const perfPath = perfRepo.path
  const origStageRoute = routes.stage
  const origUnstageRoute = routes.unstage
  const origDiscardRoute = routes.discard
  const origStatusRoute = routes.status
  const origRepoStatusRoute = routes.repoStatus

  let currentAlpha = {
    ...perfRepo,
    staged: [],
    changes: [{ path: 'README.md', status: 'M', staged: false, additions: 2, deletions: 1 }],
    total: 1,
  }
  controller.store.setState(prev => ({
    repositories: prev.repositories.map(repo => (repo.path === perfPath ? currentAlpha : repo)),
  }))

  let releaseStage = null
  const stageGate = new Promise(resolve => { releaseStage = resolve })
  routes.stage = async () => {
    await stageGate
    currentAlpha = {
      ...currentAlpha,
      staged: [{ path: 'README.md', status: 'M', staged: true, additions: 2, deletions: 1 }],
      changes: [],
      total: 1,
    }
    return { staged: ['README.md'] }
  }
  routes.repoStatus = payload => ({
    repository: payload?.repo === perfPath ? currentAlpha : (repositories.find(repo => repo.path === payload?.repo) ?? null),
  })

  calls.length = 0
  const stagePromise = controller.stage(perfPath, ['README.md'])
  // 请求尚未返回时，store 必须已完成乐观更新（0ms 立即移入暂存的更改）
  const optimisticNow = controller.store.getState().repositories.find(repo => repo.path === perfPath)
  assert.equal(optimisticNow.staged.some(entry => entry.path === 'README.md'), true, 'stage 应在网络返回前 0ms 乐观移入暂存区')
  assert.equal(optimisticNow.changes.some(entry => entry.path === 'README.md'), false, 'stage 应在网络返回前 0ms 乐观移出工作区')
  releaseStage()
  await stagePromise
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(calls.some(entry => entry.action === 'repoStatus'), 'stage 后应调用单仓库 repoStatus')
  assert.equal(calls.some(entry => entry.action === 'status'), false, 'stage 后不应触发全量 status')

  // unstage / discard 同样走单仓库 repoStatus
  routes.unstage = () => {
    currentAlpha = {
      ...currentAlpha,
      staged: [],
      changes: [{ path: 'README.md', status: 'M', staged: false, additions: 2, deletions: 1 }],
      total: 1,
    }
    return { unstaged: ['README.md'] }
  }
  calls.length = 0
  await controller.unstage(perfPath, ['README.md'])
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(calls.some(entry => entry.action === 'repoStatus'), 'unstage 后应调用单仓库 repoStatus')
  assert.equal(calls.some(entry => entry.action === 'status'), false, 'unstage 后不应触发全量 status')

  routes.discard = () => {
    currentAlpha = { ...currentAlpha, staged: [], changes: [], total: 0 }
    return { discarded: ['README.md'] }
  }
  calls.length = 0
  controller.discard(currentAlpha, ['README.md'], false)
  controller.acceptConfirm()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(calls.some(entry => entry.action === 'repoStatus'), 'discard 后应调用单仓库 repoStatus')
  assert.equal(calls.some(entry => entry.action === 'status'), false, 'discard 后不应触发全量 status')

  // 慢返回的过期全量 status 不得覆盖期间更新的单仓库状态
  let releaseSlowStatus = null
  const slowStatusGate = new Promise(resolve => { releaseSlowStatus = resolve })
  const staleAlpha = {
    ...currentAlpha,
    staged: [],
    changes: [{ path: 'STALE.md', status: 'M', staged: false }],
    total: 1,
  }
  routes.status = async () => {
    await slowStatusGate
    return {
      scope: 'all',
      scopes,
      scanned: scopes.slice(0, 2),
      missing: [],
      repositories: repositories.map(repo => (repo.path === perfPath ? staleAlpha : repo)),
      total: 99,
    }
  }
  const slowRefresh = controller.refresh({ silent: true })
  // 在慢 status 未返回前，对 alpha 执行一次新的 stage 操作
  routes.stage = () => {
    currentAlpha = {
      ...currentAlpha,
      staged: [{ path: 'NEW.md', status: 'A', staged: true }],
      changes: [],
      total: 1,
    }
    return { staged: ['NEW.md'] }
  }
  controller.store.setState(prev => ({
    repositories: prev.repositories.map(repo => (repo.path === perfPath
      ? { ...repo, staged: [], changes: [{ path: 'NEW.md', status: 'U', staged: false }], total: 1 }
      : repo)),
  }))
  await controller.stage(perfPath, ['NEW.md'])
  releaseSlowStatus()
  await slowRefresh
  const afterSlow = controller.store.getState().repositories.find(repo => repo.path === perfPath)
  assert.equal(afterSlow.staged.some(entry => entry.path === 'NEW.md'), true, '过期全量 status 不得覆盖较新的单仓库暂存状态')
  assert.equal(afterSlow.changes.some(entry => entry.path === 'STALE.md'), false, '过期全量 status 不得把旧文件写回')

  routes.stage = origStageRoute
  routes.unstage = origUnstageRoute
  routes.discard = origDiscardRoute
  routes.status = origStatusRoute
  routes.repoStatus = origRepoStatusRoute
}

// PERF v1.4.5: 文件列表分片展开 + Diff 虚拟滚动与超长单行徽章 + fileApplications LRU 缓存 + 面板显隐切换
{
  const alphaV5 = () => controller.store.getState().repositories.find(repo => repo.name === 'alpha')
  const origChanges = alphaV5().changes
  const origDiffRoute = routes.diff

  // 1. ChangeGroup > 150 行渐进分片展开
  const manyFiles = Array.from({ length: 185 }, (_, index) => ({
    path: `bulk-${String(index).padStart(3, '0')}.txt`,
    status: 'M',
    staged: false,
    additions: 1,
    deletions: 0,
  }))
  controller.store.setState(prev => ({
    repositories: prev.repositories.map(repo => (repo.name === 'alpha'
      ? { ...repo, changes: manyFiles, total: repo.staged.length + manyFiles.length }
      : repo)),
  }))
  let treeV5 = main.Component({ ...face })
  const bulkText = textOf(treeV5)
  assert.ok(bulkText.includes('显示更多'), '超过 150 文件应渲染「显示更多」按钮')
  assert.ok(bulkText.includes('全部显示'), '超过 150 文件应渲染「全部显示」按钮')
  const renderedBulkRows = collect(cardOf(treeV5, 'alpha'), 'className').filter(cls => cls.split(' ').includes('dsc-file'))
  assert.ok(renderedBulkRows.length <= 160, `初始分片应限制 DOM 文件行数（实际 ${renderedBulkRows.length}）`)
  controller.store.setState(prev => ({
    repositories: prev.repositories.map(repo => (repo.name === 'alpha'
      ? { ...repo, changes: origChanges, total: repo.staged.length + origChanges.length }
      : repo)),
  }))

  // 2. DiffRows > 400 行虚拟滚动 + > 2000 字符超长单行徽章
  const hugeLines = Array.from({ length: 500 }, (_, i) => (i === 0 ? `+${'x'.repeat(2500)}` : `+line-${i}`))
  routes.diff = {
    path: 'big.js',
    staged: false,
    binary: false,
    truncated: false,
    patchable: true,
    text: `diff --git a/big.js b/big.js\n@@ -0,0 +1,500 @@\n${hugeLines.join('\n')}\n`,
    added: 500,
    removed: 0,
  }
  await controller.openDiff(alphaV5(), 'big.js', false)
  await new Promise(resolve => setTimeout(resolve, 15))
  treeV5 = main.Component({ ...face })
  const diffClasses = collect(treeV5, 'className')
  const spacerCount = diffClasses.filter(cls => cls.includes('dsc-vspacer')).length
  const renderedDiffRows = diffClasses.filter(cls => cls.split(' ').includes('dsc-diff-row')).length
  assert.ok(spacerCount >= 1, '超过 400 行 Diff 应渲染虚拟滚动占位节点 .dsc-vspacer')
  assert.ok(renderedDiffRows < 200, `虚拟滚动应大幅限制实际渲染行数（实际 ${renderedDiffRows}）`)
  assert.ok(diffClasses.some(cls => cls.includes('dsc-long-badge')), '超过 2000 字符的单行应渲染截断徽章 .dsc-long-badge')
  routes.diff = origDiffRoute

  // 3. fileApplications 按扩展名 LRU 缓存（同扩展名二次右键不再发起请求）
  calls.length = 0
  controller.openContextMenu(alphaV5(), { path: 'first.ts', status: 'M' }, { x: 20, y: 20 }, false)
  await new Promise(resolve => setTimeout(resolve, 20))
  const firstAppCalls = calls.filter(entry => entry.action === 'fileApplications').length
  assert.equal(firstAppCalls, 1, '首次右键 .ts 应请求一次 fileApplications')
  controller.closeContextMenu()
  controller.openContextMenu(alphaV5(), { path: 'second.ts', status: 'M' }, { x: 30, y: 30 }, false)
  await new Promise(resolve => setTimeout(resolve, 20))
  const totalAppCalls = calls.filter(entry => entry.action === 'fileApplications').length
  assert.equal(totalAppCalls, 1, '同扩展名 .ts 二次右键应命中 LRU 缓存而不重复请求')
  controller.closeContextMenu()

  // 4. 面板显隐切换不得抛错
  controller.setPanelActive(false)
  controller.setPanelActive(true)
}

// v1.4.6 回归：boot 单例锁 / discard 路径+未跟踪+MM 告警 / 草稿独立订阅 / DiffRows 切文件 key
{
  const alphaV6 = () => controller.store.getState().repositories.find(repo => repo.name === 'alpha')

  // 1. discard 弹窗列出具体目标路径、未跟踪提示与 MM 暂存侧警告
  const baseRepo = alphaV6()
  controller.discard(
    {
      ...baseRepo,
      changes: [{ path: 'README.md', status: 'M' }, { path: 'temp.txt', status: 'U' }],
      staged: [{ path: 'README.md', status: 'M' }],
    },
    ['README.md', 'temp.txt'],
    false,
  )
  const discardMsg = controller.store.getState().confirm?.message ?? ''
  assert.ok(discardMsg.includes('• README.md') && discardMsg.includes('• temp.txt'), 'discard 弹窗应列出具体目标路径')
  assert.ok(discardMsg.includes('未跟踪文件') && discardMsg.includes('回收站'), '含未跟踪文件时应给出回收站/永久删除提示')
  controller.closeConfirm()

  controller.discard(
    {
      ...baseRepo,
      changes: [{ path: 'README.md', status: 'M' }],
      staged: [{ path: 'README.md', status: 'M' }],
    },
    ['README.md'],
    true,
  )
  const mmMsg = controller.store.getState().confirm?.message ?? ''
  assert.ok(mmMsg.includes('工作区还有未暂存修改'), 'MM 文件暂存侧丢弃应明确警告工作区修改将一并清除')
  controller.closeConfirm()

  // 2. 草稿输入走独立 draftStore：store 订阅器 0 次触发，且 store.getState().draft 同步兼容
  let mainStoreEvents = 0
  const unsubMain = controller.store.subscribe(() => { mainStoreEvents += 1 })
  let draftStoreEvents = 0
  const unsubDraft = controller.draftStore.subscribe(() => { draftStoreEvents += 1 })
  controller.setDraft(baseRepo.path, 'feat: 零父级重渲染')
  unsubMain()
  unsubDraft()
  assert.equal(mainStoreEvents, 0, '输入提交信息不得触发主 store 通知')
  assert.equal(draftStoreEvents, 1, '输入提交信息应仅通知 draftStore')
  assert.equal(controller.store.getState().draft[baseRepo.path], 'feat: 零父级重渲染', '主 store 快照仍应同步最新草稿')
  controller.setDraft(baseRepo.path, '')

  // 3. 两个 >400 行 Diff 文件切换时 DiffRows 必须拥有不同 key（触发 scrollTop/viewport 重置）
  const origDiffRouteV6 = routes.diff
  const makeBigDiff = name => ({
    path: name,
    staged: false,
    binary: false,
    truncated: false,
    patchable: true,
    text: `diff --git a/${name} b/${name}\n@@ -0,0 +1,450 @@\n${Array.from({ length: 450 }, (_, i) => `+${name}-${i}`).join('\n')}\n`,
    added: 450,
    removed: 0,
  })
  const findDiffRowsKey = tree => {
    let found = null
    walk(tree, item => {
      if (found === null && item?.type?.name === 'DiffRows') found = item.props?.key ?? null
    })
    return found
  }
  routes.diff = makeBigDiff('file-a.js')
  await controller.openDiff(alphaV6(), 'file-a.js', false)
  await new Promise(resolve => setTimeout(resolve, 15))
  const keyA = findDiffRowsKey(main.Component({ ...face }))
  routes.diff = makeBigDiff('file-b.js')
  await controller.openDiff(alphaV6(), 'file-b.js', false)
  await new Promise(resolve => setTimeout(resolve, 15))
  const keyB = findDiffRowsKey(main.Component({ ...face }))
  assert.ok(keyA !== null && keyB !== null && keyA !== keyB, `切换大 Diff 文件时 DiffRows key 必须变化（${keyA} vs ${keyB}）`)
  routes.diff = origDiffRouteV6

  // 4. 并发调用 boot() 只发出 1 次 bootstrap 请求
  const freshRegs = []
  const freshCtx = {
    effect(cb) { cb(); return () => {} },
    get() { return undefined },
    locale: fakeCtx.locale,
    slots: {
      inject(_key, cb) { cb(); return () => {} },
      register(options, Component) { freshRegs.push({ options, Component }); return () => {} },
    },
  }
  plugin.apply(freshCtx)
  const freshController = freshRegs.find(item => item.options.name === 'main').options.inject().sourceControl
  calls.length = 0
  await Promise.all([freshController.boot(), freshController.boot()])
  const bootstrapCount = calls.filter(entry => entry.action === 'bootstrap').length
  assert.equal(bootstrapCount, 1, `并发 boot() 应合并为 1 次 bootstrap（实际 ${bootstrapCount}）`)
  freshController.dispose()
}

controller.dispose()
console.log('client-render.test.mjs 通过')
} finally {
  await fsp.rm(root, { recursive: true, force: true })
}
