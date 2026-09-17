# Phase A：独立账号服务

2026-09-14。仅实现认证，不接入现有物流服务。请审查后再授权 Phase B。

## 边界

原有 server.mjs、lib 下既有物流模块、data/state.json、现有 src 页面和原有测试未修改。没有新增物流状态或修改 Fact、Route、Projection、inference、folding、batch 语义。学校名单仅从现有 JSON 只读获取；账号与学校关联由创建账号的服务端核验，不增加分拣账号角色。

**原有物流端口仍是原来的模拟系统，并未受到本轮 Session 保护。不要把账号页部署成功视为网站已安全。** 公开/工作台响应裁剪、真实 Session → 学校 actor、账号归属审计、生产关闭模拟入口留给 Phase B。Phase A 没有任何物流代操作接口，也没有写入 actor_account。

## 文件清单

- lib/auth/storage.mjs：应用唯一 SQLite 封装，包含连接、迁移、约束、事务、查询及一致性备份。
- lib/auth/{errors,passwords,sessions,service,config,request-security,rate-limit,http}.mjs：认证服务及边界。
- auth.html、src/auth/main.jsx、src/auth/auth.css：独立登录、强制改密、账号就绪、学校账号管理页面。
- scripts/serve-auth.mjs、bootstrap-admin.mjs、auth-maintenance.mjs：独立服务、显式初始化、备份及会话撤销。
- scripts/preview-auth-test.mjs：仅使用系统临时目录和公开合成凭据的浏览器测试环境；禁止用作部署启动命令。
- tests/auth.test.mjs：21 项认证测试。scripts/check-auth-runtime.mjs 是此前的兼容性探针（独立诊断程序，不属于应用 storage 调用）。
- vite.config.mjs：增加独立构建入口和认证文件静态拒绝规则。package.json 仅增加 auth 启动脚本，无数据库包、无锁文件变更。
- .gitignore、auth.env.example、本说明、实施规格文档。

## 数据库 schema v1

所有表 STRICT，时间均为 Unix 毫秒。

| 表 | 字段和约束 |
| --- | --- |
| accounts | id PK；username 大小写不敏感 UNIQUE；password_hash；school_id；role 仅 school / organizer_admin；enabled、must_change_password 0/1；credential_version 正整数；created_at、updated_at、password_changed_at、last_login_at。school 必须绑定学校，admin 必须不绑定学校 |
| sessions | token_hash PK；account_id 外键；credential_version；created_at、expires_at、revoked_at；到期大于创建时间 |
| auth_audit | id PK；occurred_at；受约束 action；account_id / performed_by 可空外键；outcome 为 success / denied |
| schema_migrations | version PK；applied_at |

WAL、foreign_keys=ON、synchronous=FULL、busy_timeout=3000。迁移在事务内进行，重复打开保留既有账号；遇到未知版本拒绝启动，不清库。账号变更及相应 Session 撤销和审计原子提交。学校字典在 JSON 而非 SQLite，所以 school_id 的存在性由服务端验证，不声称有跨存储外键。

## 运行

生产兼容探针由用户在 Ubuntu / Node 22.23.2 / pnpm 12.3.4 运行通过，SQLite 3.51.3。使用 node:sqlite，无新原生依赖；接受其 ExperimentalWarning。完整应用测试目前是在本地 Node 24.19.0 完成。

构建：`pnpm build`。当前本地既有 node_modules 与锁文件存在一致性警告；验证时设置进程环境 `pnpm_config_verify_deps_before_run=warn`，没有安装或重建依赖。受限执行环境最初阻止构建器读取上级路径，获准后同一构建命令通过。

认证服务不会读取 .env 文件；由进程管理器或当前终端提供 auth.env.example 中的环境变量。默认 AUTH_PORT=5174，只监听 127.0.0.1。AUTH_DB_PATH 推荐放在网站目录之外，例如 /var/lib/shhspost-auth/auth.sqlite；Ubuntu 父目录应由服务账号所有且为 0700，文件 0600，已有过宽父目录会拒绝启动。Windows 应以目录 ACL 限定服务账号与运维管理员。

首次初始化由运维在私有终端明确执行：

```sh
node scripts/bootstrap-admin.mjs --username organizer-admin
node scripts/serve-auth.mjs
```

bootstrap 仅首次创建管理员，拒绝重复执行；生成密码只显示一次。不要将输出交给 CI 日志、屏幕录制或公共聊天。本次没有创建任何真实账号。

本地纯测试：`node scripts/preview-auth-test.mjs`，访问 http://127.0.0.1:5174/login。qa-admin / qa-school / qa-first 使用公开测试密码 Browser-fixture-only-2026；前两者是已改密测试账号，第三个展示强制改密。此脚本始终创建独立临时库，忽略 AUTH_DB_PATH；正常退出清理临时库，强杀后需仅清理对应 shhs-auth-browser-* 临时目录。不能代理到公网。

## Nginx / Origin

