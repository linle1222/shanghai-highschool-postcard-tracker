# C1 并发优化：本地隔离验收报告

阶段边界：C1 实现完成，等待独立审查；不代表生产上线批准。未进入 B4，未提交 C1，未推送或部署。全部测试使用 OS 临时目录中的合成物流数据与认证库，未读取或改写正式 state.json / auth.sqlite。

## 1. 结果摘要

- 原 173 项测试预期未修改；新增 C1 42 项，共 215 项通过。
- pnpm build 通过（87 modules）。环境仍提示 node_modules 与 lockfile 不同步；此次未改依赖或锁文件，使用现有依赖完成构建。
- B2、B3、C1 隔离 HTTP smoke 均通过并清理各自临时目录。
- 真实子进程中断、迁移回滚、旧 B3 拒写、离线恢复、配对备份及旧备份不重复发号验证通过。
- 公众页文案已单独提交：023316ee962cf962f80af5c5a2fe7054fd580717。该提交仅 src/main.jsx 文案，不含 C1。

## 2. 实际实现

默认仍为 strict；通过 CONCURRENCY_POLICY 显式选择 shadow、counts、metadata、logistics、registration、full。没有修改线上配置。类别开关及未覆盖类别拒绝已测试；隔离 HTTP smoke 显式使用 full。

旧预览只在下列条件全部成立时继续提交：原 previewBase 完整性正确；策略与业务规则源版本匹配；从基线到当前 head 的每次真实提交有连续、可验证的审计证据；每个中间状态均未改变联合依赖（防 ABA）；原始引擎在原基线上验证原计划；原影响契约保持一致；增量只触及按操作类别声明的写集合。未知差异拒绝重新预览，不进行通用 deep merge。

真实提交仍串行。审计分别记录 previewBase 与实际 commitBase，不把旧 expectedRevision 偷换成最新值。客户端不会静默重新预览并确认。

依赖策略位于 lib/operations/dependency-policy.mjs；白名单合并位于 validated-delta.mjs；规则源绑定位于 rule-bindings.mjs。源文件以 LF 规范化后校验，跨平台换行不触发误判；修改受绑定规则必须重新审查版本与摘要，不能自动刷新绕过。

依赖含完整候选谓词结果而非仅最终勾选成员，目标 Route 元数据、有效 Fact、人工纳入依据、拓扑，以及多项目计划的联合读集合。纯申报数量不进入 Fact 依赖；同 Route 数量编辑自身仍严格冲突。Route 创建依赖目标组合唯一性和合法预留编号，不依赖 routes.length。

Override 不推进物流 sequence，也不使无关物流预览失效。合并后的物流状态仍经过既有 Override 适用性复核和配对发布。

## 3. 并发与差分记录

以下为本地合成突发压力测试，不是生产失败率或容量预测。时间不含预览生成及账号准备；等待场景包括真实等待。

| 场景 | 预览 | 成功 | 无关失效 | 本轮测量 |
|---|---:|---:|---:|---|
| 四校独立申报量 | 4 | 4 | 0 | 一次预览对应一次提交 |
| 10 校独立申报量 | 10 | 10 | 0 | 总 362ms，p50 215ms，p95 360ms |
| 50 校独立申报量 | 50 | 50 | 0 | 总 2234ms，p50 1119ms，p95 2124ms |
| 预览等待 3 秒，期间无关提交 | 2 | 2 | 0 | 3053ms |
| 预览等待 30 秒，期间无关提交 | 2 | 2 | 0 | 30042ms |
| 预览等待 120 秒，期间无关提交 | 2 | 2 | 0 | 120050ms |

四校旧 B2 基线是首轮 3/4 失效、完成 4 次需 10 次预览；保留这一历史结论，不追溯修改 B2 报告。C1 上述独立数量场景达到 4/4/0 目标。

150 组固定种子随机差分覆盖独立 Route 的数量/Fact 组合：150 次安全接受，与原引擎串行参考影响及公开 Projection 一致，unsafeAccept=0。该样本不是所有可能操作排列的形式化证明。

另有明确回归：同 Route、同 Fact、候选幻读、人工纳入依据变化、ABA、证据链缺口、未知规则版本、100 项最后一项冲突均拒绝，整批不落库；100 项安全联合计划可提交。管理员纠错与无关数量变化可并存；同事实纠错冲突拒绝。多校登记使用不同预留编号，不覆盖彼此。影子模式记录严格结果、新策略结果、串行参考、无关失效、真实冲突和保守拒绝，并保持严格拒绝行为。

## 4. SQLite migration 与编号安全

显式启用 C1 时 operation_schema_migrations 升到 3，保留 1、2 及账号、全部原审计和 Override 历史。迁移处于单一 SQLite 事务；中断回滚，重复启动识别已完成版本。旧 B3 存储代码拒绝版本 3。新版切回 strict 可读写该 schema，但继续遵守已建立的编号预留约束，不能退回 routes.length 发号。

新增表：operation_dependency_changes、operation_preview_evidence、concurrency_shadow、route_number_control、route_number_reservations、reserved_route_numbers。依赖证据、预留与影子历史禁止更新/删除。全部 SQLite 调用集中在 auth storage 层。

