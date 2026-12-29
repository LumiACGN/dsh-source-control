/**
 * 小型并发限流器。
 *
 * 同时管理十几个仓库时，逐个 `git status` + `git stash list` 会一次性拉起大量
 * 子进程；在 Windows 上容易造成卡顿。这里把并发上限固定住，结果顺序与输入一致。
 */

/**
 * 按上限并发执行。
 * @template T, R
 * @param {readonly T[]} items 输入项。
 * @param {number} limit 最大并发数（至少 1）。
 * @param {(item: T, index: number) => Promise<R>} worker 处理函数。
 * @returns {Promise<R[]>} 与输入同序的结果。
 */
export async function mapLimit(items, limit, worker) {
  const size = Math.max(1, Math.floor(limit))
  const results = new Array(items.length)
  let cursor = 0

  /**
   * 取下一个任务并处理，直到没有剩余。
   * @returns {Promise<void>} 完成。
   */
  async function drain() {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  }

  const runners = []
  for (let index = 0; index < Math.min(size, items.length); index += 1) runners.push(drain())
  await Promise.all(runners)
  return results
}