正式 HTTPS 配置必须设置 PUBLIC_ORIGIN 为精确 origin（无末尾斜杠），NODE_ENV=production，DEV_SIMULATION=false。不允许通过 HTTP 本地例外降级生产 Cookie。仅支持一个直接受信 Nginx 代理，TRUSTED_PROXY_IPS 为明确 IP 白名单，不是任意 CIDR 或多跳代理链。

以下为独立、限制访问的 Phase A 验证站点的代理片段，不是替换现有生产站点的部署指令：

```nginx
location / {
    proxy_pass http://127.0.0.1:5174;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

不得用 $proxy_add_x_forwarded_for 保留未知客户端链。应用只信任白名单 socket peer 的单值协议/IP；不信任 X-Forwarded-Host，不使用任意 Forwarded 决定来源。Host 必须匹配 PUBLIC_ORIGIN，所有 POST 必须精确同源、JSON、无额外字段；不开放 CORS。

## 备份 / 恢复

SQLite、WAL/SHM、*.sqlite* 备份和 auth-backups/ 已加入忽略与静态拒绝规则。**备份始终放网站根目录之外的私有目录**；随意命名到公开目录不在保护承诺内。备份含密码哈希与认证信息，需按敏感凭据管理，必要时在运维层加密；本实现不提供磁盘加密。

备份（AUTH_DB_PATH 指向实际账号库）：

```sh
node scripts/auth-maintenance.mjs backup --output /private-backups/auth-20260914.sqlite
```

目标必须不存在且父目录私有。使用 SQLite 一致性在线备份，包含已经提交但仍在 WAL 中的数据；不得只复制正在运行的主 .sqlite 文件而忽略 WAL。不要在同一路径覆盖已有备份。

恢复步骤：

1. 停止认证服务及所有会写认证库的命令。不要停止或改写物流数据来恢复账号。
2. 保留旧数据库和配套 WAL/SHM，作为完整回退集合，不删除历史。
3. 将所选备份复制到一个**新的私有目录和新数据库路径**，设置正确所有者及 0600 权限。不要复用旧 WAL/SHM，不覆盖正在使用的文件。
4. AUTH_DB_PATH 指向新路径，运行下述会话撤销命令；打开数据库会验证迁移版本并建立连接。失败则停止恢复，不启动服务。
5. 用相同新路径启动认证服务，检查账号状态和登录。新库与原业务 state.json 无关。

```sh
node scripts/auth-maintenance.mjs revoke-all-sessions
```

恢复会回退备份之后的密码、启用状态、账号创建和审计记录。撤销所有 Session 只防止旧会话复活，**不会自动修复回退后的旧密码或已停用账号**；必须核对备份之后的停用/重置操作，必要时在限制访问的环境重新停用或重置后再开放。保留恢复期间运维记录。测试已验证提交后 WAL 备份、重开持久性、恢复后会话撤销。

## 安全边界与验收

- scrypt N=131072 / r=8 / p=1，16 字节随机盐；最多并发 2 个哈希任务（内存峰值至少约 256 MiB 加运行时开销）。新密码 12–128 Unicode 字符，最多 512 字节。
- Session 随机 32 字节，只存 SHA-256；7 天绝对到期。生产 __Host- Cookie：Secure / HttpOnly / SameSite=Lax / Path=/，无 Domain。不存 localStorage。
- 首次改密只允许 me / 改密 / 退出；角色与学校来自服务端账号。禁用、重置、改密撤销旧会话，提交前复核 credential_version，避免异步竞态。
- 单进程限流：IP 15 分钟最多 60 次登录尝试，IP+用户名最多 8 次连续窗口尝试（成功清组合计数）；账号改密 10 次、管理员变更 60 次；有界 10000 键。重启清空，不支持多实例共享限流。
- 不记录请求体、密码、token 或长期 IP。认证审计是独立表，不涉及物流事件。尚未实施审计/过期会话定期归档，需监测磁盘用量。
- UI 临时密码只在成功响应后组件内存显示，关闭/隐藏页面清除、5 分钟超时，不自动复制；丢失响应需再次重置，无法取回旧明文。
- 原有测试 71/71，新认证测试 21/21，全量 92/92；pnpm build 通过。没有改变原测试预期。
- 24 个本轮开始前记录的核心、原页面、原测试及 state.json 文件 SHA-256 核对一致。浏览器检查管理员清单、普通学校就绪页、退出、首次改密跳转及窄屏排版；窄屏 DOM 内容宽度与视口宽度均为 375px，无横向溢出。创建、重置、启停的实际写入由隔离接口测试覆盖，不冒充完整浏览器端交互验收。
- 浏览器改密提交涉及凭据变更，不由自动化代填；其实际改密流程由隔离 HTTP/服务测试覆盖。生产全链路验收、物流 actor 防伪端到端测试属于 Phase B，未执行且不宣称完成。

下一步只等待用户审查；不自动部署或进入 Phase B。
