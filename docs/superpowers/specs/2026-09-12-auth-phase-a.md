# SHHS Post · Phase A 认证实施规格

状态：用户已提供 Ubuntu linux x64 / Node 22.23.2 / pnpm 12.3.4 探针通过结果，SQLite 3.51.3，无额外依赖；已接受 ExperimentalWarning 并授权 node:sqlite。Phase A 已实现，等待阶段审查，不进入 Phase B。

## 1. 本轮边界及实施顺序

1. 运行无业务副作用的 SQLite 兼容性探针，记录 Node、Ubuntu、pnpm 和数据库测试结果。
2. 确定驱动，实现独立认证存储、密码、Session、审计及代理边界。
3. 实现认证 HTTP 接口、bootstrap 和账号管理，先做接口测试。
4. 实现独立登录、改密及账号管理页面，并进行浏览器验收。
5. 原有测试、认证测试、构建及冻结文件校验全部通过后，单独报告 Phase A 检查结果。未通过不进入 Phase B。

Phase A 不创建生产账号，不迁移物流数据，不部署到线上，不将模拟 actor 接入真实 Session，也不改事件账号归属。Phase A 是隔离认证子系统，不可被当作“现有生产物流接口已安全”的交付。

冻结：lib/engine.mjs、lib/logistics.mjs、lib/reference-data.mjs、Route 唯一性及维护语义、Projection、inference、folding、prerequisite、batch inclusion/exclusion、原有物流测试预期、data/state.json。

## 2. SQLite 兼容性决策

生产环境由用户明确为 Ubuntu、Node 22.23.2；本地为 Windows、Node 24.19.0。本机没有可用 WSL/Ubuntu、Docker 或已提供的服务器执行连接。

优先验证 `node:sqlite`：它不需要 pnpm 安装原生扩展，避免编译链、预编译下载和 ABI 匹配问题。Node 22.23.2 官方提供 DatabaseSync，但其文档仍标注 Stability 1.1 / Active development，需明确接受该维护限制并锁定已验证的运行版本。

候选规则：

- 内置方案在指定生产环境通过文件读写、WAL、约束、事务及重开验证后，优先采用，只使用已验证的基础 API。
- 内置方案不通过时，才在隔离 Ubuntu 测试目录验证兼容版 better-sqlite3 的安装和同一套探针，不修改在线项目依赖作试验。
- better-sqlite3 未安装时，探针只报告缺失，不代为安装。
- Windows 通过或文档支持不能冒充 Ubuntu 实测通过。未收到目标环境结果，不选择或安装驱动。

探针：`node scripts/check-auth-runtime.mjs`。备选：`node scripts/check-auth-runtime.mjs --driver better-sqlite3`。

脚本只在系统临时目录创建并清理自己的测试库，不导入系统业务模块，不读取 state.json，不连接真实认证库，不安装包。它检查 pnpm 版本；内置方案没有额外包安装步骤。

参考：https://nodejs.org/download/release/v22.23.2/docs/api/sqlite.html

## 3. 独立存储及字段

默认数据库 `data/auth.sqlite`，允许通过 AUTH_DB_PATH 指定非公开绝对路径。它与物流 JSON 完全分离；SQLite 文件、WAL、SHM 和备份都不能通过静态服务访问，不提交版本控制。Ubuntu 目录权限 0700、文件 0600，备份也按同等敏感级别处理。

accounts：用户要求的 id、username、password_hash、school_id、role、enabled、must_change_password、created_at、updated_at、password_changed_at、last_login_at，另加 credential_version 整数。后者防止异步密码验证期间管理员重置/禁用导致旧验证结果重新签发有效 Session。

- id 使用稳定随机 UUID。
- username 统一小写 ASCII，3–64 字符，允许字母、数字、点、下划线、短横线，数据库唯一约束。
- role 仅 school / organizer_admin。
- school 账号 school_id 必填，创建时由服务端核对现有学校字典；允许同一学校多个账号。
- organizer_admin 不绑定学校，不引入分拣账号角色。
- 第一版不提供修改账号角色、学校归属或用户名的接口，避免悄悄转移权限。

sessions：token_hash 主键、account_id 外键、credential_version、created_at、expires_at、revoked_at。只存 token 的 SHA-256，不存原 token。

auth_audit：id、occurred_at、action、account_id（未知可空）、performed_by（管理操作发起账号）、受约束的结果代码。登录失败未知用户名不入长期自由文本日志；不记录密码、哈希、token、请求体或长期 IP。

