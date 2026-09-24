# B3 实施与验收报告

验收日期：2026-09-24。本地 Windows / Node 24.19.0。B3 未提交、未推送、未部署；停止等待审查。

## 结论

持久 Manual Override 已实现，作用对象是 `(cycle, route_id, batch_key)` 逻辑批次进度视图。无固定有效期；已核实差异被保存为基线；实质证据冲突进入 needs_review。创建、复核、替代、撤销保留真实管理员及历史。

纯 Override 不写物流 JSON、不推进物流 sequence、不使无关学校物流预览失效。普通物流仍执行 B2 严格全局校验。所有提交共用 Coordinator 和单写者保障；物流 JSON 与展示复核结果配对发布。

## 测试与构建

| 组别 | 结果 |
|---|---:|
| 原业务测试 | 71/71 |
| 认证测试 | 23/23 |
| B1 回归 | 13/13 |
| B2 测试 | 39/39 |
| B3 模型、版本、历史、幂等 | 14/14 |
| B3 HTTP 权限、脱敏、故障降级 | 4/4 |
| B3 迁移中断、保留旧审计、旧程序拒写 | 1/1 |
| B3 真实进程中断、恢复、配对备份 | 8/8 |
| 总计 | **173/173** |

`node --test tests/*.test.mjs`：0 失败、0 跳过，最终一轮约 28.4 秒。原有测试文件和预期均未修改。

`pnpm build`：通过，87 modules。受限执行环境下 esbuild 读取父目录被拒，获准本机构建后通过。pnpm 仍报告既有 node_modules/lockfile 同步警告；本轮没有更换依赖或重写 lockfile。

`node scripts/smoke-b2-isolated.mjs`：通过。`node scripts/smoke-b3-isolated.mjs`：通过，真实服务入口验证创建、冲突复核、继续确认、替代、撤销、幂等、管理员补录、审计、第二实例拒绝、公开白名单和认证后的离线恢复。均为独立临时库与合成物流文件；自动 smoke 临时目录已清理。

浏览器已验证合成管理员登录、读取 R1 逻辑批次、预览与二次确认、持久记录及公众分层展示；普通学校概览保持原待办分类，普通学校操作范围不含分拣选项。分拣角色与其交接能力由原有业务及权限回归覆盖。本报告不将这些本地检查等同于 B4 真实 HTTPS 或移动设备验收。

## 迁移与故障恢复

operation migration 1 保留并新增 2，认证 migration 不变。新增五张表：override_records、override_current、override_history、display_control、operation_display_changes。完整结构和协议见 auth-phase-b3.md。

- 实际进程在迁移提交前退出，全部 DDL 回滚；版本仍为 1，旧账号和审计保留。再次迁移及重复启动通过。
- 使用 B2 commit `03ac1e713c53d432aa8073f18623b0b7a82c0816` 原存储实现的测试副本验证升级后拒写，不只是验证 B3 能启动。
- 物流 after_prepare / after_rename / before_finalize / after_finalize 四处真实退出，分别验证取消或完成既有计划；不重放或覆盖 JSON。
- 展示事务 prepare 后、commit 前、commit 后三处真实退出：只出现整事务回滚或完整提交；物流 sequence 不变。
- 未决或读失败不继续发布旧人工结论为已核实；SQLite 读失败返回 503。GET 不补写审计。
- SQLite backup 包含声明、目标、历史、幂等及展示水位；与 JSON head 配对验证通过。

升级后的库不可仅换回 B2 程序继续运行。生产升级/配对回退尚未演练，不授权覆盖任何现有 state.json。

## 权限、泄露及冻结文件

学校/匿名不能读取管理员 Override 历史或提交调整；确认时重新检查 Session。客户端伪造账号字段被拒绝。公开及学校响应仅含安全展示字段，不含管理员账号、内部依据、原因、基线或版本摘要。历史与恢复材料不提供静态下载。

以下文件相对 B2 **未修改**：

- lib/engine.mjs
- lib/logistics.mjs
- lib/reference-data.mjs
- lib/route-maintenance.mjs
- src/derive-school-dashboard.mjs
- server.mjs
- 所有原业务、认证、B1、B2 测试

没有新增 Route 事实状态字段；没有改变 Fact、Projection、folding、batch 或 prerequisite 算法；没有读取或改写生产物流及认证数据。新增持久内容只在独立认证/审计 SQLite 分层。演示 manifest、数据库、WAL/SHM、构建产物和运行数据不进入 Git 变更清单。

## 文件变更范围（26 个）

修改 9 个：

- .gitignore
- lib/auth/operation-storage.mjs
- lib/operations/coordinator.mjs
- lib/operations/recovery.mjs
- lib/web/application.mjs
- src/AdminWorkspace.jsx
- src/SchoolWorkspace.jsx
- src/auth/main.jsx
- src/main.jsx

新增 17 个：

- lib/auth/override-storage.mjs
- lib/overrides/model.mjs
- src/AdminOverrides.jsx
- src/EffectiveDisplay.jsx
- scripts/demo-b3.mjs
- scripts/start-demo-b3.ps1
- scripts/stop-demo-b3.ps1
- scripts/smoke-b3-isolated.mjs
- tests/b3-overrides.test.mjs
- tests/b3-http.test.mjs
- tests/b3-migration.test.mjs
- tests/b3-recovery.test.mjs
- tests/helpers/b3-crash-worker.mjs
- tests/helpers/legacy-b2-storage.mjs
- docs/auth-phase-b3.md
- docs/demo-b3.md
- docs/b3-validation-report.md

`git diff --check` 通过，仅存在仓库既有 Windows CRLF 提示。没有暂存或创建 B3 commit。

## 并发体验仍未达生产门槛

2026-09-24 独立重跑六类测试：

| 场景 | 成功 | 预览 | 旧版本拒绝 | 复查后业务拒绝 | 实际耗时 ms |
|---|---:|---:|---:|---:|---:|
| 四校无关申报量修改 | 4 | 10 | 6 | 0 | 81 |
| 多校登记 Route | 4 | 10 | 6 | 0 | 67 |
| 同分拣节点批量 | 2 | 3 | 1 | 0 | 27 |
| 同 Route 冲突 | 1 | 3 | 1 | 1 | 16 |
| 不同管理员纠错同 Fact | 1 | 3 | 1 | 1 | 18 |
| 预览后等待 3 秒 | 2 | 3 | 1 | 0 | 3041 |

以上 TTL 过期均为 0。四校无关操作首轮 3/4 失效，属于不必要的全局版本失效。多校登记仍有 Route 编号联合依赖；同节点批量第二次成功是复查后的 no-op，不是重复 Fact。同 Route / 同 Fact 是真实冲突。等待场景仍被无关提交使旧预览失效。

这是突发合成压力场景，不是生产失败率预测。没有删除全局比较、替换旧 revision 或静默重提。安全的细粒度物流依赖方案须另行设计和审批。

## 演示及待办验收

本地独立演示启动/正常停止已验证。仅使用合成账号与新临时库，演示已停止；停止脚本只删除本项目的临时指针，合成数据/日志保留在本次专属临时目录，可恢复查看。启动及操作说明见 demo-b3.md。

仍留 B4：Node 22 / Ubuntu 全量运行、真实 HTTPS/Origin/Secure Cookie/Nginx 代理链、PM2 与 Linux 跨进程锁、fsync/rename/WAL 故障、实际规模容量及敏感证据保护、生产配对备份/恢复/回滚。当前每次准备载荷保存目标集合，数据库增长需真实规模测量；没有自动清理未决证据或历史。

**B3 本地完成不等于批准生产上线。等待审查，不进入下一阶段。**
