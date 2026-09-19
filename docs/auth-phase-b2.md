# B2 实施与验收报告

日期：2026-09-19。本地 Windows / Node 24.19.0。B2 完成后等待审查，不进入 B3、不提交 B2 commit、不推送、不部署。

## 结论

已接入管理员全站查询、应急代录、顺序多项目补录、单条/批量撤销与排除、跨校登记维护、学校及管理员重新启用、统一操作审计、跨进程单写者及离线核验恢复。

**严格全局版本导致的并发体验问题尚未解决，不能据此批准生产上线。** 没有后台静默重新预览并提交。测试的重试是测试驱动显式再次预览/确认，不是产品自动提交。

engine、logistics、reference-data、route-maintenance、Dashboard 分类算法保持不变。未读取或修改生产 state.json / auth 库。没有新增 route.status、Override 或 Projection 字段。物流业务 schema 不变，新 Fact 的 actor_account 记录真实账号，原始历史事实不改写。

## API 权限与工作台

| 接口 | 匿名 | school | organizer_admin |
|---|---|---|---|
| GET /api/state | 公开白名单 | 同公开 | 同公开 |
| /api/auth/* | 沿用 A/B1 认证规则 | 本人/强制改密限制 | 本人及账号管理 |
| GET /api/workbench/state | 拒绝 | 本校相关白名单 | 拒绝学校入口 |
| POST /api/preview | 拒绝 | 本校单 Fact 候选预览 | 拒绝学校入口 |
| POST /api/workbench/operations/preview | 拒绝 | 本校纠错/登记预览 | 拒绝学校入口 |
| POST /api/action | 拒绝 | 本校 Fact/retract/exclude，原引擎权限 | 使用独立管理员计划 |
| POST /api/route-maintenance | 拒绝 | 本校寄出 create/updateCount/deactivate/reactivate | 使用管理员计划 |
| GET /api/requests/:requestId | 拒绝 | 本账号回执，含 B1 历史请求 | 使用管理员重试/操作审计 |
| GET /api/admin/workbench | 拒绝 | 拒绝 | 全站目录、摘要、写入健康 |
| GET /api/admin/routes、/facts、/batches | 拒绝 | 拒绝 | 白名单分页/筛选，历史届次只读 |
| GET /api/admin/routes/:id、/facts/:id | 拒绝 | 拒绝 | 单项详情 |
| GET /api/admin/operations、/:id | 拒绝 | 拒绝 | 账号、原因、依据、逐项结果、审计转换 |
| GET /api/admin/recovery | 拒绝 | 拒绝 | 只读诊断，不可解锁 |
| POST /api/admin/operations/preview、/commit | 拒绝 | 拒绝 | 当前届次完整计划，二次确认 |
| reset/configure/addRoute 通用 Demo 命令 | 拒绝 | 拒绝 | 拒绝 |
| 数据库/完整 state/源码/证据下载、网页恢复解锁 | 不提供 | 不提供 | 不提供 |

真实账号来自 Session。学校主体只能是 Session.school_id；actor、actor_account、origin_school、school_id 或伪造请求头不能改变身份。管理员在独立接口选择业务学校，不创建或伪造学校 Session。Fact 以业务学校调用原引擎，保留拓扑、候选、前置、人工纳入/排除及角色折叠；管理员纠错使用引擎既有 admin 权限。

禁用、失效、强制改密账号不能执行物流计划；入队后再次鉴权。公众与学校均保持白名单；管理员也不能下载完整恢复 JSON。

管理员页面：全站概览、邮路与登记、事实与纠错、批次查询、应急补录、操作审计，账号管理独立入口。计划可排序、移除草稿、勾选成员，整计划预览后再确认。最多 100 操作项目，不限制单 Fact 成员数量。补录必须填写核实依据，所有计划必须填写原因。实际发生日期、录入时间分开保留；无固定有效期。

学校原单 Fact checkbox 交接保留；撤销、排除及登记维护增加预览确认。原 B1 已完成请求识别历史回执，不重复创建 Fact。

## reactivate

plan.mjs 的 registration 适配在克隆上调用原 maintainSchoolRoute(deactivate)，复用学校归属、当前届次与 expectedRecord 校验；验证登记组合唯一和目标存在后，仅设置 Route.active=true。

学校仅重新启用本校寄出；管理员可操作任意当前届次登记。保留 ID、短码、申报数、事件及批次成员快照，不新增 Fact、不改 Projection。route-maintenance.mjs 无需修改。误登记仍只停用，不物理删除。

## 统一提交与幂等

所有 HTTP 物流写入经过同一 Coordinator，没有学校/管理员两套持久化安全标准：

1. 队列内重新鉴权，按账号 + requestId 查询持久幂等结果。
2. 校验写者占用、文件摘要、预览账号/Session/计划/有效期及全局版本。
3. 在克隆上计算整个顺序计划；任一项目失败不进入持久 prepare。不能同计划先创建 Route 再立即补录。
4. SQLite prepare 同事务保存前后证据、逐项结果、账号、原因/依据、幂等结果及 pending。
5. 独立临时 JSON 写入、fsync、摘要校验、rename、目录同步，一次发布整个计划。
6. SQLite finalize 校验提交链，完成审计、推进序号、清除 pending，然后更新内存可读状态。

任何不确定异常暂停全部物流写入，保留证据；不重放、不恢复旧文件。不假设 SQLite 与 JSON 有跨文件原子事务。

版本策略封装于 lib/operations/version-policy.mjs，Coordinator 使用全局 sequence、持久 head 摘要与完整内存状态摘要。真实变更使旧预览失效。明确 no-op 不改 JSON、不推进 sequence；无效应 Fact 不追加仅用于 attempts 的元数据，幂等结果保留在 operation_audit。

令牌内存中仅存摘要，绑定账号、Session 摘要、requestId、计划、版本，10 分钟过期，最多 1000 个缓存条目。管理员精确绑定整个计划；学校单 Fact 仅允许候选 checkbox 的 exclude/forceInclude/overrideConfirmed 变化，仍校验原版本与原引擎规则。

成功消费令牌；成功请求重试优先查询持久结果，重启/令牌过期不重复写入。同 requestId 换内容被拒绝，失效 Session 不能重试。多项目克隆内部使用逐项最新引擎 revision 仅发生在完整全局版本通过后，不是替换过期外部 revision。

## operation_audit schema

独立 operation_schema_migrations 版本 1，事务内幂等迁移。原 auth migration 仍为版本 1，不重建账号。SQLite API 仅在 lib/auth/operation-storage.mjs。WAL、foreign_keys=ON、synchronous=FULL、busy_timeout=3000、STRICT 表。

| 表 | 内容 |
|---|---|
| operation_audit | 账号 FK、role、cycle、账号内唯一 requestId、请求摘要、不可变计划/原因、前后证据 FK、changed、结果、时间、prepared/committed/cancelled |
| operation_items | operation + position 唯一；业务主体、指令、登记前值/结果、目标 Fact、成员、人工纳入缺失前置 |
| operation_artifacts | SHA256 内容寻址、原长度、gzip 完整字节证据 |
| operation_control | 唯一行：绑定物流绝对路径、sequence、head、pending |
| operation_transitions | 追加准备/完成/取消记录、操作者、原因、观测摘要 |
| operation_recovery_log | 追加离线核验记录、真实管理员、原因、结果、摘要 |

请求不可改写，audit/items/transitions/recovery history 禁止删除。没有密码或 Session 原文进入业务审计。

学校 Fact/retract/exclude/create/updateCount/deactivate/reactivate 全覆盖。尚未 prepare 的校验失败不产生物流提交审计行，也不写 JSON；认证失败仍沿用 auth_audit。不追溯伪造 B1 以前缺少的账号级审计。

## 单写者与恢复

对 canonical state 路径原子 mkdir state.json.writer-lock，owner 含 nonce/PID/host/path，拒绝硬链接。第二 Node 实例即使不同 DB/端口也不能写同一文件。写前校验占用与文件摘要，失去占用或外部变更即冻结。只支持可信本机文件系统，未认证网络文件系统/多主机共享语义。

正常关闭释放锁；崩溃/不确定异常保留。不按年龄抢占。恢复须确认原 host/PID 已停止（PID 重用也保守拒绝），另用 recovery-lock 防并发恢复。owner 缺失、占用不明、证据损坏或摘要未知均不得自动清理。

| 故障位置 | 离线处理 |
|---|---|
| prepare 前退出 | 文件匹配已确认 head，核验后释放 |
| prepare 后/临时文件后/rename 前退出 | 文件精确匹配 before，取消未应用计划，保留历史 |
| rename 后/finalize 前退出 | 文件精确匹配 after，完成既有审计，不调用引擎重放 |
| finalize 后退出 | 文件匹配已提交 head，核验后释放 |
| 非 before/after、链断裂、证据损坏 | 拒绝恢复，保持封锁并调查 |

七个边界均实际用子进程退出验证，另有异常注入。未知合成 JSON、活 PID 被拒绝；只读模式可展示已核验 head。

离线入口（说明，不是生产执行）：

    node scripts/recover-b2.mjs <state绝对路径> <auth库绝对路径> --confirm-stopped <核验原因>

stdin 接收 JSON {username,password}，密码不放 argv。要求有效且完成改密的 organizer_admin，记录真实账号 ID。先停进程；密码通过受保护输入传递，不写入 shell 历史。学校账号调用恢复工具已实测拒绝。工具不停止 PM2、不改 Nginx、不覆写物流 JSON。

LOGISTICS_READ_ONLY=true 可显式启动故障只读，要求已有 B2 journal，读取最后已核验 head；不是自动解锁，不包含尚未确认的磁盘结果。恢复前仍应停相关服务进程。

## 证据容量、备份与保留

1000 条合成 Fact：原 JSON 770656 bytes，gzip 34337 bytes（4.46%）。固定平均状态大小、每天 1000 变更提交：未压缩独立双快照约 1.54 GB/天；相邻去重 gzip 约 34.34 MB/天、1.03 GB/30 天、12.53 GB/365 天。**未计审计项、索引、WAL、备份与状态自身增长；合成压缩率不是生产保证。**

一般模型：双快照约 2*S*C/天；去重约 S*C/天，再乘实测压缩率。提交前检查物流磁盘剩余空间至少 256 MiB + 6*(before+after)，不足拒绝。此检查不代替容量监控或覆盖所有磁盘故障。

首版保留全部证据、幂等及完整审计，只有 gzip + SHA256 去重，没有 TTL/清理。可把完整已验证备份副本加密归档，不删除在线/未决证据。分层归档或热数据清理须另行审查。所有完整 JSON 属敏感内部数据，无 HTTP 入口，部署须限制 OS 账户权限、加密备份。

备份：停写；确认无未决（有则先保全并核验）；用既有 scripts/auth-maintenance.mjs backup --output <新文件>（AUTH_DB_PATH 指定配对库）执行 SQLite backup，包含已提交 WAL；复制同一停写窗口的 state.json；记录绑定绝对路径、sequence/head、文件 SHA256、代码版本。不能只复制运行中的 SQLite 主文件，也不能只备份 JSON。

恢复备份：停服务、保全当前完整故障集合；核对配对摘要和 head，使用同一绑定绝对路径，不单独回退 JSON 或 SQLite，不手改 control 绕过路径绑定。必要时撤销旧 Session。已测试 SQLite backup 保留新增表、证据和幂等结果，配对恢复后原请求不重复提交。真实生产演练仍留 B4。

## 并发测量：未解决的上线门槛

本地合成协调层突发场景，计时从首轮预览开始，不含 fixture/scrypt 建立、网络或人工思考。预览次数包含再次预览被业务拒绝。重试由测试明确重看/确认。

| 场景 | 成功请求 | 预览数 | 全局失效 | TTL 到期 | 重看后业务拒绝 | 实测时间 |
|---|---:|---:|---:|---:|---:|---:|
| 4 所无关学校各改申报数 | 4 | 10 | 6 | 0 | 0 | 84 ms |
| 4 校同时登记不同组合 | 4 | 10 | 6 | 0 | 0 | 71 ms |
| 同分拣节点/方向/批次 | 2（含 1 no-op） | 3 | 1 | 0 | 0 | 27 ms |
| 相同 Route 修改，原 expectedRecord | 1 | 3 | 1 | 0 | 1 | 17 ms |
| 两管理员撤销同 Fact | 1 | 3 | 1 | 0 | 1 | 17 ms |
| 等待 3 秒，期间无关校提交 | 2 | 3 | 1 | 0 | 0 | 3039 ms |

独立学校首轮仍 3/4 失效，4 次成功提交共 10 次预览。**突发压力场景，不是生产失败率预测；问题没有解决。**

无关申报数及等待场景是不必要的全局业务冲突。同分拣候选变化、同 Route expectedRecord、同 Fact 已撤销是真实依赖冲突。多校登记组合不同，但原编号依赖 routes.length，预览编号确实改变，目前不能当作安全独立提交。

后续细粒度校验须评估完整依赖：Route/活动状态、批次成员候选、前置/上下游事实、排除证据、学校/分拣配置、登记编号、管理员多项目的联合依赖。无关张数变更可能无需使交接失效，但必须证明对象、候选集合、前置条件与预览影响均未变。不能简单删全局比较或替换最新 revision。B2 不自动放宽。

## 测试与页面验收

- 原业务 71 项、认证 23 项，原断言不变。
- B1 13 项，只有夹具接入协调器、旧纠错/登记请求显式获取凭据，原断言不变。
- B2 39 项：协调器 18、并发 6、HTTP 5、恢复/备份 10。
- 最终全量 146/146 通过，退出码 0（node --test --test-reporter=dot tests/*.test.mjs）。
- pnpm build 通过；现有 node_modules/lockfile 同步警告未通过改依赖掩盖。沙箱父目录限制下首次失败，经授权本地构建通过。
- B1 实际入口隔离 smoke 通过。
- B2 实际入口隔离 smoke 通过：管理员补录/审计/幂等、第二实例拒绝、公开裁剪、学校离线恢复拒绝、管理员恢复成功。
- 浏览器：管理员选择业务学校→排除成员→整批预览→二次确认→审计；学校申报修改→预览→确认→列表更新；普通学校没有管理员入口；390px 移动端检查。
- 最后浏览器控制台日志查询被中断，未宣称完成控制台无错误认证。
- 浏览器测试进程停止，两套一次性合成数据库清理；自动测试/smoke fixture 自动清理。

## 文件与 Git

B1 独立 commit d34500e，父提交 575192b；B2 未 commit/未 push。共 28 文件（9 修改、19 新增）。

修改：.gitignore；server.mjs；lib/web/application.mjs、runtime.mjs；src/main.jsx、RouteMaintenance.jsx、auth/main.jsx；tests/b1-integration.test.mjs（夹具）；scripts/smoke-b1-isolated.mjs（B2 启动标记）。

新增：本报告；lib/auth/operation-storage.mjs；lib/operations/coordinator.mjs、plan.mjs、version-policy.mjs、writer-lock.mjs、recovery.mjs；lib/web/admin-views.mjs；src/AdminWorkspace.jsx、SchoolOperationReview.jsx；scripts/recover-b2.mjs、measure-b2-evidence.mjs、smoke-b2-isolated.mjs、preview-b2-test.mjs；tests/b2-coordinator.test.mjs、b2-concurrency.test.mjs、b2-http.test.mjs、b2-recovery.test.mjs、tests/helpers/b2-crash-worker.mjs。

未修改：lib/engine.mjs、lib/logistics.mjs、lib/reference-data.mjs、lib/route-maintenance.mjs、src/derive-school-dashboard.mjs，原 71 业务/23 认证测试、生产物流文件。待提交清单不含运行数据库、真实凭据/私钥；脚本内只有明确标记的一次性合成密码。

## B4 与后续门槛

1. 再评估真实并发体验；无关操作仍大量失效则先安全优化后上线。
2. Ubuntu Node 22.23.2 + pnpm 重跑完整 B2；本次不是生产 Node22 验收。
3. 真实 Nginx HTTPS、Secure/HttpOnly/Origin、可信代理链、仅回环端口、PM2 单实例/停止流程验证。
4. Linux rename/目录 fsync、实际磁盘故障、主机断电、生产配对备份恢复演练。Windows 跳过目录 fsync；进程退出不等于断电证明。
5. 网络文件系统、多主机、PID namespace 未支持，须单主机本地持久文件系统。
6. 实际规模容量/延迟、大快照同步压缩对事件循环影响未完成生产容量认证。
7. Manual Override 留 B3，持久有效，不加入 7/30 天失效。
8. 回滚不能丢失 B2 Fact。停写保全配对备份/审计；B1 后续写入会使旧 B2 journal head 不匹配，不能直接重启旧 journal。具体生产发布/回滚待 B4 审查。
