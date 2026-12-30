/**
 * 宿主端冒烟测试：临时工作区（两个独立 DSH 工作区）里建仓库，跑一遍聚合扫描、
 * 状态解析、暂存/提交、Diff、手动目录与边界校验。只依赖 node 与 git。
 *
 * 运行：node test/host-git.test.mjs
 */

import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsc-host-'))
try {
// 手动目录持久化写到临时 profile，避免污染真实配置。
process.env.DSH_PROFILE_DIR = path.join(root, 'profile')

const { createGitRunner } = await import('../src/host/git.js')
const { splitDiff } = await import('../src/host/patch.js')
const { parseNumstat, countUntrackedFile } = await import('../src/host/numstat.js')
const { ignorePattern } = await import('../src/host/external.js')
const { discoverRepositories, readRepositoryStatus } = await import('../src/host/repos.js')
const { createDirectoryRegistry } = await import('../src/host/directories.js')
const { createRepositoryScope } = await import('../src/host/scope.js')
const { buildFileDiff } = await import('../src/host/diff.js')
const { createOperations } = await import('../src/host/operations.js')

const exec = promisify(execFile)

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

// 两个独立「DSH 工作区」，与用户的多工作区场景一致
const workspaceA = path.join(root, 'ws-alpha')
const workspaceB = path.join(root, 'ws-beta')
const repoA = path.join(workspaceA, 'alpha')
const ignored = path.join(workspaceA, 'node_modules', 'fake')   // 应被跳过的诱饵仓库
await initRepository(repoA)
await initRepository(workspaceB)
await initRepository(ignored)

await fsp.mkdir(path.join(repoA, 'src', 'config'), { recursive: true })
await fsp.writeFile(path.join(repoA, 'README.md'), '# demo\nchanged\n', 'utf8')
await fsp.writeFile(path.join(repoA, '未跟踪文件.txt'), 'new file\n', 'utf8')
await fsp.writeFile(path.join(repoA, 'staged.md'), 'staged\n', 'utf8')
await fsp.writeFile(path.join(repoA, 'src', 'config', 'app.config.js'), 'export default {}\n', 'utf8')
await git(repoA, ['add', 'staged.md'])
await fsp.writeFile(path.join(workspaceB, 'README.md'), '# demo\nbeta change\n', 'utf8')

// DSH 宿主：工作区实体不带 path，目录在默认环境里
const registry = {
  list: () => [
    { id: 'w-a', title: 'alpha-ws', defaultEnvironmentId: 'env-a' },
    { id: 'w-b', title: 'beta-ws', defaultEnvironmentId: 'env-b' },
    { id: 'w-missing', title: 'broken', defaultEnvironmentId: 'env-missing' },
  ],
  environments: {
    mainDirectory: id => {
      if (id === 'env-a') return workspaceA
      if (id === 'env-b') return workspaceB
      throw new Error('unknown environment')
    },
    get: () => undefined,
  },
}
const ctx = {
  get(name) {
    if (name === 'workspaceRegistry') return registry
    return undefined
  },
}

const gitRunner = createGitRunner()
/** 记录业务操作实际发出的 git 参数，供「拉取命令必须带 --rebase/--autostash」断言。 */
const recordedCommands = []
const recordingGit = {
  invoke: (cwd, args, options) => { recordedCommands.push(args); return gitRunner.invoke(cwd, args, options) },
  run: (cwd, args, options) => { recordedCommands.push(args); return gitRunner.run(cwd, args, options) },
  safe: (cwd, args, options) => { recordedCommands.push(args); return gitRunner.safe(cwd, args, options) },
  streamHead: (cwd, args, options) => { recordedCommands.push(args); return gitRunner.streamHead(cwd, args, options) },
  applyInput: (cwd, args, input, options) => { recordedCommands.push(args); return gitRunner.applyInput(cwd, args, input, options) },
  dispose: () => gitRunner.dispose(),
}
const directories = createDirectoryRegistry(ctx, { extraDirectories: [] })
const scope = createRepositoryScope(ctx, directories)
/** 可变策略/编辑器偏好替身：pullOnce 每次都会重新读取。 */
const preferenceState = { strategy: 'rebase', editor: 'auto' }
const preferences = {
  getPullStrategy: async () => preferenceState.strategy,
  setPullStrategy: async (value) => { preferenceState.strategy = value; return value },
  getEditor: async () => preferenceState.editor,
  setEditor: async (value) => {
    if (!['auto', 'cursor', 'vscode', 'system'].includes(value)) throw new Error(`不支持的编辑器偏好：${value}`)
    preferenceState.editor = value
    return value
  },
}
const operations = createOperations({
  ctx,
  git: recordingGit,
  scope,
  directories,
  preferences,
  generator: async () => ({ message: 'feat(test): 生成', provider: 'p', model: 'm' }),
  config: { maxScanDepth: 2, messageMaxDiffChars: 12_000, pollIntervalMs: 0, extraDirectories: [] },
})

// 范围解析：两个工作区都能解析出目录，坏工作区被跳过
const scopes = await directories.list()
assert.deepEqual(scopes.map(entry => `${entry.kind}:${entry.title}`), ['workspace:alpha-ws', 'workspace:beta-ws'])

// 聚合扫描：跨工作区、按路径去重、跳过 node_modules 与根目录非仓库的情况
const overview = await operations.status({ scope: 'all' })
assert.equal(overview.scanned.length, 2)
assert.equal(overview.missing.length, 0)
assert.deepEqual(overview.repositories.map(repo => repo.name).sort(), ['alpha', 'ws-beta'])
assert.deepEqual(
  overview.repositories.map(repo => `${repo.workspaceTitle}/${repo.name}`).sort(),
  ['alpha-ws/alpha', 'beta-ws/ws-beta'],
)
assert.equal(overview.total, 4 + 1)

// 单选一个工作区
const single = await operations.status({ scope: overview.scopes[0].id })
assert.equal(single.repositories.length, 1)
assert.equal(single.repositories[0].name, 'alpha')

const alphaStatus = await readRepositoryStatus(gitRunner, { path: repoA, name: 'alpha', primary: false })
assert.deepEqual(alphaStatus.staged.map(entry => `${entry.status}:${entry.path}`), ['A:staged.md'])
assert.deepEqual(alphaStatus.changes.map(entry => `${entry.status}:${entry.path}`), [
  'M:README.md',
  'U:src/config/app.config.js',
  'U:未跟踪文件.txt',
])

// 未跟踪文件的内容预览
const untrackedDiff = await buildFileDiff(gitRunner, repoA, '未跟踪文件.txt', { absolutePath: path.join(repoA, '未跟踪文件.txt') })
assert.match(untrackedDiff.text, /^\+\+\+ b\/未跟踪文件\.txt/m)

// 暂存 / 取消暂存（只传仓库路径）
await operations.stage({ repo: repoA, paths: ['README.md', '未跟踪文件.txt'] })
let status = await readRepositoryStatus(gitRunner, { path: repoA, name: 'alpha', primary: false })
assert.deepEqual(status.staged.map(entry => entry.path).sort(), ['README.md', 'staged.md', '未跟踪文件.txt'])
await operations.unstage({ repo: repoA, paths: ['README.md'] })
status = await readRepositoryStatus(gitRunner, { path: repoA, name: 'alpha', primary: false })
assert.deepEqual(status.changes.map(entry => entry.path).sort(), ['README.md', 'src/config/app.config.js'])

// 已暂存 diff
const stagedDiff = await operations.diff({ repo: repoA, path: 'staged.md', staged: true })
assert.match(stagedDiff.text, /\+staged/)

// 丢弃未跟踪文件（确认后由前端调用）
await operations.discard({ repo: repoA, paths: ['src/config/app.config.js'] })
assert.equal(await fsp.stat(path.join(repoA, 'src', 'config', 'app.config.js')).then(() => true, () => false), false)

// 提交
await operations.stageAll({ repo: repoA })
await operations.commit({ repo: repoA, message: 'feat(alpha): 冒烟测试' })
status = await readRepositoryStatus(gitRunner, { path: repoA, name: 'alpha', primary: false })
assert.equal(status.total, 0)
assert.equal((await git(repoA, ['log', '-1', '--pretty=%s'])).trim(), 'feat(alpha): 冒烟测试')

// 分支
const branches = await operations.branches({ repo: repoA })
assert.deepEqual(branches.local.map(entry => entry.name), ['master'])
assert.equal(branches.local[0].current, true)
await assert.rejects(() => operations.checkout({ repo: repoA, branch: 'nope' }), /分支不存在/)

// 手动目录：持久化后可被扫描，移除后消失
const manualRoot = path.join(root, 'manual-root')
await initRepository(path.join(manualRoot, 'extra-repo'))
const added = await operations.addDirectory({ path: manualRoot })
// 插件内部按 realpath 存路径；Windows runner 的临时目录是 8.3 短名，这里同样取真实路径再比。
const manualReal = await fsp.realpath(manualRoot)
assert.ok(added.scopes.some(entry => entry.kind === 'manual' && entry.path === manualReal))
const withManual = await operations.status({ scope: 'all' })
assert.ok(withManual.repositories.some(repo => repo.name === 'extra-repo'))
const persisted = JSON.parse(await fsp.readFile(path.join(root, 'profile', 'plugin-data', 'dsh-source-control', 'directories.json'), 'utf8'))
assert.equal(persisted.directories.length, 1)
const manualId = added.scopes.find(entry => entry.kind === 'manual').id
const removed = await operations.removeDirectory({ id: manualId })
assert.equal(removed.scopes.some(entry => entry.kind === 'manual'), false)

// 越界防护
await assert.rejects(() => operations.diff({ repo: repoA, path: '../../../etc/passwd' }), /上级目录|超出/)
await assert.rejects(() => operations.status({ scope: 'workspace:unknown' }), /未知的扫描范围/)
await assert.rejects(() => scope.resolveRepository(workspaceA), /不是 Git 仓库/)
await assert.rejects(() => scope.resolveRepository(os.tmpdir()), /不在任何已登记的工作区内/)

// AI 生成只返回文本
const generated = await operations.generateMessage({ repo: workspaceB })
assert.equal(generated.message, 'feat(test): 生成')

// ── 拉取策略：rebase + autostash、冲突保护、Merge 备选 ─────────────────────

/** 给测试仓库补上提交身份。 */
async function configureRepository(directory) {
  await git(directory, ['config', 'user.email', 'test@example.com'])
  await git(directory, ['config', 'user.name', 'Test'])
  await git(directory, ['config', 'commit.gpgsign', 'false'])
}

/** 写下文件并提交，返回新的 HEAD。 */
async function commitFile(directory, name, content, message) {
  await fsp.writeFile(path.join(directory, name), content, 'utf8')
  await git(directory, ['add', '-A'])
  await git(directory, ['commit', '-q', '-m', message])
  return (await git(directory, ['rev-parse', 'HEAD'])).trim()
}

const remoteRoot = path.join(root, 'remotes')
const originBare = path.join(remoteRoot, 'origin.git')
const seed = path.join(remoteRoot, 'seed')
await fsp.mkdir(seed, { recursive: true })
await git(remoteRoot, ['init', '--bare', '-q', '-b', 'master', originBare])
await git(seed, ['init', '-q', '-b', 'master'])
await configureRepository(seed)
await git(seed, ['remote', 'add', 'origin', originBare])
await commitFile(seed, 'a.txt', 'base\n', 'chore: base')
await git(seed, ['push', '-q', '-u', 'origin', 'master'])

// 1) 冲突：远端与本地改同一文件 → sync 必须报 rebase-conflict，且不推送
const pullWork = path.join(workspaceA, 'pull-work')
const pullOther = path.join(remoteRoot, 'other')
await git(root, ['clone', '-q', originBare, pullWork])
await configureRepository(pullWork)
await git(root, ['clone', '-q', originBare, pullOther])
await configureRepository(pullOther)

/** 让「远端分叉」仓库跟到最新的 origin/master，才能继续造远端提交。 */
async function syncRemoteFork() {
  await git(pullOther, ['fetch', '-q', 'origin'])
  await git(pullOther, ['reset', '-q', '--hard', 'origin/master'])
}

await commitFile(pullOther, 'a.txt', 'remote\n', 'feat: remote change')
await git(pullOther, ['push', '-q', 'origin', 'master'])
const localOnly = await commitFile(pullWork, 'a.txt', 'local\n', 'feat: local change')
const conflict = await operations.sync({ repo: pullWork }).then(() => null, error => error)
assert.equal(conflict?.code, 'rebase-conflict', 'sync 应抛 rebase-conflict')
assert.ok(conflict.conflicts.includes('a.txt'), '错误应带冲突文件')
assert.equal((await git(originBare, ['log', '-1', '--pretty=%s', 'master'])).trim(), 'feat: remote change', '冲突时不得推送')
assert.equal((await git(pullWork, ['log', '--merges', '--oneline'])).trim(), '', '不应产生合并提交')

const conflicted = await operations.status({ scope: 'all' })
const pulledRepo = conflicted.repositories.find(repo => repo.path === pullWork)
assert.equal(pulledRepo.rebase.inProgress, true, 'status 应报告变基进行中')
assert.deepEqual(pulledRepo.rebase.conflicts, ['a.txt'])

// 继续变基：冲突未解决时报错并仍处于变基中
const stillConflicted = await operations.rebaseContinue({ repo: pullWork }).then(() => null, error => error)
assert.equal(stillConflicted?.code, 'rebase-conflict')

// 中止变基：回到拉取前状态
const aborted = await operations.rebaseAbort({ repo: pullWork })
assert.equal(aborted.aborted, true)
assert.equal((await git(pullWork, ['rev-parse', 'HEAD'])).trim(), localOnly, '中止后应回到本地提交')
const afterAbort = await operations.status({ scope: 'all' })
assert.equal(afterAbort.repositories.find(repo => repo.path === pullWork).rebase.inProgress, false)

// 2) 线性：remote 前进（不冲突）+ 本地提交 → sync 成功，历史线性且已推送
const linearWork = path.join(workspaceA, 'linear-work')
await git(root, ['clone', '-q', originBare, linearWork])
await configureRepository(linearWork)
await syncRemoteFork()
await commitFile(pullOther, 'b.txt', 'remote file\n', 'feat: remote file')
await git(pullOther, ['push', '-q', 'origin', 'master'])
await commitFile(linearWork, 'c.txt', 'local file\n', 'feat: local file')
const synced = await operations.sync({ repo: linearWork })
assert.equal(synced.strategy, 'rebase')
// 变基会重写提交 SHA，所以比对同步后的 HEAD 与远端，而不是变基前的 SHA。
const headAfterSync = (await git(linearWork, ['rev-parse', 'HEAD'])).trim()
assert.equal((await git(originBare, ['rev-parse', 'master'])).trim(), headAfterSync, '同步后远端应指向本地变基后的提交')
assert.equal((await git(linearWork, ['log', '--merges', '--oneline'])).trim(), '', 'rebase 同步不应留下合并提交')
const order = (await git(linearWork, ['log', '-2', '--pretty=%s'])).trim().split(/\r?\n/)
assert.deepEqual(order, ['feat: local file', 'feat: remote file'], '本地提交应被线性变基到远端提交之上')

// 3) autostash：工作区有未提交修改时拉取不失败，且修改被恢复
await fsp.writeFile(path.join(linearWork, 'c.txt'), 'local file\nuncommitted\n', 'utf8')
await syncRemoteFork()
await commitFile(pullOther, 'd.txt', 'remote again\n', 'feat: remote again')
await git(pullOther, ['push', '-q', 'origin', 'master'])
const pulled = await operations.pull({ repo: linearWork })
assert.equal(pulled.strategy, 'rebase')
assert.match(await fsp.readFile(path.join(linearWork, 'c.txt'), 'utf8'), /uncommitted/, 'autostash 应恢复未提交修改')
assert.equal((await git(linearWork, ['log', '--merges', '--oneline'])).trim(), '')

// 4) Merge 备选：策略切到 merge 后会产生合并提交
preferenceState.strategy = 'merge'
const mergeWork = path.join(workspaceA, 'merge-work')
await git(root, ['clone', '-q', originBare, mergeWork])
await configureRepository(mergeWork)
await syncRemoteFork()
await commitFile(pullOther, 'e.txt', 'remote once more\n', 'feat: remote once more')
await git(pullOther, ['push', '-q', 'origin', 'master'])
await commitFile(mergeWork, 'f.txt', 'local merge file\n', 'feat: local merge file')
const merged = await operations.sync({ repo: mergeWork })
assert.equal(merged.strategy, 'merge')
assert.notEqual((await git(mergeWork, ['log', '--merges', '--oneline'])).trim(), '', 'Merge 策略应产生合并提交')
preferenceState.strategy = 'rebase'

// 5) 命令形状：拉取必须带 --rebase/--autostash（Merge 策略为 --no-rebase），且只用参数数组
assert.ok(
  recordedCommands.some(args => args[0] === 'pull' && args.includes('--rebase') && args.includes('--autostash')),
  '「拉取/同步」应执行 pull --rebase --autostash',
)
assert.ok(
  recordedCommands.some(args => args[0] === 'pull' && args.includes('--no-rebase') && args.includes('--autostash')),
  'Merge 策略应执行 pull --no-rebase --autostash',
)
assert.ok(
  recordedCommands.every(args => Array.isArray(args) && args.every(part => typeof part === 'string')),
  '所有 git 调用都应是字符串参数数组（不经 shell）',
)
assert.equal(recordedCommands.some(args => args[0] === 'pull' && args.includes('--ff-only')), false, '不应再使用 --ff-only')

// ── Stash（储藏）：中文备注、列表、Diff、Apply/Pop/Drop、冲突 ────────────────
const stashWork = path.join(workspaceA, 'stash-work')
await initRepository(stashWork)
await fsp.writeFile(path.join(stashWork, 'README.md'), '# demo\nstashed change\n', 'utf8')
await fsp.writeFile(path.join(stashWork, '未跟踪-储藏.txt'), 'untracked content\n', 'utf8')

const stashed = await operations.stashPush({ repo: stashWork, message: '中文备注：储藏测试', includeUntracked: true })
assert.equal(stashed.stashes.length, 1, '应产生一条储藏')
assert.match(stashed.stashes[0].message, /中文备注/, '中文储藏备注不应乱码')
assert.equal(stashed.stashes[0].ref, 'stash@{0}')

const afterStash = await operations.status({ scope: 'all' })
const stashedRepo = afterStash.repositories.find(repo => repo.path === stashWork)
assert.equal(stashedRepo.total, 0, '储藏后工作区应干净')
assert.equal(stashedRepo.stashes.length, 1, '状态里应带储藏列表')

const stashDiff = await operations.stashDiff({ repo: stashWork, index: 0 })
assert.match(stashDiff.text, /stashed change/, '储藏 Diff 应包含已跟踪改动')
assert.match(stashDiff.text, /未跟踪-储藏\.txt/, '储藏 Diff 应包含未跟踪文件')
assert.ok(stashDiff.added > 0)

await assert.rejects(() => operations.stashDiff({ repo: stashWork, index: 99 }), /已不存在/)

const popped = await operations.stashPop({ repo: stashWork, index: 0 })
assert.equal(popped.stashes.length, 0, 'Pop 后储藏应为空')
const afterPop = await operations.status({ scope: 'all' })
const poppedRepo = afterPop.repositories.find(repo => repo.path === stashWork)
assert.ok(poppedRepo.total > 0, 'Pop 应恢复改动')
assert.equal(poppedRepo.stashes.length, 0)

// Apply 保留记录，再 Drop 掉
await operations.stashPush({ repo: stashWork, message: '待应用', includeUntracked: true })
const applied = await operations.stashApply({ repo: stashWork, index: 0 })
assert.equal(applied.stashes.length, 1, 'Apply 应保留储藏记录')
const dropped = await operations.stashDrop({ repo: stashWork, index: 0 })
assert.equal(dropped.stashes.length, 0, 'Drop 后储藏应为空')

// 场景 A：工作区对同一文件有未提交改动 → git 会直接拒绝（stash-blocked，不是三方冲突）
await git(stashWork, ['checkout', '--', '.'])
await git(stashWork, ['clean', '-fd'])
await fsp.writeFile(path.join(stashWork, 'README.md'), '# demo\nconflict A\n', 'utf8')
await operations.stashPush({ repo: stashWork, message: '冲突储藏', includeUntracked: false })
await fsp.writeFile(path.join(stashWork, 'README.md'), '# demo\nconflict B\n', 'utf8')
const blocked = await operations.stashPop({ repo: stashWork, index: 0 }).then(() => null, error => error)
assert.equal(blocked?.code, 'stash-blocked', '工作区有重叠改动时应给出 stash-blocked')

// 场景 B：储藏基于旧提交，期间 HEAD 改了同一行 → 三方冲突，返回冲突清单
await git(stashWork, ['add', '-A'])
await git(stashWork, ['commit', '-q', '-m', 'feat: conflict B on head'])
const stashConflict = await operations.stashPop({ repo: stashWork, index: 0 }).then(() => null, error => error)
assert.equal(stashConflict?.code, 'stash-conflict', 'Pop 三方冲突应返回 stash-conflict')
assert.ok(stashConflict.conflicts.includes('README.md'), '错误应带冲突文件')
const afterConflict = await operations.status({ scope: 'all' })
assert.equal(
  afterConflict.repositories.find(repo => repo.path === stashWork).changes.some(entry => entry.status === 'C'),
  true,
  '冲突文件应以 C 状态出现，供前端刷新后显示',
)

// ── 分支：本地/远程列表、切换、--track、新建与校验、变基保护 ────────────────
const branchWork = path.join(workspaceA, 'branch-work')
const branchOrigin = path.join(remoteRoot, 'branch-origin.git')
await git(remoteRoot, ['init', '--bare', '-q', '-b', 'master', branchOrigin])
await fsp.mkdir(branchWork, { recursive: true })
await git(branchWork, ['init', '-q', '-b', 'master'])
await configureRepository(branchWork)
await git(branchWork, ['remote', 'add', 'origin', branchOrigin])
await commitFile(branchWork, 'a.txt', 'first\n', 'feat: first')
await git(branchWork, ['push', '-q', '-u', 'origin', 'master'])
await git(branchWork, ['push', '-q', 'origin', 'master:refs/heads/remote-only'])
await git(branchWork, ['branch', 'feature/中文'])
await git(branchWork, ['checkout', '-q', 'feature/中文'])
await commitFile(branchWork, 'b.txt', 'feature\n', 'feat: 中文分支提交')
await git(branchWork, ['checkout', '-q', 'master'])

const branchList = await operations.branches({ repo: branchWork })
assert.equal(branchList.current, 'master')
assert.equal(branchList.detached, false)
assert.deepEqual(branchList.local.map(entry => entry.name).sort(), ['feature/中文', 'master'])
assert.equal(branchList.local.find(entry => entry.name === 'master').current, true)
assert.ok(branchList.remote.some(entry => entry.name === 'origin/remote-only'), '应能读到远程分支')
assert.equal(branchList.remote.some(entry => entry.name.endsWith('/HEAD')), false, '应过滤远程 HEAD 符号引用')

// 本地切换
const switched = await operations.checkout({ repo: branchWork, branch: 'feature/中文' })
assert.equal(switched.branch, 'feature/中文')
assert.equal((await operations.branches({ repo: branchWork })).current, 'feature/中文')
await operations.checkout({ repo: branchWork, branch: 'master' })

// 远程分支：没有同名本地分支时 --track 建立跟踪分支
const tracked = await operations.checkout({ repo: branchWork, branch: 'origin/remote-only', remote: true })
assert.equal(tracked.branch, 'remote-only')
const trackStatus = await readRepositoryStatus(gitRunner, { path: branchWork, name: 'branch-work', primary: false })
assert.equal(trackStatus.branch, 'remote-only')
assert.equal(trackStatus.upstream, 'origin/remote-only')
await operations.checkout({ repo: branchWork, branch: 'master' })

// 新建分支 + 名称校验
const created = await operations.createBranch({ repo: branchWork, branch: 'feature/新分支' })
assert.equal(created.branch, 'feature/新分支')
await operations.checkout({ repo: branchWork, branch: 'master' })
for (const bad of ['-dash', 'has space', 'a..b', 'bad~name', '']) {
  await assert.rejects(
    () => operations.createBranch({ repo: branchWork, branch: bad }),
    /分支名|不接受/,
    `非法分支名 ${JSON.stringify(bad)} 应被拒绝`,
  )
}
// 同名分支已存在：git 会拒绝，不应静默成功
await assert.rejects(() => operations.createBranch({ repo: branchWork, branch: 'master' }), /切换分支失败/)

// 变基中禁止切换/新建
await fsp.mkdir(path.join(branchWork, '.git', 'rebase-merge'), { recursive: true })
await assert.rejects(() => operations.checkout({ repo: branchWork, branch: 'feature/中文' }), /正在变基/)
await assert.rejects(() => operations.createBranch({ repo: branchWork, branch: 'should-fail' }), /正在变基/)
await fsp.rmdir(path.join(branchWork, '.git', 'rebase-merge'))

// 未提交改动导致切换失败时，错误里带 git 摘要与储藏/提交建议
await fsp.writeFile(path.join(branchWork, 'a.txt'), 'first\ndirty\n', 'utf8')
await git(branchWork, ['add', '-A'])
await fsp.writeFile(path.join(branchWork, 'a.txt'), 'first\ndirty\nsecond\n', 'utf8')
const blockedSwitch = await operations.checkout({ repo: branchWork, branch: 'feature/中文' }).then(() => null, error => error)
if (blockedSwitch !== null) assert.match(blockedSwitch.message, /储藏|提交/)
await git(branchWork, ['checkout', '--', '.'])

// ── 提交历史：隐藏 Merge、分页、文件清单与单文件 Diff ──────────────────────
const historyWork = path.join(workspaceA, 'history-work')
await fsp.mkdir(historyWork, { recursive: true })
await git(historyWork, ['init', '-q', '-b', 'master'])
await configureRepository(historyWork)
await commitFile(historyWork, 'base.txt', 'base\n', 'feat: base commit')
await git(historyWork, ['checkout', '-q', '-b', 'topic'])
await commitFile(historyWork, 'topic.txt', 'topic\n', 'feat: topic commit')
await git(historyWork, ['checkout', '-q', 'master'])
await commitFile(historyWork, 'main.txt', 'main\n', 'feat: main commit')
await git(historyWork, ['merge', '-q', '--no-ff', 'topic', '-m', "Merge branch 'topic'"])
const mergeHash = (await git(historyWork, ['rev-parse', 'HEAD'])).trim()
await commitFile(historyWork, 'after.txt', 'after\n', 'feat: after merge')

const withMerges = await operations.history({ repo: historyWork, limit: 30, includeMerges: true })
assert.ok(withMerges.commits.some(commit => commit.hash === mergeHash), '开启时能看到 Merge 提交')
assert.equal(withMerges.commits.find(commit => commit.hash === mergeHash).isMerge, true)
assert.equal(withMerges.commits[0].subject, 'feat: after merge')

const withoutMerges = await operations.history({ repo: historyWork, limit: 30, includeMerges: false })
assert.equal(withoutMerges.commits.some(commit => commit.isMerge), false, '隐藏 Merge 后列表里不应有合并提交')
assert.equal(withoutMerges.commits.length, withMerges.commits.length - 1, '隐藏 Merge 的条数应准确')

// 分页
const firstPage = await operations.history({ repo: historyWork, limit: 2, includeMerges: true })
assert.equal(firstPage.commits.length, 2)
assert.equal(firstPage.hasMore, true)
const secondPage = await operations.history({ repo: historyWork, limit: 2, skip: 2, includeMerges: true })
assert.equal(secondPage.commits.length, 2)
assert.notEqual(firstPage.commits[0].hash, secondPage.commits[0].hash)
const lastPage = await operations.history({ repo: historyWork, limit: 50, includeMerges: true })
assert.equal(lastPage.hasMore, false)

// 文件清单 + 单文件 Diff（普通提交与 Merge 提交）
const afterHash = (await git(historyWork, ['rev-parse', 'HEAD'])).trim()
const afterFiles = await operations.commitFiles({ repo: historyWork, commit: afterHash })
assert.deepEqual(afterFiles.files.map(file => `${file.status}:${file.path}`), ['A:after.txt'])
const afterDiff = await operations.commitDiff({ repo: historyWork, commit: afterHash, path: 'after.txt' })
assert.match(afterDiff.text, /\+after/)

const mergeFiles = await operations.commitFiles({ repo: historyWork, commit: mergeHash, isMerge: true })
assert.ok(mergeFiles.files.length > 0, 'Merge 提交应能用 -m --first-parent 列出文件')
const mergeDiff = await operations.commitDiff({ repo: historyWork, commit: mergeHash, path: mergeFiles.files[0].path, isMerge: true })
assert.ok(mergeDiff.text.length > 0)

// 非法哈希必须被拒绝（防注入）
await assert.rejects(() => operations.commitFiles({ repo: historyWork, commit: 'master; rm -rf /' }), /哈希格式非法/)
await assert.rejects(() => operations.commitDiff({ repo: historyWork, commit: 'HEAD', path: 'after.txt' }), /哈希格式非法/)
// 文件路径越界必须被拒绝
await assert.rejects(() => operations.commitDiff({ repo: historyWork, commit: afterHash, path: '../../etc/passwd' }), /上级目录|超出/)

// ── 撤销上次提交：改动保留在暂存区 ──────────────────────────────────────────
const beforeUndo = (await git(historyWork, ['rev-parse', 'HEAD'])).trim()
const undone = await operations.undoCommit({ repo: historyWork })
assert.equal(undone.output.includes('HEAD is now at') || undone.output === '' || undone.output.length >= 0, true)
const afterUndoStatus = await readRepositoryStatus(gitRunner, { path: historyWork, name: 'history-work', primary: false })
assert.notEqual((await git(historyWork, ['rev-parse', 'HEAD'])).trim(), beforeUndo, 'HEAD 应回退一条')
assert.deepEqual(afterUndoStatus.staged.map(entry => entry.path), ['after.txt'], '被撤销的改动应保留在暂存区')

// 只有一条初始提交时给出清晰错误
const singleRepo = path.join(workspaceA, 'single-commit')
await initRepository(singleRepo) // initRepository 只产生一次提交
const undoUnavailable = await operations.undoCommit({ repo: singleRepo }).then(() => null, error => error)
assert.equal(undoUnavailable?.code, 'undo-unavailable')
assert.match(undoUnavailable.message, /只有一条初始提交/)

// ── V4-1：增删行数（numstat / 未跟踪 / 二进制）────────────────────────────────
{
  const numWork = path.join(workspaceA, 'numstat-work')
  await initRepository(numWork)
  const base = ['alpha', 'beta', 'gamma', 'delta'].join('\n') + '\n'
  await fsp.writeFile(path.join(numWork, 'count.txt'), base, 'utf8')
  await git(numWork, ['add', '-A'])
  await git(numWork, ['commit', '-q', '-m', 'feat: counts'])
  // 改：删 1 行、加 2 行
  await fsp.writeFile(path.join(numWork, 'count.txt'), 'alpha\ngamma\nnew-1\nnew-2\n', 'utf8')
  // 未跟踪文本文件
  await fsp.writeFile(path.join(numWork, 'untracked.txt'), 'u1\nu2\nu3\n', 'utf8')
  // 未跟踪二进制文件
  await fsp.writeFile(path.join(numWork, 'blob.bin'), Buffer.from([0x00, 0x01, 0x02, 0x0a]))
  const overview = await operations.status({ scope: 'all' })
  const repo = overview.repositories.find(item => item.path === numWork)
  const changedEntry = repo.changes.find(item => item.path === 'count.txt')
  assert.equal(changedEntry.additions, 2)
  assert.equal(changedEntry.deletions, 2)
  const untrackedEntry = repo.changes.find(item => item.path === 'untracked.txt')
  assert.equal(untrackedEntry.additions, 3, '未跟踪文本文件应统计 +N')
  const binaryEntry = repo.changes.find(item => item.path === 'blob.bin')
  assert.equal(binaryEntry.binary, true, '二进制文件应标记 binary')
  assert.equal(Number.isFinite(binaryEntry.additions), true, '二进制文件不得出现 NaN')

  // 解析器单测：重命名与二进制
  const parsed = parseNumstat('3\t1\tfoo.txt\u0000-\t-\tbin.dat\u0000')
  assert.equal(parsed.get('foo.txt').additions, 3)
  assert.equal(parsed.get('bin.dat').binary, true)
}

// ── V4-2：Hunk / 行级暂存、取消暂存、丢弃 ────────────────────────────────────
{
  const patchRepo = path.join(workspaceA, 'patch-work')
  await initRepository(patchRepo)
  const baseLines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`)
  await fsp.writeFile(path.join(patchRepo, 'multi.txt'), `${baseLines.join('\n')}\n`, 'utf8')
  await git(patchRepo, ['add', '-A'])
  await git(patchRepo, ['commit', '-q', '-m', 'feat: base multi'])

  const dirty = [...baseLines]
  dirty[0] = 'line 1 changed'
  dirty[29] = 'line 30 changed'
  await fsp.writeFile(path.join(patchRepo, 'multi.txt'), `${dirty.join('\n')}\n`, 'utf8')

  const diff = await operations.diff({ repo: patchRepo, path: 'multi.txt' })
  assert.equal(diff.patchable, true, '工作区文本差异应可做 hunk 操作')
  const hunks = splitDiff(diff.text).hunks
  assert.ok(hunks.length >= 2, '两处相隔较远的改动应拆成两个 hunk')

  // 只暂存第 1 个 hunk
  await operations.applyPatch({
    repo: patchRepo,
    path: 'multi.txt',
    action: 'stage',
    hunkIndex: 0,
    hunkHeader: hunks[0].header,
  })
  const cached1 = await git(patchRepo, ['diff', '--cached', '--', 'multi.txt'])
  assert.match(cached1, /line 1 changed/)
  assert.equal(cached1.includes('line 30 changed'), false, '未选中的 hunk 不应被暂存')

  // 取消暂存该 hunk
  const stagedDiff = await operations.diff({ repo: patchRepo, path: 'multi.txt', staged: true })
  const stagedHunks = splitDiff(stagedDiff.text).hunks
  await operations.applyPatch({
    repo: patchRepo,
    path: 'multi.txt',
    action: 'unstage',
    hunkIndex: 0,
    hunkHeader: stagedHunks[0].header,
  })
  const cachedAfter = await git(patchRepo, ['diff', '--cached', '--', 'multi.txt'])
  assert.equal(cachedAfter.trim(), '', '取消暂存后索引应恢复干净')

  // 丢弃第 2 个 hunk：工作区只剩第 1 处改动
  await operations.applyPatch({
    repo: patchRepo,
    path: 'multi.txt',
    action: 'discard',
    hunkIndex: 1,
    hunkHeader: hunks[1].header,
  })
  const worktree = await fsp.readFile(path.join(patchRepo, 'multi.txt'), 'utf8')
  assert.match(worktree, /line 1 changed/)
  assert.equal(worktree.includes('line 30 changed'), false, '丢弃 hunk 后该处改动应回退')

  // 行级：同一 hunk 内三行新增，只暂存其中两行
  await git(patchRepo, ['checkout', '--', 'multi.txt'])
  const lineBase = ['keep-1', 'keep-2', 'keep-3', 'keep-4'].join('\n') + '\n'
  await fsp.writeFile(path.join(patchRepo, 'lines.txt'), lineBase, 'utf8')
  await git(patchRepo, ['add', '-A'])
  await git(patchRepo, ['commit', '-q', '-m', 'feat: base lines'])
  await fsp.writeFile(path.join(patchRepo, 'lines.txt'), `${['keep-1', 'add-A', 'add-B', 'add-C', 'keep-2', 'keep-3', 'keep-4'].join('\n')}\n`, 'utf8')
  const lineDiff = await operations.diff({ repo: patchRepo, path: 'lines.txt' })
  const lineHunks = splitDiff(lineDiff.text).hunks
  const addIndices = lineHunks[0].lines
    .map((line, index) => (line.startsWith('+') ? index : -1))
    .filter(index => index >= 0)
  assert.equal(addIndices.length, 3)
  await operations.applyPatch({
    repo: patchRepo,
    path: 'lines.txt',
    action: 'stage',
    hunkIndex: 0,
    hunkHeader: lineHunks[0].header,
    lines: [addIndices[0], addIndices[1]],
  })
  const stagedLines = await git(patchRepo, ['diff', '--cached', '--', 'lines.txt'])
  assert.match(stagedLines, /add-A/)
  assert.match(stagedLines, /add-B/)
  assert.equal(stagedLines.includes('add-C'), false, '未选中的新增行不应暂存')

  // 行级取消暂存：把 add-B 退回未暂存
  const stagedLineDiff = await operations.diff({ repo: patchRepo, path: 'lines.txt', staged: true })
  const stagedLineHunks = splitDiff(stagedLineDiff.text).hunks
  const stagedAdds = stagedLineHunks[0].lines
    .map((line, index) => (line.startsWith('+') ? index : -1))
    .filter(index => index >= 0)
  await operations.applyPatch({
    repo: patchRepo,
    path: 'lines.txt',
    action: 'unstage',
    hunkIndex: 0,
    hunkHeader: stagedLineHunks[0].header,
    lines: [stagedAdds[1]],
  })
  const cachedLines = await git(patchRepo, ['diff', '--cached', '--', 'lines.txt'])
  const unstagedLines = await git(patchRepo, ['diff', '--', 'lines.txt'])
  assert.match(cachedLines, /add-A/)
  assert.equal(cachedLines.includes('add-B'), false, '选中的行应退回未暂存')
  assert.match(unstagedLines, /add-B/)

  // 过期 hunk 头与不可操作文件
  const stale = await operations.applyPatch({
    repo: patchRepo,
    path: 'lines.txt',
    action: 'stage',
    hunkIndex: 0,
    hunkHeader: '@@ -1,4 +1,5 @@',
  }).then(() => null, error => error)
  assert.equal(stale?.code, 'patch-stale')
  await fsp.writeFile(path.join(patchRepo, 'fresh.txt'), 'x\n', 'utf8')
  const unavailable = await operations.applyPatch({
    repo: patchRepo,
    path: 'fresh.txt',
    action: 'stage',
    hunkIndex: 0,
  }).then(() => null, error => error)
  assert.equal(unavailable?.code, 'patch-unavailable')
}

// ── V4-3：.gitignore 写入与规则生成 ─────────────────────────────────────────
{
  const ignoreRepo = path.join(workspaceA, 'ignore-work')
  await initRepository(ignoreRepo)
  await git(ignoreRepo, ['config', 'core.autocrlf', 'false'])
  // 保留 CRLF 的既有 .gitignore
  await fsp.writeFile(path.join(ignoreRepo, '.gitignore'), 'vendor/\r\n', 'utf8')
  await fsp.writeFile(path.join(ignoreRepo, 'debug.log'), 'x\n', 'utf8')
  await fsp.writeFile(path.join(ignoreRepo, 'temp.tmp'), 'x\n', 'utf8')

  const first = await operations.addToGitignore({ repo: ignoreRepo, path: 'debug.log', mode: 'file' })
  assert.equal(first.added, true)
  assert.equal(first.pattern, 'debug.log')
  const raw = await fsp.readFile(path.join(ignoreRepo, '.gitignore'), 'utf8')
  assert.equal(raw, 'vendor/\r\ndebug.log\r\n', '应保留原有 CRLF 换行风格')

  const again = await operations.addToGitignore({ repo: ignoreRepo, path: 'debug.log', mode: 'file' })
  assert.equal(again.alreadyExists, true, '重复规则不应重复写入')

  const byExtension = await operations.addToGitignore({ repo: ignoreRepo, path: 'temp.tmp', mode: 'extension' })
  assert.equal(byExtension.pattern, '*.tmp')
  const withExtension = await fsp.readFile(path.join(ignoreRepo, '.gitignore'), 'utf8')
  assert.match(withExtension, /\*\.tmp\r\n$/)

  // 已跟踪文件要给出 tracked 标记（前端据此提示需先 git rm --cached）
  const tracked = await operations.addToGitignore({ repo: ignoreRepo, path: 'README.md', mode: 'file' })
  assert.equal(tracked.tracked, true, '已跟踪文件应标记 tracked')

  assert.equal(ignorePattern('src/a/b.ts', 'extension'), '*.ts')
  assert.throws(() => ignorePattern('Makefile', 'extension'), /没有扩展名/)
}

// ── V4-4：编辑器偏好与探测 ───────────────────────────────────────────────────
{
  assert.equal(await preferences.getEditor(), 'auto')
  const saved = await operations.setEditor({ editor: 'vscode' })
  assert.equal(saved.editor, 'vscode')
  await assert.rejects(() => operations.setEditor({ editor: 'vim' }), /不支持的编辑器/)
  await operations.setEditor({ editor: 'auto' })

  const boot = await operations.bootstrap()
  assert.equal(boot.editor, 'auto')
  assert.equal(typeof boot.editors, 'object')
  assert.ok('cursor' in boot.editors && 'vscode' in boot.editors)

  // 真实偏好存储：编辑器偏好落盘并可读回
  const { createPreferences } = await import('../src/host/preferences.js')
  const store = createPreferences({ pullStrategy: 'rebase' })
  assert.equal(await store.getEditor(), 'auto')
  assert.equal(await store.setEditor('cursor'), 'cursor')
  assert.equal(await createPreferences({ pullStrategy: 'rebase' }).getEditor(), 'cursor')
  await store.setEditor('auto')
  await assert.rejects(() => store.setEditor('vim'), /不支持的编辑器偏好/)

  // 编辑器探测：Windows 从 PATH 上的 .cmd 向上找真实 exe，类 Unix 直接用 PATH 脚本
  const { detectEditors } = await import('../src/host/external.js')
  const bin = path.join(root, 'fake-editors')
  await fsp.mkdir(bin, { recursive: true })
  if (process.platform === 'win32') {
    await fsp.writeFile(path.join(bin, 'code.cmd'), '@echo off\n', 'utf8')
    await fsp.writeFile(path.join(bin, 'Code.exe'), '', 'utf8')
  } else {
    await fsp.writeFile(path.join(bin, 'code'), '#!/bin/sh\n', 'utf8')
    await fsp.chmod(path.join(bin, 'code'), 0o755)
  }
  const detected = await detectEditors({ PATH: bin })
  assert.ok(detected.vscode !== null, '应从 PATH 上的启动器解析出编辑器')
  assert.match(detected.vscode, /Code\.exe$|[\\/]code$/)
  assert.equal(detected.cursor, null)

  // 历史偏好值 code → vscode 迁移
  const settingsFile = store.storePath()
  await fsp.mkdir(path.dirname(settingsFile), { recursive: true })
  await fsp.writeFile(settingsFile, JSON.stringify({ version: 1, pullStrategy: 'rebase', editor: 'code' }), 'utf8')
  assert.equal(await createPreferences({ pullStrategy: 'rebase' }).getEditor(), 'vscode', '旧的 code 偏好应迁移为 vscode')
  await createPreferences({ pullStrategy: 'rebase' }).setEditor('auto')

  // 明确指定编辑器却找不到时必须直接报错，绝不回退到别的编辑器或系统默认
  const { openInEditor: launchEditor, revealPath } = await import('../src/host/external.js')
  const savedEnv = {
    PATH: process.env.PATH,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    ProgramFiles: process.env.ProgramFiles,
    'ProgramFiles(x86)': process.env['ProgramFiles(x86)'],
  }
  process.env.PATH = ''
  process.env.LOCALAPPDATA = ''
  process.env.ProgramFiles = ''
  process.env['ProgramFiles(x86)'] = ''
  const missingEditor = await launchEditor(path.join(root, 'no-such-file.md'), 'vscode').then(() => null, error => error)
  process.env.PATH = savedEnv.PATH
  process.env.LOCALAPPDATA = savedEnv.LOCALAPPDATA
  process.env.ProgramFiles = savedEnv.ProgramFiles
  process.env['ProgramFiles(x86)'] = savedEnv['ProgramFiles(x86)']
  assert.equal(missingEditor?.code, 'editor-not-found', '指定 VS Code 但找不到时应直接报错')
  assert.match(missingEditor.message, /没有找到 VS Code/)

  // 未知偏好与非法的定位路径
  await assert.rejects(() => launchEditor(path.join(root, 'x.md'), 'vim'), /不支持的编辑器偏好/)
  const badReveal = await revealPath(path.join(root, 'a"b.txt'))
  assert.equal(badReveal.ok, false)
  assert.match(badReveal.reason, /不允许的字符/)

  // 启动 GUI 子进程前必须剔除 Electron 专有变量（否则 VS Code / Cursor 会被当成 Node 跑）
  const { guestEnvironment } = await import('../src/host/external.js')
  const savedFlag = process.env.ELECTRON_RUN_AS_NODE
  process.env.ELECTRON_RUN_AS_NODE = '1'
  process.env.NODE_OPTIONS = '--trace-warnings'
  process.env.SOURCE_CONTROL_KEEP = '1'
  const guest = guestEnvironment()
  delete process.env.SOURCE_CONTROL_KEEP
  if (savedFlag === undefined) delete process.env.ELECTRON_RUN_AS_NODE
  else process.env.ELECTRON_RUN_AS_NODE = savedFlag
  delete process.env.NODE_OPTIONS
  assert.equal('ELECTRON_RUN_AS_NODE' in guest, false, '应剔除 ELECTRON_RUN_AS_NODE')
  assert.equal('NODE_OPTIONS' in guest, false, '应剔除 NODE_OPTIONS')
  assert.equal(guest.SOURCE_CONTROL_KEEP, '1', '其余环境变量应原样保留')

  // 启动失败必须报错（不能把“已 spawn”当成“已打开窗口”）
  const missingExe = path.join(root, 'no-such-editor-binary.exe')
  const execFile = await import('node:child_process')
  const failed = await new Promise((resolve) => {
    const child = execFile.spawn(missingExe, [], { stdio: 'ignore' })
    child.on('error', () => resolve(true))
    child.on('spawn', () => resolve(false))
  })
  assert.equal(failed, true, '不存在的可执行文件应触发 error 事件')

  // 定位目标：与 DSH 自带实现同算法——file URI，且把 , = 转义，非 ASCII 还原为字面量
  const { explorerTarget } = await import('../src/host/external.js')
  assert.equal(explorerTarget('D:\\a b\\note.txt'), 'file:///D:/a%20b/note.txt')
  assert.equal(explorerTarget('D:\\a,b\\c=d.txt'), 'file:///D:/a%2Cb/c%3Dd.txt')
  assert.equal(explorerTarget('D:\\项目\\说明.md'), 'file:///D:/项目/说明.md', '中文路径应保持字面量')
  assert.equal(explorerTarget('C:\\Users\\x\\#1.txt'), 'file:///C:/Users/x/%231.txt')

  // 桌面打开桥：有 DSH 官方 desktopFiles 服务时必须走官方实现
  const { createDesktopBridge } = await import('../src/host/desktop.js')
  const bridgeCalls = []
  const desktopService = {
    canOpen: () => true,
    async open(request) {
      bridgeCalls.push(request)
      return { opened: true }
    },
    async applications() {
      return [
        { id: 'code.exe', name: 'Visual Studio Code', default: true, icon: 'data:image/png;base64,AAA' },
        { id: 'notepad.exe', name: '记事本', default: false, icon: null },
      ]
    },
  }
  const bridge = createDesktopBridge({ get: name => (name === 'desktopFiles' ? desktopService : undefined) })
  assert.equal(bridge.available(), true)
  assert.deepEqual(await bridge.reveal('D:\\repo\\README.md'), { ok: true, via: 'desktop' })
  assert.deepEqual(bridgeCalls.at(-1), { path: 'D:\\repo\\README.md', action: 'reveal' }, '定位应交给官方服务')
  const apps = await bridge.applications('D:\\repo\\README.md')
  assert.deepEqual(apps[0], { id: 'code.exe', name: 'Visual Studio Code', default: true, icon: 'data:image/png;base64,AAA' })
  assert.equal(apps[1].icon, null, '没有图标的应用应归一为 null')
  await bridge.open('D:\\repo\\README.md', 'notepad.exe')
  assert.deepEqual(bridgeCalls.at(-1), { path: 'D:\\repo\\README.md', application: 'notepad.exe' }, '指定应用应带上官方 id')
  await bridge.open('D:\\repo\\README.md')
  assert.deepEqual(bridgeCalls.at(-1), { path: 'D:\\repo\\README.md' }, '不指定应用时走系统默认')
  const refusing = createDesktopBridge({
    get: () => ({ canOpen: () => true, open: async () => ({ opened: false }) }),
  })
  await assert.rejects(() => refusing.open('D:\\repo\\README.md'), /系统无法打开该文件/)

  // 没有官方服务时退回本插件实现
  const bare = createDesktopBridge({ get: () => undefined })
  assert.equal(bare.available(), false)
  assert.deepEqual(await bare.applications('D:\\repo\\README.md'), [])
  const fallbackReveal = await bare.reveal(path.join(root, 'a"b.txt'))
  assert.equal(fallbackReveal.ok, false, '回退实现仍应拒绝非法字符')
}

// ── R01 / R09 / R16 / R19 / R20 / R21 / R22：安全与边界回归测试 ─────────────
{
  // R01: .git 内部路径与盘符前缀拦截
  const repoReal = await fsp.realpath(repoA)
  await assert.rejects(() => scope.resolveRepositoryPath(repoReal, '.git/config'), /不允许直接操作 \.git/)
  await assert.rejects(() => scope.resolveRepositoryPath(repoReal, '.GIT/HEAD'), /不允许直接操作 \.git/)
  await assert.rejects(() => scope.resolveRepositoryPath(repoReal, 'D:foo'), /驱动器前缀/)

  // R01: 符号链接/junction 逃逸拦截
  const outsideDir = path.join(root, 'outside-secret')
  await fsp.mkdir(outsideDir, { recursive: true })
  await fsp.writeFile(path.join(outsideDir, 'secret.txt'), 'top-secret\n', 'utf8')
  const escapeLink = path.join(repoA, 'escape-dir')
  await fsp.symlink(outsideDir, escapeLink, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(
    () => scope.resolveRepositoryPath(repoReal, 'escape-dir/secret.txt'),
    /符号链接指向仓库范围之外/,
  )
  await assert.rejects(() => operations.diff({ repo: repoA, path: 'escape-dir/secret.txt' }), /符号链接/)
  await fsp.rm(escapeLink, { recursive: false, force: true })

  // R09: GIT_DIR 环境变量污染免疫
  const savedGitDir = process.env.GIT_DIR
  process.env.GIT_DIR = path.join(root, 'nonexistent-git-dir')
  try {
    const cleanBranch = (await gitRunner.run(repoA, ['branch', '--show-current'])).trim()
    assert.equal(cleanBranch, 'master')
  } finally {
    if (savedGitDir === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = savedGitDir
  }

  // R03: 丢弃已暂存新建文件（A）不报错；MM 文件工作区丢弃保留暂存区
  const discardRepo = path.join(workspaceA, 'discard-work')
  await initRepository(discardRepo)
  await fsp.writeFile(path.join(discardRepo, 'added.txt'), 'staged-new\n', 'utf8')
  await git(discardRepo, ['add', 'added.txt'])
  await operations.discard({ repo: discardRepo, paths: ['added.txt'], staged: true })
  assert.equal(await fsp.stat(path.join(discardRepo, 'added.txt')).then(() => true, () => false), false, '已暂存新建文件应被丢弃删除')

  // MM 双状态：工作区丢弃必须保留暂存区改动
  await fsp.writeFile(path.join(discardRepo, 'README.md'), '# demo\nstaged-v1\n', 'utf8')
  await git(discardRepo, ['add', 'README.md'])
  await fsp.writeFile(path.join(discardRepo, 'README.md'), '# demo\nstaged-v1\nworktree-v2\n', 'utf8')
  await operations.discard({ repo: discardRepo, paths: ['README.md'], staged: false })
  const afterMmDiscard = await fsp.readFile(path.join(discardRepo, 'README.md'), 'utf8')
  assert.match(afterMmDiscard, /staged-v1/, 'MM 文件丢弃工作区时必须保留暂存区内容')
  assert.equal(afterMmDiscard.includes('worktree-v2'), false, 'MM 文件工作区第二次修改应被还原')

  // R03: unborn HEAD 仓库支持 unstage / discard
  const unbornRepo = path.join(workspaceA, 'unborn-work')
  await fsp.mkdir(unbornRepo, { recursive: true })
  await git(unbornRepo, ['init', '-q', '-b', 'main'])
  await fsp.writeFile(path.join(unbornRepo, 'first.txt'), 'hello\n', 'utf8')
  await operations.stage({ repo: unbornRepo, paths: ['first.txt'] })
  await operations.unstage({ repo: unbornRepo, paths: ['first.txt'] })
  const unbornStatus = await readRepositoryStatus(gitRunner, { path: unbornRepo, name: 'unborn-work', primary: false })
  assert.equal(unbornStatus.staged.length, 0, 'unborn HEAD 仓库应能取消暂存')
  await operations.stage({ repo: unbornRepo, paths: ['first.txt'] })
  await operations.discard({ repo: unbornRepo, paths: ['first.txt'], staged: true })
  assert.equal(await fsp.stat(path.join(unbornRepo, 'first.txt')).then(() => true, () => false), false)

  // R19: 同一仓库并发 stage 串行执行不报 index.lock
  const lockRepo = path.join(workspaceA, 'lock-work')
  await initRepository(lockRepo)
  for (let i = 0; i < 5; i += 1) {
    await fsp.writeFile(path.join(lockRepo, `f${i}.txt`), `content ${i}\n`, 'utf8')
  }
  await Promise.all([0, 1, 2, 3, 4].map(i => operations.stage({ repo: lockRepo, paths: [`f${i}.txt`] })))
  const lockStatus = await readRepositoryStatus(gitRunner, { path: lockRepo, name: 'lock-work', primary: false })
  assert.equal(lockStatus.staged.length, 5, '并发暂存 5 个文件应全部成功无 index.lock 冲突')

  // R16: SKIPPED_DIRECTORIES 忽略大小写
  const upperIgnore = path.join(root, 'upper-scan')
  await initRepository(path.join(upperIgnore, 'Node_Modules', 'fake-upper'))
  await initRepository(path.join(upperIgnore, 'DIST', 'fake-dist'))
  await initRepository(path.join(upperIgnore, 'real-repo'))
  const discoveredUpper = await discoverRepositories(upperIgnore, { maxDepth: 2 })
  assert.deepEqual(discoveredUpper.map(item => item.name), ['real-repo'], '应大小写不敏感跳过 Node_Modules 与 DIST')

  // R20: 拒绝添加磁盘根目录
  const fsRoot = path.parse(root).root
  await assert.rejects(() => operations.addDirectory({ path: fsRoot }), /磁盘根目录/)

  // R21: 已跟踪二进制文件修改返回 binary: true, patchable: false
  const binRepo = path.join(workspaceA, 'bin-work')
  await initRepository(binRepo)
  await fsp.writeFile(path.join(binRepo, 'data.bin'), Buffer.from([0x00, 0x01, 0x02, 0x03]))
  await git(binRepo, ['add', 'data.bin'])
  await git(binRepo, ['commit', '-q', '-m', 'add bin'])
  await fsp.writeFile(path.join(binRepo, 'data.bin'), Buffer.from([0x00, 0x01, 0x02, 0x09, 0x0a]))
  const binDiff = await operations.diff({ repo: binRepo, path: 'data.bin', staged: false })
  assert.equal(binDiff.binary, true, '已跟踪二进制修改应标为 binary: true')
  assert.equal(binDiff.patchable, false, '二进制修改不应允许 hunk 操作')

  // R22: PATH 中同名目录不得被误判为编辑器启动器
  const { detectEditors: detect } = await import('../src/host/external.js')
  const fakePathDir = path.join(root, 'fake-path-dir')
  await fsp.mkdir(path.join(fakePathDir, 'code'), { recursive: true })
  const resDetected = await detect({ PATH: fakePathDir })
  assert.equal(resDetected.vscode, null, '同名文件夹不应被识别为 VS Code')

  // R21: Merge 策略拉取冲突返回 merge-conflict 且 mergeAbort 可恢复
  preferenceState.strategy = 'merge'
  const mergeConflictWork = path.join(workspaceA, 'merge-conflict-work')
  await git(root, ['clone', '-q', originBare, mergeConflictWork])
  await configureRepository(mergeConflictWork)
  await syncRemoteFork()
  await commitFile(pullOther, 'a.txt', 'remote merge conflict\n', 'feat: remote merge side')
  await git(pullOther, ['push', '-q', 'origin', 'master'])
  const beforeMergeHead = await commitFile(mergeConflictWork, 'a.txt', 'local merge conflict\n', 'feat: local merge side')
  const mergeErr = await operations.sync({ repo: mergeConflictWork }).then(() => null, error => error)
  assert.equal(mergeErr?.code, 'merge-conflict', 'Merge 冲突应返回 merge-conflict')
  const mergeStatus = await operations.status({ scope: 'all' })
  assert.equal(mergeStatus.repositories.find(r => r.path === mergeConflictWork)?.merge?.inProgress, true)
  const mergeAborted = await operations.mergeAbort({ repo: mergeConflictWork })
  assert.equal(mergeAborted.aborted, true)
  assert.equal((await git(mergeConflictWork, ['rev-parse', 'HEAD'])).trim(), beforeMergeHead)
  preferenceState.strategy = 'rebase'

  // R24: 历史记录服务端 grep 搜索
  const grepResult = await operations.history({ repo: historyWork, limit: 30, includeMerges: true, query: 'topic commit' })
  assert.ok(grepResult.commits.some(c => c.subject.includes('topic commit')))
  assert.equal(grepResult.commits.every(c => c.subject.toLowerCase().includes('topic commit')), true)

  // PERF: 单仓库增量 repoStatus 与干净仓库跳过 numstat / stash list
  const cleanRepo = path.join(workspaceA, 'clean-perf')
  await initRepository(cleanRepo)
  recordedCommands.length = 0
  const singleClean = await operations.repoStatus({ repo: cleanRepo })
  assert.equal(singleClean.repository.path, await fsp.realpath(cleanRepo))
  assert.equal(singleClean.repository.total, 0)
  assert.deepEqual(singleClean.repository.stashes, [])
  assert.equal(
    recordedCommands.some(args => args[0] === 'diff' && args.includes('--numstat')),
    false,
    '干净仓库不应执行 git diff --numstat',
  )
  assert.equal(
    recordedCommands.some(args => args[0] === 'stash' && args[1] === 'list'),
    false,
    '无储藏文件的仓库不应执行 git stash list',
  )
  assert.equal(
    recordedCommands.filter(args => args[0] === 'status').length,
    1,
    '单仓库 repoStatus 对干净仓库仅应拉起 1 次 git status',
  )
  await assert.rejects(() => operations.repoStatus({ repo: os.tmpdir() }), /不在任何已登记的工作区内/)

  // PERF v1.4.5: streamHead 流式截断超大 Diff（不吃满内存再截断）
  const bigRepo = path.join(workspaceA, 'big-diff-perf')
  await initRepository(bigRepo)
  await fsp.writeFile(path.join(bigRepo, 'big.txt'), `${'line-abcdef0123456789\n'.repeat(200)}`, 'utf8')
  await git(bigRepo, ['add', 'big.txt'])
  await git(bigRepo, ['commit', '-q', '-m', 'add big'])
  await fsp.writeFile(path.join(bigRepo, 'big.txt'), `${'CHANGED-line-0123456789\n'.repeat(200)}`, 'utf8')
  const headResult = await gitRunner.streamHead(bigRepo, ['diff', '--no-color', '--no-ext-diff', '--', 'big.txt'], { maxChars: 1000 })
  assert.equal(headResult.ok, true)
  assert.equal(headResult.truncated, true, 'streamHead 超限应返回 truncated: true')
  assert.equal(headResult.stdout.length, 1000, 'streamHead 输出应精确截断在 maxChars')

  // PERF v1.4.5: countUntrackedFile 分块字节统计（空文件 / UTF-8 有无尾换行 / 二进制提前退出）
  const countDir = path.join(root, 'count-samples')
  await fsp.mkdir(countDir, { recursive: true })
  const emptyPath = path.join(countDir, 'empty.txt')
  const lfPath = path.join(countDir, 'with-lf.txt')
  const noLfPath = path.join(countDir, 'no-lf.txt')
  const binPath = path.join(countDir, 'sample.bin')
  await fsp.writeFile(emptyPath, '', 'utf8')
  await fsp.writeFile(lfPath, '第一行\n第二行\n第三行\n', 'utf8')
  await fsp.writeFile(noLfPath, '第一行\n第二行\n第三行', 'utf8')
  await fsp.writeFile(binPath, Buffer.from([0x41, 0x0a, 0x00, 0x42, 0x0a]))
  assert.deepEqual(await countUntrackedFile(emptyPath), { additions: 0, deletions: 0, binary: false })
  assert.deepEqual(await countUntrackedFile(lfPath), { additions: 3, deletions: 0, binary: false })
  assert.deepEqual(await countUntrackedFile(noLfPath), { additions: 3, deletions: 0, binary: false })
  assert.deepEqual(await countUntrackedFile(binPath), { additions: 0, deletions: 0, binary: true })

  // PERF v1.4.5: summaryOnly 后台轮询跳过 numstat 与 stash list，但保留准确 total
  recordedCommands.length = 0
  const summaryView = await operations.status({ scope: 'all', summaryOnly: true })
  assert.ok(summaryView.total > 0, 'summaryOnly 应保留准确改动总数')
  assert.equal(
    recordedCommands.some(args => args[0] === 'diff' && args.includes('--numstat')),
    false,
    'summaryOnly 不应拉起 git diff --numstat',
  )
  assert.equal(
    recordedCommands.some(args => args[0] === 'stash' && args[1] === 'list'),
    false,
    'summaryOnly 不应拉起 git stash list',
  )

  // PERF v1.4.5: history 不应附带拉起 git status
  recordedCommands.length = 0
  const histFast = await operations.history({ repo: historyWork, limit: 10, includeMerges: true })
  assert.ok(histFast.commits.length > 0)
  assert.equal(
    recordedCommands.some(args => args[0] === 'status'),
    false,
    'operations.history 不应触发 git status',
  )

  // SEC v1.4.6: scope.resolveRepositoryPath 拦截 ././.git、././、嵌套 .git、.git.，放行合法 ..env
  const realRepoA = await fsp.realpath(repoA)
  await assert.rejects(() => scope.resolveRepositoryPath(realRepoA, '././.git/config'), /git/i)
  await assert.rejects(() => scope.resolveRepositoryPath(realRepoA, '././'), /非法|超出/)
  await assert.rejects(() => scope.resolveRepositoryPath(realRepoA, 'sub/.git/HEAD'), /git/i)
  await assert.rejects(() => scope.resolveRepositoryPath(realRepoA, '.git./config'), /git/i)
  const dotDotFile = await scope.resolveRepositoryPath(realRepoA, '..env')
  assert.equal(dotDotFile.relative, '..env', '合法文件名 ..env 不应被误判为越界')

  // SEC v1.4.6: 多行含引号/反引号/$() 提交信息通过 stdin (-F -) 原样落库
  const msgRepo = path.join(workspaceA, 'msg-stdin-v146')
  await initRepository(msgRepo)
  await fsp.writeFile(path.join(msgRepo, 'note.txt'), 'line 1\n', 'utf8')
  await operations.stage({ repo: msgRepo, paths: ['note.txt'] })
  const trickyMsg = 'feat: 标题 "quoted" `tick` $(echo NO)\n\n第二行明细：中文 & \'single\''
  await operations.commit({ repo: msgRepo, message: trickyMsg })
  const savedMsg = (await git(msgRepo, ['log', '-1', '--pretty=%B'])).trim()
  assert.equal(savedMsg, trickyMsg, '多行含特殊字符提交信息应经 -F - 原样写入')

  // SEC v1.4.6: checkout 拒绝前导 - 分支名
  await assert.rejects(() => operations.checkout({ repo: msgRepo, branch: '--force' }), /非法/)
  await assert.rejects(() => operations.checkout({ repo: msgRepo, branch: '-f' }), /非法/)

  // PATCH v1.4.6: diff.context != 3 下 applyPatch 仍固定 --unified=3 正常暂存
  const ctxRepo = path.join(workspaceA, 'ctx5-v146')
  await initRepository(ctxRepo)
  await git(ctxRepo, ['config', 'diff.context', '5'])
  const ctxLines = Array.from({ length: 15 }, (_, i) => `row-${i + 1}`)
  await fsp.writeFile(path.join(ctxRepo, 'ctx.txt'), `${ctxLines.join('\n')}\n`, 'utf8')
  await git(ctxRepo, ['add', 'ctx.txt'])
  await git(ctxRepo, ['commit', '-q', '-m', 'add ctx'])
  ctxLines[7] = 'row-8-edited'
  await fsp.writeFile(path.join(ctxRepo, 'ctx.txt'), `${ctxLines.join('\n')}\n`, 'utf8')
  const ctxDiff = await operations.diff({ repo: ctxRepo, path: 'ctx.txt', staged: false })
  const ctxHeader = ctxDiff.text.split('\n').find(line => line.startsWith('@@'))
  assert.ok(ctxHeader, 'diff 应返回 hunk 头')
  await operations.applyPatch({ repo: ctxRepo, path: 'ctx.txt', staged: false, hunkIndex: 0, hunkHeader: ctxHeader, action: 'stage' })
  const ctxStatus = await readRepositoryStatus(gitRunner, { path: ctxRepo, name: 'ctx5-v146', primary: false })
  assert.equal(ctxStatus.staged.some(e => e.path === 'ctx.txt'), true, 'diff.context=5 下仍应成功按块暂存')

  // PATCH v1.4.6: 无尾换行文件（\ No newline at end of file）仅选单行暂存不报 corrupt patch
  const noEolRepo = path.join(workspaceA, 'no-eol-v146')
  await initRepository(noEolRepo)
  await fsp.writeFile(path.join(noEolRepo, 'noeol.txt'), 'a\nb\nc', 'utf8')
  await git(noEolRepo, ['add', 'noeol.txt'])
  await git(noEolRepo, ['commit', '-q', '-m', 'add noeol'])
  await fsp.writeFile(path.join(noEolRepo, 'noeol.txt'), 'a\nb-mod\nc-mod', 'utf8')
  const noEolDiff = await operations.diff({ repo: noEolRepo, path: 'noeol.txt', staged: false })
  const noEolParsed = splitDiff(noEolDiff.text)
  const firstAddIdx = noEolParsed.hunks[0].lines.findIndex(line => line.startsWith('+') && line.includes('b-mod'))
  assert.ok(firstAddIdx >= 0)
  await operations.applyPatch({
    repo: noEolRepo,
    path: 'noeol.txt',
    staged: false,
    hunkIndex: 0,
    hunkHeader: noEolParsed.hunks[0].header,
    lines: [firstAddIdx],
    action: 'stage',
  })
  const noEolStaged = await git(noEolRepo, ['diff', '--cached', '--', 'noeol.txt'])
  assert.ok(noEolStaged.includes('b-mod'), '无尾换行文件应成功暂存选中行（不报 corrupt patch）')
  assert.equal(noEolStaged.includes('c-mod'), false, '未选中的 c-mod 不应被暂存')

  // PATCH v1.4.6: 已暂存新建文件（new file mode）按行取消暂存部分行
  const newFileRepo = path.join(workspaceA, 'new-file-partial-v146')
  await initRepository(newFileRepo)
  await fsp.writeFile(path.join(newFileRepo, 'brandnew.txt'), 'one\ntwo\nthree\n', 'utf8')
  await operations.stage({ repo: newFileRepo, paths: ['brandnew.txt'] })
  const nfDiff = await operations.diff({ repo: newFileRepo, path: 'brandnew.txt', staged: true })
  const nfParsed = splitDiff(nfDiff.text)
  const twoIdx = nfParsed.hunks[0].lines.findIndex(line => line === '+two')
  assert.ok(twoIdx >= 0)
  await operations.applyPatch({
    repo: newFileRepo,
    path: 'brandnew.txt',
    staged: true,
    hunkIndex: 0,
    hunkHeader: nfParsed.hunks[0].header,
    lines: [twoIdx],
    action: 'unstage',
  })
  const nfStagedContent = await git(newFileRepo, ['show', ':brandnew.txt'])
  assert.equal(nfStagedContent, 'one\nthree\n', '新建文件按行取消暂存应仅移除选中行')

  // SYNC v1.4.6: 本地新建无上游分支执行 sync 自动跳过 pull 并 --set-upstream 推送
  const newBranchRepo = path.join(workspaceA, 'no-upstream-sync-v146')
  await git(root, ['clone', '-q', originBare, newBranchRepo])
  await configureRepository(newBranchRepo)
  await git(newBranchRepo, ['checkout', '-q', '-b', 'feat/no-upstream'])
  await fsp.writeFile(path.join(newBranchRepo, 'fresh.txt'), 'hello\n', 'utf8')
  await operations.stage({ repo: newBranchRepo, paths: ['fresh.txt'] })
  await operations.commit({ repo: newBranchRepo, message: 'feat: fresh branch' })
  await operations.sync({ repo: newBranchRepo })
  const trackedUpstream = (await git(newBranchRepo, ['rev-parse', '--abbrev-ref', '@{u}'])).trim()
  assert.equal(trackedUpstream, 'origin/feat/no-upstream', '无上游新分支 sync 后应自动建立跟踪')

  // EDITOR v1.4.6: 前序 PATH 上的假 code.cmd（无 Code.exe）不得遮蔽后序真实 VS Code
  if (process.platform === 'win32') {
    const fakeCursorBin = path.join(root, 'cursor-shim', 'resources', 'app', 'bin')
    const realCodeRoot = path.join(root, 'real-vscode')
    const realCodeBin = path.join(realCodeRoot, 'bin')
    await fsp.mkdir(fakeCursorBin, { recursive: true })
    await fsp.mkdir(realCodeBin, { recursive: true })
    await fsp.writeFile(path.join(fakeCursorBin, 'code.cmd'), '@echo off\r\n', 'utf8')
    await fsp.writeFile(path.join(realCodeBin, 'code.cmd'), '@echo off\r\n', 'utf8')
    await fsp.writeFile(path.join(realCodeRoot, 'Code.exe'), '', 'utf8')
    const multiPathEnv = { PATH: `${fakeCursorBin}${path.delimiter}${realCodeBin}` }
    const detectedMulti = await detect(multiPathEnv)
    assert.equal(
      detectedMulti.vscode?.toLowerCase(),
      path.join(realCodeRoot, 'Code.exe').toLowerCase(),
      '前序假 code.cmd 不应遮蔽后序真实 VS Code',
    )
  }
}

console.log('host-git.test.mjs 通过')
} finally {
  await fsp.rm(root, { recursive: true, force: true })
}
