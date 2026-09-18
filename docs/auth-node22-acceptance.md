# Ubuntu / Node 22 独立验收

范围：Phase A 用户名修复和验收工具。不修改物流核心，不进入 Phase B。不操作 PM2、Nginx、证书或在线环境变量。以下命令需要手动在对应终端逐段执行，任何一步报错即停止，把输出发回。

用户名现在先验证原始输入：3–64 位 ASCII，首位必须为字母或数字，其余允许字母、数字、`.`、`_`、`-`。拒绝任何空白、控制字符及 Unicode；验证成功后才转小写。未迁移或改写既有账号，合法大写登录仍映射到同一小写用户名。新增回归测试覆盖这些边界及共享 hasher 并发上限。scrypt 保持 N=131072 / r=8 / p=1 / maxmem=192 MiB，当前单服务实例共用一个并发上限为 2 的 hasher，非跨进程共享限额。

本地验证记录（Windows / Node 24.19.0）：认证 23/23、原有 71/71、pnpm build、临时副本中的三段 smoke 均通过。Ubuntu 专用 runner 在 Windows 上按预期拒绝执行并返回非零。临时 smoke 数据及测试压缩包已清理。上述结果不代表服务器 Node 22 已验收；服务器执行输出待用户回传。

## 基准和包内容

基准为已提交 GitHub 的 `64f36f3936b8d8084df276404fced15a6be5090c`，远程仓库 `https://github.com/linle1222/shanghai-highschool-postcard-tracker.git`。打包器通过 git show 提取该提交的白名单文件，不复制工作区 data、.env、node_modules、dist、Git 元数据或数据库。只叠加 service.mjs 用户名修复、auth.test.mjs 回归测试、三个验收脚本及本说明。manifest 记录基准、来源与每个文件 SHA-256；包 SHA-256 通过独立显示结果核对。不执行 git add/commit/push，也不发布源码到新位置。

服务器脚本核验 manifest，复制白名单源码到其新建的 /tmp/shhs-auth-accept-* 私有目录，所有安装、测试、构建、合成数据均在该目录。它只允许 Ubuntu + Node v22.23.2，输出实际 pnpm 版本。使用独立 pnpm store/config/cache，锁定依赖并禁用安装生命周期脚本；若安装或构建失败，不自动更新依赖或放开脚本。

需要服务器能够连接依赖注册表并有足够磁盘、内存。scrypt 并发两项至少约 256 MiB 加 Node/构建开销；与在线服务共享机器仍可能争用资源，建议低峰执行，内存紧张先停止，不在 root 下运行。隔离目录不是 OS 容器，不宣称能约束恶意源码；这里运行的是已核验的受控提交和明确 overlay。

## 1. Windows PowerShell 打包

在当前本地项目终端执行。每个原生命令之后均检查退出码：

```powershell
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'C:\Users\linle1222\Documents\ChatGPT\上海高中明信片互寄追踪系统（本地）'
git show --no-patch --format=fuller 64f36f3936b8d8084df276404fced15a6be5090c
if ($LASTEXITCODE -ne 0) { throw 'Missing baseline commit' }
# 确认远程分支中仍可见该提交；仅查询 GitHub，不修改本地仓库。
git ls-remote origin
if ($LASTEXITCODE -ne 0) { throw 'Cannot query GitHub; stop and check provenance' }
$qaUploadDir = Join-Path $env:TEMP ('shhs-auth-upload-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $qaUploadDir | Out-Null
$qaArchive = Join-Path $qaUploadDir 'auth-acceptance.tar.gz'
node scripts/pack-auth-acceptance.mjs $qaArchive
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed' }
$qaHash = (Get-FileHash -LiteralPath $qaArchive -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Host "Archive: $qaArchive"
Write-Host "SHA256: $qaHash"
```

打包器使用 Windows 自带 tar。请保留输出的 SHA256。远程分支若已推进，ls-remote 不等于祖先证明；需在 GitHub 确认上述完整提交仍是此次批准基准，不能自行更换基准。

## 2. SCP 上传

仍在同一 PowerShell 窗口执行。只替换第一行和 SSH 端口（默认 22），不填生产项目路径：

```powershell
$qaRemote = 'YOUR_USER@YOUR_SERVER'
$qaSshPort = 22
$qaRemoteDir = (ssh -p $qaSshPort $qaRemote 'umask 077; mktemp -d /tmp/shhs-auth-upload-XXXXXXXX').Trim()
if ($LASTEXITCODE -ne 0 -or $qaRemoteDir -notmatch '^/tmp/shhs-auth-upload-[A-Za-z0-9]+$') { throw 'Remote temp directory creation failed' }
scp -P $qaSshPort $qaArchive "${qaRemote}:${qaRemoteDir}/auth-acceptance.tar.gz"
if ($LASTEXITCODE -ne 0) { throw 'SCP upload failed' }
Write-Host "Ubuntu QA_UPLOAD=$qaRemoteDir"
Write-Host "Expected SHA256=$qaHash"
ssh -p $qaSshPort $qaRemote
```