schema_migrations：单独轻量版本表；迁移在事务中执行，遇到未知未来版本启动失败，不自动重建或清库。账号变更、Session 撤销与对应认证审计同事务提交。

## 4. 密码和并发安全

使用 Node 异步 crypto.scrypt，独立随机盐；编码同时保存算法、参数、盐及派生值。初始参数 N=131072、r=8、p=1，配置足够 maxmem；测试并限制并发哈希任务，避免内存耗尽。不能为了测试速度降低生产默认参数。

新密码 12–128 个 Unicode 字符，同时有合理字节上限；不 trim 密码、不要求字符种类。改密须验证当前密码，且新密码不得等于当前临时密码。未知用户名也完成一次等价密码验证工作，返回与错误密码、禁用账号一致的认证错误，不泄露存在性。

临时密码用 randomBytes(24) 的 base64url 值生成，只在创建/重置成功响应或 bootstrap 终端显示一次。前端只暂存在组件内存，关闭、离开或退出时清除；不写 storage、URL、日志或剪贴板（复制由用户明确点击）。响应 Cache-Control: no-store。

密码验证/哈希在事务外异步执行，提交前在事务内重新确认 enabled、当前 credential_version 和 Session 有效性。管理员重置、禁用或并发改密先发生时，旧验证结果不得完成登录/账号变更。

## 5. Session 及首次改密

token 用 randomBytes(32) 生成。有效期默认 7 天，绝对到期，不做永久或隐式无限续期。首次登录签发仅可用于改密的 Session，登录时替换已有当前 Session，防止固定 Session。

生产 Cookie：HttpOnly、Secure、SameSite=Lax、Path=/，不设置 Domain；可使用 __Host- 前缀。本地 HTTP 测试使用独立普通 Cookie 名和显式开发配置，生产配置绝不自动降级 Secure。

每次请求重新检查账号 enabled、Session 到期/撤销及 credential_version。logout 只撤销当前 Session并清 Cookie；改密、管理员重置和禁用撤销该账号所有 Session。改密成功可在同一安全流程签发替换 Session。启用账号不会恢复旧 Session。

must_change_password=true 时只允许 me、change-password、logout 以及改密页面静态资源；管理员也不例外。Phase A 独立服务没有工作台路由，改密成功显示“账号已就绪，工作台接入尚未启用”，不跳转到未保护的模拟工作台。

## 6. HTTP 接口

认证应用以可挂载 handler 实现；Phase A 通过独立、仅监听回环地址的测试服务验证，不改现有物流 API。

| 路径 | 方法 | 条件及结果 |
| --- | --- | --- |
| /login | GET | 登录页面 |
| /change-password | GET | 有 Session；未登录跳转登录 |
| /account | GET | 已完成改密的账号就绪页 |
| /admin/accounts | GET | 已完成改密的 organizer_admin |
| /api/auth/me | GET | 返回安全账号信息/认证状态，不返回哈希或 token |
| /api/auth/login | POST | 同源、限速、验证并签发 Session |
| /api/auth/logout | POST | 同源、撤销当前 Session |
| /api/auth/change-password | POST | 同源、Session、当前密码验证 |
| /api/auth/admin/accounts | GET | 管理员；支持 school_id 筛选及有界分页 |
| /api/auth/admin/accounts | POST | 管理员；仅创建 school 账号 |
| /api/auth/admin/accounts/:id/enabled | POST | 管理员；仅启用/禁用 school 账号 |
| /api/auth/admin/accounts/:id/reset-password | POST | 管理员；重置 school 账号临时密码 |

GET 不改账号/物流数据。未认证 401、权限不足或强制改密限制 403、限速 429、输入错误 400、唯一冲突 409；未处理内部错误统一 500，不向浏览器返回堆栈或数据库路径。

管理员账号列表只有安全字段；不存在“查看密码”。使用参数化 SQL；请求体大小限制、Content-Type 校验、严格字段白名单、请求超时均在认证入口实现。客户端提交 role、school_id 等只对明确允许的管理员创建参数生效，不能指定当前操作身份。

## 7. Origin、反向代理与限速

所有认证 POST（包括 login）要求合法 Origin、JSON Content-Type；不开放 CORS，拒绝缺失 Origin、null Origin、跨站及多值歧义。SameSite 不是唯一 CSRF 防线。

