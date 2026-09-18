# Phase B1 实施与验收记录

本阶段只接入学校 Session、封闭旧 API、裁剪响应及适配学校工作台。**不是完整可上线版本；未批准部署。** B2 管理员全站业务/审计恢复、B3 持久 Override、B4 生产验收均未实施。

## 本轮验证结果（本地 Node 24.19.0）

- 原有业务测试 71/71、原有认证测试 23/23：预期和测试文件均未修改。
- 新增 B1 隔离集成/裁剪回归 13/13；全部共 107/107。
- `pnpm build` 通过。仍有既有 node_modules 与 lockfile 同步检查警告；本轮没有安装或升级依赖。
- 真实 B1 子进程隔离 smoke test 通过，临时数据清理完成。
- 冻结核心文件 Git diff 为空，`git diff --check` 通过。
- 本轮未执行生产 Node 22、真实 Nginx/TLS 或浏览器交互端到端验收；这些不能由本机 HTTP/代理模拟测试代替。
- 没有提交 Git、部署、创建真实账号或进入 B2；项目原有物流文件未由本轮测试读取或修改。

## 文件职责

- `server.mjs`：单进程启动现有认证服务和物流 HTTP 适配层，只监听 127.0.0.1。仅发送构建产物，不再挂载 Vite 或源码目录。
- `lib/web/application.mjs`：Session 身份、请求字段白名单、Origin 校验、旧入口封闭；调用原引擎并只给新增 Fact 标注真实 `actor_account`。
- `lib/web/preview.mjs`：预览凭据及已有请求结果识别。
- `lib/web/views.mjs`：公众/学校 DTO 白名单；服务端调用原 Dashboard 派生函数，不修改分类算法。
- `lib/web/runtime.mjs`：安全配置、读取既有 JSON、同目录临时文件写入/替换；不 seed、不补全历史数据。
- `lib/auth/storage.mjs`：新增可选 `existingOnly` 打开约束。Phase A 默认行为保留；SQLite API 仍集中于该存储层。
- `src/main.jsx`、学校工作台三个组件及 `src/auth/main.jsx`：改用 Session 与白名单响应；移除主界面模拟身份和 Demo 管理入口。
- `tests/b1-integration.test.mjs`、`scripts/smoke-b1-isolated.mjs`：临时 SQLite + 合成物流数据验证。

冻结的 engine、logistics、reference-data、route-maintenance、Dashboard 派生分类代码及原有业务/认证测试没有修改。没有增加持久化状态字段或新的 SQLite 表。`actor_account` 是既有 Fact 审计字段，服务器在引擎调用后给本次新增 Fact（包括 exclude 替代 Fact）赋值，不改旧事实、成员、索引或推断结果。

## B1 API 权限

| API | 匿名 | school（有效且已改密） | organizer_admin |
| --- | --- | --- | --- |
| GET `/api/state` | 公开白名单 | 同样白名单 | 同样白名单 |
| GET `/api/auth/me` | account=null | 本人账号 | 本人账号 |
| POST `/api/auth/login` | 允许 | 允许 | 允许 |
| POST `/api/auth/logout` | 清理 Cookie | 注销本人 | 注销本人 |
| POST `/api/auth/change-password` | 拒绝 | 本人，允许强制改密 | 本人，允许强制改密 |
| `/api/auth/admin/schools`、`accounts`、`enabled`、`reset-password` | 拒绝 | 拒绝 | 原 Phase A 账号管理 |
| GET `/api/workbench/state` | 拒绝 | 本校相关视图 | B1 拒绝 |
| POST `/api/preview` | 拒绝 | 本校引擎权限 | B1 拒绝 |
| POST `/api/action` fact/retract/exclude | 拒绝 | 本校当前届次、原引擎限制 | B1 拒绝 |
| POST `/api/route-maintenance` | 拒绝 | 本校起寄 create/updateCount/deactivate | B1 拒绝 |
| GET `/api/requests/:requestId` | 拒绝 | 本账号请求完成标识 | B1 拒绝 |
| reset、addRoute、configure、未知接口 | 不开放 | 不开放 | 不开放 |

强制改密、禁用、过期、撤销 Session 无法调用任何学校物流接口。读取 POST body 后再次校验 Session，防止期间退出/禁用造成身份失效竞态。客户端 actor、school_id、origin_school、actor_account、expectedRevision、expectedContext 等额外字段拒绝；HTTP 身份头不参与授权。

管理员仅有账号管理是 **B1 临时限制**。学校遇到原引擎要求管理员纠错的情况，本阶段没有线上解决入口：保留历史、停止该项重复操作，留待 B2 专用审计接口。不得临时启用旧模拟管理员或手改 JSON 作为绕过。

## 预览与幂等