编号在显式创建预览中分配：全局高水位单调、允许空号、不复用；相同账号/requestId/计划/Session 的重试复用预留，变更计划拒绝。重启后的重试不延长原过期时间。每账号最多 200 个未完成预留号码，每分钟最多 20 个新预留计划；重复请求不额外计数。上限 999999999，格式或耗尽显式失败。

HTTP 不接受 allocation；仅 Coordinator 向登记模块传入内部 allocation。原所有权、届次、数量、组合唯一性与 ID/code 冲突检查保留。预留不创建 Route、不写物流 JSON、不推进 sequence。

## 5. 恢复与备份的重要变化

新增独立敏感文件 `<物流文件绝对路径>.number-ledger`：顺序追加、摘要链、fsync；在 SQLite 预留提交前持久化已消耗号码证据。SQL 回滚或恢复旧认证备份不能重新发号。账本缺失、截断、配对不符时停写，不能按年龄抢锁或自动重放。

配对备份现在必须同时保护：物流 JSON、完整 SQLite 一致性备份、number-ledger。停写并确认进程退出后备份，验证文件配对及高水位；账本和完整审计均不得经 HTTP 下载或提交 Git。不得用旧备份账本覆盖仍保留的较新账本。

既有离线恢复工具识别 schema 3；在物流与展示提交核验后，可由保留的账本恢复丢失的预留元数据和高水位，不创建 Route、不重放物流操作。账本中的账号外键无法满足、证据不完整或物流结果不确定时拒绝恢复。

测试包含预留 SQL commit 前/后真实退出、prepare 后、JSON rename 后、finalize 前/后退出；旧 SQLite 加较新账本恢复后继续从更高编号发放；配对备份包含预留及依赖证据；缺少账本拒绝启动。预留异常结果会立即停写。

限制必须说明：如果灾难同时丢失所有较新数据库、账本及外部备份，就无法凭旧快照证明后来发过哪些号码。不能声称这种情况下仍可自动安全发号；必须保留停写并人工核验。当前未实现异地复制或抗恶意回滚的外部公证。备份保留策略必须覆盖最新号码账本。

## 6. 文件范围

修改 11 个既有文件：.gitignore；lib/auth/operation-storage.mjs；lib/operations/coordinator.mjs、plan.mjs、recovery.mjs；lib/route-maintenance.mjs；lib/web/application.mjs、runtime.mjs；server.mjs；src/AdminWorkspace.jsx、SchoolOperationReview.jsx。

新增：auth/concurrency-storage、auth/number-ledger；operations/dependency-policy、rule-bindings、validated-delta；smoke-c1-isolated；9 个 C1 测试文件及 3 个合成/旧版本测试辅助文件；3 份 C1 设计、实施和验收文档。共 32 个待提交文件。

保持不变：engine.mjs、logistics.mjs、reference-data.mjs、Dashboard 分类算法、原 173 项测试文件和预期、demo-b3 启停脚本。route-maintenance.mjs 仅采用已单独批准的内部 allocation 参数。未增加 Route 事实状态字段，未更改 Fact/Projection/inference/folding 业务语义。

git diff --check 通过；32 个变更文件均未暂存。变更清单不含运行数据库、WAL/SHM、编号账本、构建产物或正式运行数据；新增测试凭据仅为明确标记的合成 fixture。未发现私钥或常见访问令牌模式。

## 7. 本地体验与复验

原 B3 隔离演示机制保留。要体验 C1，只在启动该合成演示的 PowerShell 会话中设置：

```powershell
$env:CONCURRENCY_POLICY='full'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-demo-b3.ps1
Remove-Item Env:CONCURRENCY_POLICY
```

其余账号、操作和停止方式见 demo-b3.md。每次创建独立合成临时环境；不得将上述配置写入生产环境。本轮没有启动或改写用户已有演示数据。

验证命令：node --test tests/*.test.mjs；pnpm build；node scripts/smoke-b2-isolated.mjs；node scripts/smoke-b3-isolated.mjs；node scripts/smoke-c1-isolated.mjs。

## 8. 未解决或尚未验收

- 依赖校验仍有保守拒绝：拓扑/配置变化使用较宽范围；共享 Fact 的其他成员变化可能使关联预览失效。未知类别、缺证据、版本不明继续严格拒绝。
- 连续证据核验会解析间隔提交快照；存储增长、大规模长历史下的性能与影子日志保留策略须继续评估。此次没有删减恢复证据、幂等记录或审计历史。
- 新功能默认 strict，未在真实生产流量启用影子或 full。需要独立审批后的渐进启用，不能用本报告替代上线决定。
- B4 仍待：Ubuntu/生产 Node 22 全量验收、真实 HTTPS/反向代理安全验证、Linux 文件系统断电持久性、真实数据规模压力、权限/磁盘/敏感备份及可回滚部署演练。
- pnpm 依赖同步提示需在独立干净安装的 B4 环境核验；本轮未擅自升级依赖。

C1 完成后停止等待审查，不自动进入 B4。