优先使用 PUBLIC_ORIGIN 配置外部来源（不在源码写域名）；结合有效 Host 做一致性检查。若使用代理推导 HTTPS，必须显式配置 TRUSTED_PROXY_IPS，先验证 socket.remoteAddress 属于已配置代理，再读取该代理覆盖写入的转发信息。不接受任意客户端提交的 X-Forwarded-Host/Proto。

第一版支持 Nginx 作为单一直接可信代理：转发协议必须单值、合法；Nginx 必须覆盖相关头；Node 仅绑定回环接口。多跳代理不能只靠“信任所有转发头”启用，需先配置并测试明确的链。IP 限速仅使用 socket 地址或来自该受信代理的已验证客户端地址；伪造 X-Forwarded-For 不能绕过限速。

限速采用单进程有界内存表：IP+规范化用户名短期失败计数，加 IP 总量和哈希并发上限；达到阈值短暂限制，返回 Retry-After，不永久锁账号。可用初始阈值为同一组合 15 分钟 8 次失败、单 IP 15 分钟 60 次失败，测试包括过期恢复。进程重启会清空限速；多实例需要共享存储及代理层补充保护，不能宣称当前实现支持分布式限速。

## 8. 管理员 bootstrap

`node scripts/bootstrap-admin.mjs --username organizer-admin` 只创建初始管理员，随机生成一次临时密码。若已有任意管理员则拒绝重复创建；第一版不提供绕过参数或远程自助管理员注册。

bootstrap 不自动在开发、测试或部署时运行。测试使用隔离数据库及合成账号。真实运行需要运维在私有终端执行并立即安全保管临时密码，禁止把输出留在部署日志或提交 Git。

## 9. 文件计划

- 新增 lib/auth/config.mjs、storage.mjs、errors.mjs、passwords.mjs、sessions.mjs、service.mjs、http.mjs、request-security.mjs、rate-limit.mjs。
- 新增独立认证页面入口、登录/改密/账号管理组件及 auth.css，复用现有视觉，不修改 Dashboard 分类或原交接表单。
- 新增 scripts/check-auth-runtime.mjs、bootstrap-admin.mjs、独立 Phase A 预览服务及 tests/auth-*.test.mjs。
- 驱动选定后按需修改 package.json / pnpm-lock.yaml；内置方案不新增数据库包。新增配置示例、部署及阶段验收文档。
- Phase A 尽量不修改 server.mjs，挂载认证与生产接口保护留给 Phase B；不要出现半完成认证误保护现有线上站点的状态。

## 10. 阶段验收

必须测试：正确登录、错误/不存在/禁用统一失败、多账号同校、首次改密限制、改密后权限、旧临时密码失效、退出、过期、重置/禁用全 Session 撤销、学校拒绝管理员接口、Cookie 属性、哈希存储、无原 token 存储、无敏感审计字段、限速及过期恢复、事务失败、并发登录与重置竞态、伪造 Origin/转发头拒绝、bootstrap 重复拒绝。

原物流测试预期不得修改；最终跑全部原有测试和新认证测试、pnpm build。Phase A 未挂载生产物流，因此“Session 防止物流 actor 冒用”的端到端测试属于 Phase B，不能提前报告通过。

## 11. Phase B 预留边界（本轮不实施）

- Session → Account → school_id → 既有业务 actor，继续调用原物流权限和拓扑校验。
- Public 与 workbench 响应分离：匿名查询不返回完整 events、attempts、内部备注、账号标识、认证审计；安全摘要保留现有查询进度。
- 已有 actor_account 字段只为新事实填真实账号归属，不改变成员、索引或推断。既有无该字段的事件类型优先写独立 auth_audit，报告跨文件审计原子性限制，不扩大物流 schema。
- DEV_SIMULATION 必须显式启用且不允许用于生产；正式模式不提供管理员物流代操作。
- 若必须改变被冻结引擎或物流语义才能继续，停止报告。

## 12. 当前验证记录

生产驱动探针由用户运行并报告通过；本地 Node 24.19.0 全量测试 92/92（原有 71 + 新增认证 21）通过，pnpm build 通过。完整认证应用尚未在生产 Ubuntu 上执行测试或部署，不将探针通过等同于完整线上验收。详细边界及备份恢复见 docs/auth-phase-a.md。

当前项目不是 Git 仓库，规格只写入工作区，不创建仓库或擅自提交。writing-plans 技能当前不可用，使用以上逐阶段清单作为实施计划，不另行安装技能。