1. 预览由服务器产生 32 字节随机 opaque Token 和 UUID requestId。Token 仅保存在内存，索引用摘要；绑定账号、Session 摘要、指令、候选清单、原事件数量 revision、原 transferContext。
2. 有效期 10 分钟；最多 1000 个同时存活凭据，过期清理，满额返回 429。重启后未提交 Token 失效。
3. 提交只允许补充本次候选中的 exclude、forceInclude 和人工确认。业务指令变化须重新预览；人工纳入仍经原引擎判断权限与前置不足条件。
4. 原 revision/context 原样传回引擎。不得用当前版本刷新旧凭据。成功保存后消费 Token；未保存不消费，但写文件出错会暂停该进程物流写入。
5. 引擎 requestId 使用 `b1:<account-id>:<request-uuid>:<canonical-command-sha256>` 命名空间，仍写入原 `attempts.requestId`。没有新增物流字段；原引擎幂等规则保持不变。客户端收到的是 request UUID，不暴露内部 attempts。
6. 重试先检查同账号、学校和 request UUID 的持久化尝试，再核对完整指令摘要。一致则返回 recorded，不再次调用引擎；不一致返回 409。已成功请求即使 Token 过期或服务重启也能识别。其他账号无法查询或认领该请求。
7. GET 请求结果接口只返回 requestId/status。`recorded` 表示原请求已处理（包含引擎“无可更新项”的结果），不是声明任何当前 Fact 仍有效，也不重建原完整响应。`unknown` 不代表一定失败，客户端仍须用原请求内容重试或重新核实。
8. UI 在提交响应丢失/服务错误时查询原 requestId；未核实成功时保留原预览与请求编号。改动指令须新预览；重复成功不会追加 Fact。

预览 TTL 是提交安全凭据期限，与未来管理员补录 Fact / Manual Override 的持久有效性无关。没有实现 Override 到期机制。

## 响应边界

- 公开：学校基本目录、届次/分拣节点配置、Route 查询字段、白名单时间线、当前有效依据更新时间。无完整 events、attempts、内部备注、账号 ID、证据 ID、内部索引。
- 学校：本校业务相关 Route/必要进度、原 Dashboard 派生结果、本校寄出登记历史事实标志、本校本届 Fact 操作摘要。操作目标 Fact ID 仅在自己的记录中提供以支持撤销；不返回其他学校的完整内部日志或备注。
- 写操作仅返回 message 与必要的 requestId/status，不返回完整 Fact 或 state。预览仅返回原候选字段及凭据。
- 未知错误统一信息；业务拒绝仅原引擎固定校验提示。静态 URL 只允许 `/assets/<文件名>.js|css`，禁止源码、data、认证库、环境文件和 sourcemap；无通用 SPA fallback。
- Dashboard 分类与本校待办仍调用原函数；登记有无历史事实在服务端读取完整数据后派生，不能从裁剪后的日志猜测。

## 启动和隔离验证

统一入口必须配置 PUBLIC_ORIGIN；正式配置 HTTPS。TRUSTED_PROXY_IPS 仅接受明确 IP，只有实际连接来自其中的代理才接受单值 X-Forwarded-Proto/For；不采用 X-Forwarded-Host 或客户端身份头。

PORT 默认 5173，固定监听回环；统一入口不启动 5174。生产 Nginx/PM2 的最终配置与真实 HTTPS 验收留待 B4，不在本轮变更。Phase A 独立认证脚本仍保留，但不能作为 B1 的第二个并行认证进程部署。

LOGISTICS_STATE_PATH、AUTH_DB_PATH 必须指向既有文件，认证库须已初始化。缺失、符号链接、无效来源、模拟身份配置都会拒绝启动。没有默认管理员，也不因缺文件 seed。开发本轮亦使用既有合成文件，不回退 Demo。

隔离验证：

```powershell
node --test tests/*.test.mjs
$env:pnpm_config_verify_deps_before_run='warn'
pnpm build
node scripts/smoke-b1-isolated.mjs
```

smoke 脚本启动真实 `server.mjs`，临时认证库和由现有 seed 结构构造的合成学校数据均在系统临时目录；不会读取项目 data/state.json。HTTP 例外仅该 NODE_ENV=test 子进程启用；正式配置仍强制 HTTPS。测试覆盖真实静态产物、登录、交接、重复提交、公开裁剪、退出与缺库拒绝启动。失败以非零退出，finally 只清理本次创建的临时目录/子进程。代理 HTTPS 测试是本机协议模拟，不能代替真实 Nginx/TLS 验收。

## 未完成的审计与恢复边界

- 新增/替代 Fact 有真实 actor_account；原成员快照、人工纳入的前置缺失依据保留。
- retract：原 retraction 仍只有学校 actor，尚无完整账号级 operation_audit。
- exclude：替代 Fact 记录本次真实账号，但 retraction 及整项纠错尚无完整账号级 operation_audit。
- Route create/updateCount/deactivate：只有现有资料写入，无完整账号级操作审计、差异历史或跨文件提交恢复。
- 新增 Fact 的 actor_account 不是“所有操作完整审计”。没有对 SQLite 与 JSON 做跨文件原子提交的保证。
- JSON 写入异常暂停当前进程写入、保留当前只读快照；不能宣称已有 B2 跨重启未决审计锁、证据核验与恢复控制台。发生真实磁盘/进程崩溃不应盲目重启恢复上线，须停写核验。B1 仅隔离测试，不能生产部署。
- B2 才实现管理员业务入口和审计恢复；B3 才实现持久人工展示调整；B4 才进行 Node 22 全量、真实 HTTPS 验收和部署回滚验证。
