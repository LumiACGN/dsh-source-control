/**
 * dsh-source-control 的宿主端出口。
 *
 * 实际的插件实现在 `src/host/`：`plugin.js` 负责注册路由，其余模块分别负责
 * git 执行、路径校验、仓库扫描与状态解析、diff 生成、模型调用。
 */

export { apply, inject } from './src/host/plugin.js'
