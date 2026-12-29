/**
 * 并发限流测试：同时执行的子任务不超过上限，结果顺序与输入一致。
 *
 * 运行：node test/concurrency.test.mjs
 */

import assert from 'node:assert/strict'

import { mapLimit } from '../src/host/concurrency.js'

// 1. 峰值并发不超过上限，结果顺序保持
{
  let active = 0
  let peak = 0
  const items = Array.from({ length: 12 }, (_, index) => index)
  const results = await mapLimit(items, 4, async (item) => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 5 + (item % 3)))
    active -= 1
    return item * 2
  })
  assert.deepEqual(results, items.map(item => item * 2))
  assert.ok(peak <= 4, `并发峰值应 <= 4，实际 ${peak}`)
  assert.ok(peak >= 2, `应该真的并发起来，实际峰值 ${peak}`)
}

// 2. 上限大于任务数 / 等于 1 都正常
{
  const one = await mapLimit([1, 2, 3], 1, async item => item + 1)
  assert.deepEqual(one, [2, 3, 4])
  const many = await mapLimit([1, 2], 99, async item => item + 1)
  assert.deepEqual(many, [2, 3])
  const empty = await mapLimit([], 4, async () => 0)
  assert.deepEqual(empty, [])
}

// 3. 非法上限按 1 处理
{
  let active = 0
  let peak = 0
  await mapLimit([1, 2, 3], 0, async () => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 2))
    active -= 1
  })
  assert.equal(peak, 1, '上限为 0 时串行执行')
}

console.log('concurrency.test.mjs 通过')