没有自动删除上传包，便于核对或重跑。上传目录只含测试源码包，不含凭据。

## 3. Ubuntu 验收

将前两行替换成 Windows 输出的真实值。这个代码块在子 shell 中运行，不修改登录 shell 或生产进程环境。不要 cd 到线上项目，不执行 sudo、pm2、nginx、bootstrap-admin。

```bash
(
set -euo pipefail
QA_UPLOAD='/tmp/shhs-auth-upload-XXXXXXXX'
QA_SHA256='PASTE_THE_64_CHARACTER_SHA256'
[[ "$QA_UPLOAD" =~ ^/tmp/shhs-auth-upload-[A-Za-z0-9]+$ ]]
[[ "$QA_SHA256" =~ ^[0-9a-f]{64}$ ]]
test -d "$QA_UPLOAD"
test ! -L "$QA_UPLOAD"
cd -- "$QA_UPLOAD"
printf '%s  auth-acceptance.tar.gz\n' "$QA_SHA256" | sha256sum --check -
test ! -e source
mkdir -m 700 source
# 仅在校验与 Windows 原包一致后解包；不以 root 运行。
tar --no-same-owner --no-same-permissions -xzf auth-acceptance.tar.gz -C source
QA_NODE="$(command -v node)"
test -n "$QA_NODE"
env -i PATH="$PATH" LANG=C.UTF-8 "$QA_NODE" --version
env -i PATH="$PATH" LANG=C.UTF-8 "$QA_NODE" source/scripts/accept-auth-node22.mjs 2>&1 | tee acceptance.log
)
```

最后必须出现 `ACCEPTANCE PASS — STOP. Phase B has not started.` 且命令退出码为 0。失败输出会标明步骤和退出码；`pipefail` 防止 tee 掩盖失败。保留完整 acceptance.log；密码、Cookie、临时账号凭据不打印。不用截图替代文本日志。

脚本顺序：23 项认证测试 → 71 项原有测试 → pnpm build → 实际独立 auth service smoke。测试进程用受控环境启动，继承配置不包含生产 AUTH_*、NODE_OPTIONS、代理配置；不加载 .env。

## 合成数据与 Cookie 验证

Smoke 使用现有 engine.seed() 的真实 schema，保留版本、届次、区、学校、hubs 等结构，学校名称替换为合成验收学校，routes/events/attempts 置为空；调用既有 publicState() 验证。只从源码生成，不读取或复制任何生产 state.json。之后现有 serve-auth.mjs 只读取隔离副本的合成文件，结尾校验其未改变。

- HTTP 段：仅隔离子进程设置 NODE_ENV=development、AUTH_ALLOW_HTTP=true；回环随机端口，用开发 Cookie，明确断言无 Secure；验证页面、构建静态资源、管理员首次改密、创建合成学校账号、学校改密、权限拒绝及退出。
- 生产配置拒绝段：NODE_ENV=production，即使 AUTH_ALLOW_HTTP=true 仍必须拒绝 HTTP 配置启动。
- HTTPS 契约段：独立子进程设置 production + HTTPS origin + 明确回环代理 IP。测试客户端模拟可信单跳代理；断言 __Host- / Secure / HttpOnly / Path=/ / 无 Domain、错误 Origin 拒绝、缺少 HTTPS 代理头拒绝、退出。这里没有真实 TLS，也不更改 Nginx 或证书；Node fetch 手动传 Cookie 不代表浏览器会在 HTTP 下发送 Secure Cookie。不将契约测试冒称为生产浏览器全链路验收。

临时管理员仅由验收程序在新临时库内部生成，随机凭据只留内存，不创建真实管理员，不调用现有账号库。所有 SQLite API 仍只在 auth storage 层。

## 清理、失败与回传

正常、测试失败或 SIGINT/SIGTERM 时只结束本次创建的子进程/进程组，并在校验精确路径后清理本次 /tmp/shhs-auth-accept-*。不使用 pkill、killall 或针对线上目录的删除命令。SIGKILL/断电无法保证 finally 执行；不要用通配符清理，先根据日志核对该次目录及进程。

上传目录 source、压缩包及 acceptance.log 保留，便于审查。重跑前请重新创建上传目录，避免混用上次文件。只需将 acceptance.log 完整内容及打包 SHA256 发回；不要附生产 .env 或账号数据。

本地 Windows Node 24 测试不是 Ubuntu 验收。收到 Ubuntu 全部通过的输出后才汇报生产验收结论及 Phase B 方案；不自动实施。Phase B 必须覆盖旧写 endpoint 的匿名、失效 Session、未改密、跨校伪造 actor/school_id/origin_school 等绕过测试，并确认拒绝请求没有物流写入。
