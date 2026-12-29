/**
 * 插件自己的偏好（持久化在 profile 的 plugin-data 目录）。
 *
 * 目前只有拉取策略：`rebase`（默认，线性历史）或 `merge`（保留合并提交）。
 */

import fs from 'node:fs/promises'
import path from 'node:path'

import { pluginDataPath } from './directories.js'

/** 支持的拉取策略。 */
const PULL_STRATEGIES = ['rebase', 'merge']
/** 支持的外部编辑器偏好（`vscode` 为规范值，历史值 `code` 自动迁移）。 */
export const EDITOR_PREFERENCES = ['auto', 'cursor', 'vscode', 'system']

/** 持久化结构版本。 */
const STORE_VERSION = 1

/**
 * 归一化一个策略值。
 * @param {unknown} value 原始值。
 * @param {'rebase' | 'merge'} fallback 回退策略。
 * @returns {'rebase' | 'merge'} 合法策略。
 */
function normalizeStrategy(value, fallback = 'rebase') {
  return value === 'merge' ? 'merge' : (value === 'rebase' ? 'rebase' : fallback)
}

/**
 * 创建偏好存储。
 * @param {{ pullStrategy?: 'rebase' | 'merge' }} config 插件配置。
 * @returns {object} 偏好存储。
 */
export function createPreferences(config = {}) {
  const fallback = normalizeStrategy(config.pullStrategy, 'rebase')
  let state = null
  let loading = null

  /** @returns {string} 文件路径。 */
  function storePath() {
    return pluginDataPath('settings.json')
  }

  /** 读取文件内容。 */
  async function load() {
    if (state !== null) return state
    if (loading !== null) {
      await loading
      return state ?? { pullStrategy: fallback }
    }
    loading = (async () => {
      try {
        const text = await fs.readFile(storePath(), 'utf8')
        const parsed = JSON.parse(text)
        state = parsed?.version === STORE_VERSION
          ? { pullStrategy: normalizeStrategy(parsed.pullStrategy, fallback), editor: normalizeEditor(parsed.editor) }
          : { pullStrategy: fallback, editor: 'auto' }
      } catch {
        state = { pullStrategy: fallback, editor: 'auto' }
      } finally {
        loading = null
      }
    })()
    await loading
    return state ?? { pullStrategy: fallback, editor: 'auto' }
  }

  /**
   * 当前拉取策略。
   * @returns {Promise<'rebase' | 'merge'>} 策略。
   */
  async function getPullStrategy() {
    const current = await load()
    return normalizeStrategy(current.pullStrategy, fallback)
  }

  /**
   * 保存拉取策略。
   * @param {unknown} value 策略值。
   * @returns {Promise<'rebase' | 'merge'>} 保存后的策略。
   */
  async function setPullStrategy(value) {
    if (!PULL_STRATEGIES.includes(/** @type {string} */ (value))) {
      throw new Error(`不支持的拉取策略：${String(value)}`)
    }
    await load()
    state = { ...state, pullStrategy: /** @type {'rebase' | 'merge'} */ (value) }
    await save()
    return state.pullStrategy
  }

  /**
   * 当前外部编辑器偏好。
   * @returns {Promise<'auto' | 'cursor' | 'vscode' | 'system'>} 偏好。
   */
  async function getEditor() {
    const current = await load()
    return normalizeEditor(current.editor)
  }

  /**
   * 保存外部编辑器偏好。
   * @param {unknown} value 偏好值。
   * @returns {Promise<'auto' | 'cursor' | 'vscode' | 'system'>} 保存后的偏好。
   */
  async function setEditor(value) {
    const normalized = normalizeEditor(value)
    if (normalized === 'auto' && value !== 'auto') {
      throw new Error(`不支持的编辑器偏好：${String(value)}`)
    }
    await load()
    state = { ...state, editor: normalized }
    await save()
    return state.editor
  }

  /** 把当前状态写回磁盘。 */
  async function save() {
    try {
      const file = storePath()
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, JSON.stringify({ version: STORE_VERSION, pullStrategy: state.pullStrategy, editor: state.editor }, null, 2), 'utf8')
    } catch {
      // 写入失败时本次运行仍按新策略执行。
    }
  }

  return { getPullStrategy, setPullStrategy, getEditor, setEditor, storePath }
}

/**
 * 归一化编辑器偏好。
 * @param {unknown} value 原始值。
 * @returns {'auto' | 'cursor' | 'vscode' | 'system'} 合法偏好。
 */
function normalizeEditor(value) {
  if (value === 'code') return 'vscode'
  return EDITOR_PREFERENCES.includes(/** @type {string} */ (value)) ? /** @type {'auto' | 'cursor' | 'vscode' | 'system'} */ (value) : 'auto'
}
