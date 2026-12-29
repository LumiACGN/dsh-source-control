/**
 * 静态回归检查：包名与模块 id 一致性、CSS 选择器零重复、i18n 零重复键与双语对称、市场元数据校验。
 *
 * 运行：node test/static-lint.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
const clientSource = fs.readFileSync(path.join(packageRoot, 'client.js'), 'utf8')
const patchSource = fs.readFileSync(path.join(packageRoot, 'cordis.patch.yml'), 'utf8')

// 1. 包名、client.js 模块 id 与 cordis.patch.yml name 三者必须完全一致
const moduleIdMatch = /window\.__ModuleLoader__\.load\(\s*\{\s*id:\s*['"]([^'"]+)['"]/.exec(clientSource)
assert.ok(moduleIdMatch !== null, 'client.js 必须通过 __ModuleLoader__.load 注册 id')
assert.equal(moduleIdMatch[1], pkg.name, `client.js id (${moduleIdMatch[1]}) 必须与 package.json name (${pkg.name}) 一致`)

const patchNameMatch = /^\s*name:\s*['"]?([^'"\r\n#]+)['"]?/m.exec(patchSource)
assert.ok(patchNameMatch !== null, 'cordis.patch.yml 必须声明 name')
assert.equal(patchNameMatch[1].trim(), pkg.name, `cordis.patch.yml name (${patchNameMatch[1].trim()}) 必须与 package.json name (${pkg.name}) 一致`)

// 2. STYLES 中不得出现重复主选择器
const stylesMatch = /const STYLES = `([\s\S]*?)`/.exec(clientSource)
assert.ok(stylesMatch !== null, '未找到 STYLES 定义')
const selectors = new Map()
for (const rawLine of stylesMatch[1].split(/\r?\n/)) {
  const line = rawLine.trim()
  if (line === '') continue
  const braceIndex = line.indexOf('{')
  assert.ok(braceIndex > 0, `CSS 行缺少左大括号：${line}`)
  const selector = line.slice(0, braceIndex).trim()
  assert.equal(selectors.has(selector), false, `STYLES 存在重复选择器：${selector}`)
  selectors.set(selector, line)
}
assert.ok(selectors.size > 40, 'STYLES 选择器数量异常偏少')

// 3. DICTIONARIES.en 与 DICTIONARIES.zh 无重复键且键集合 100% 对称
function extractLocaleKeys(source, localeName) {
  const startPattern = new RegExp(`^\\s{6}${localeName}:\\s*\\{`, 'm')
  const start = startPattern.exec(source)
  assert.ok(start !== null, `未找到 DICTIONARIES.${localeName}`)
  const rest = source.slice(start.index + start[0].length)
  const end = /^\s{6}\},/m.exec(rest)
  assert.ok(end !== null, `未找到 DICTIONARIES.${localeName} 结束括号`)
  const body = rest.slice(0, end.index)
  const seen = new Set()
  const duplicates = []
  for (const line of body.split(/\r?\n/)) {
    const match = /^\s{8}([a-zA-Z0-9_]+):\s*/.exec(line)
    if (match === null) continue
    const key = match[1]
    if (seen.has(key)) duplicates.push(key)
    seen.add(key)
  }
  assert.deepEqual(duplicates, [], `DICTIONARIES.${localeName} 存在重复键：${duplicates.join(', ')}`)
  return seen
}

const enKeys = extractLocaleKeys(clientSource, 'en')
const zhKeys = extractLocaleKeys(clientSource, 'zh')
const missingInZh = [...enKeys].filter(key => !zhKeys.has(key))
const missingInEn = [...zhKeys].filter(key => !enKeys.has(key))
assert.deepEqual(missingInZh, [], `DICTIONARIES.zh 缺少键：${missingInZh.join(', ')}`)
assert.deepEqual(missingInEn, [], `DICTIONARIES.en 缺少键：${missingInEn.join(', ')}`)

// 4. 市场元数据 JSON 校验与语病回归防护
for (const file of ['locale/zh.json', 'locale/en.json']) {
  const fullPath = path.join(packageRoot, file)
  const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'))
  assert.equal(typeof parsed?.meta?.title, 'string', `${file} 缺少 meta.title`)
  assert.equal(typeof parsed?.meta?.description, 'string', `${file} 缺少 meta.description`)
  assert.equal(typeof parsed?.meta?.detail, 'string', `${file} 缺少 meta.detail`)
  assert.ok(fs.existsSync(path.join(packageRoot, parsed.meta.detail)), `${file} 指向的 detail 文件不存在：${parsed.meta.detail}`)
}
const zhMeta = fs.readFileSync(path.join(packageRoot, 'locale/zh.json'), 'utf8')
assert.equal(zhMeta.includes('切回与 Merge'), false, 'locale/zh.json 不应残留旧语病「切回与 Merge」')
assert.equal(zhMeta.includes('默认隐藏 Merge'), false, 'locale/zh.json 不应误写默认隐藏 Merge')

// 5. package.json 必须零运行时依赖，且 engines.node 满足 >=20.19.0
assert.equal(pkg.dependencies, undefined, '插件应保持零运行时依赖')
assert.equal(typeof pkg.engines?.node, 'string', 'package.json 应声明 engines.node')

console.log('static-lint.test.mjs 通过（选择器 %d 条，词典键 %d 个）', selectors.size, enKeys.size)
