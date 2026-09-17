# 学校工作台增量功能验收

## 边界

概览读取 `/api/state` 现有 schools、hubs、cycle、routes、events、projections。分类只存在展示层，不写回数据，不调用交接动作。

本届邮路维护按授权增加可选 Route 基础资料 `declaredCount`（非负整数；旧记录缺失显示“未申报”），复用 active 停用误登记。没有新增物流状态字段，不生成 Fact，不修改 Projection。新接口为 POST `/api/route-maintenance`，服务器校验当前届次及寄件学校归属；仍为模拟身份，不是真实认证系统。

## 文件

- 新增 src/SchoolWorkspace.jsx：概览、维护、原交接三个入口。
- 新增 src/SchoolDashboard.jsx、src/derive-school-dashboard.mjs：只读列表和纯派生函数。
- 新增 src/RouteMaintenance.jsx、lib/route-maintenance.mjs：登记表单及独立基础资料维护。
- 新增 src/school-dashboard.css：局部样式，复用现有绿色与细边框，不改原样式表。
- 修改 src/main.jsx：仅接入工作台容器。
- 修改 server.mjs：仅增加维护模块导入及新接口，既有接口行为不变。
- 新增 tests/school-dashboard.test.mjs、tests/route-maintenance.test.mjs。

## 展示映射

2026-09-12 信息架构调整：顶部增加全校摘要，原三种业务视角保留。分类按现有 Projection 每个批次单独执行，只有原有 conflict 标记进入“需关注”；没有进度不是异常。

| 视角 | 现有结果 | 展示分组 |
| --- | --- | --- |
| 寄出 | 没有完成节点 | 待发出，当前进度仍显示暂无已确认进度 |
| 寄出 | 仅首个发出或本区接收节点完成 | 已发往 / 已交本区分拣节点 |
| 寄出 | 后续中间节点完成 | 经转 / 运输中 |
| 收件 | 没有完成节点 | 暂无进度 |
| 收件 | 倒数第三节点完成 | 已到本区分拣环节 |
| 收件 | 倒数第二节点完成 | 已向本校发出 |
| 收件 | 其余中间进度 | 运输中 |
| 寄出 / 收件 | 最终节点完成 | 已到达 / 本校已接收 |
| 分拣 | 下一真实操作属于当前分拣身份，现有拓扑允许 | 待本校处理（含接收确认）、待跨区发出、待向本区学校发出 |
| 分拣 | 尚未轮到本校、已交出或已完成 | 不进入分拣工作列表；仍可从全校摘要查看 |
| 全部 | 已有明确 conflict 标记 | 需关注 |
| 全部 | 没有可用 Projection | 暂无进度，不产生待办 |

待办仅取现有 Projection 中第一个尚未完成且不是自动折叠的真实操作；复用未修改的 transferChoices、foldedIndices 只读结果确认节点角色，不调用 project、apply 或任何交接 API。除原有同实体折叠外，前序未完成时不跳到本校后续节点；已推断完成的节点不当作必需补录。接收待办仍须核对实物，不表示实物已经到达。起寄登记可以提示合法的首次发出待办，但绝不展示为已发出。

摘要按 Route 去重，多批次依次优先归入需关注、待本校处理、流转中；全部批次完成才计已完成，未开始的批次保留暂无进度。第五项保留需关注，因为系统已有 conflict 判定；暂无进度另设独立查看入口，不混入运输或异常。停用登记仅计总数，单列停用数量，不计待办。摘要点击展开相关邮路各批次，三个视角的固定分类也保留零计数筛选。

原准确节点标签、批次、依据时间、推断提示及查看邮路均保留。本次没有重新计算或修改任何 Projection。

## 验证结果

- 原有测试 44 / 44 通过，原测试文件未修改。
- Dashboard 测试 21 / 21 通过：原有展示覆盖加下一真实角色、去重、跨批次汇总、无进度非异常、失效身份、待办与原引擎候选资格交叉校验等。
- 维护测试 6 / 6 通过：新增、张数、越权、停用及历史保留、重复和物理删除拒绝、过期编辑检测。
- 总计 71 / 71 通过。
- pnpm build 通过。当前 pnpm 默认自动安装检查先因无交互终端中止；本次命令将 verify_deps_before_run 设为 warn 后构建成功，未重装依赖或修改依赖配置，依赖同步提示仍存在。
- 浏览器验证普通学校无分拣区域，分拣身份有分拣区域；筛选数量、维护表单、旧交接入口正常；桌面及 390px 手机视图已检查，手机维护页无横向溢出。
- 浏览器未提交测试登记，以免污染现有活动数据；写操作由独立测试数据验证。

本轮浏览器额外验证：中国中学 5 条相关邮路中只有 3 条待下发，2 条暂无进度不进入分拣待办；杨浦高级中学 4 条在途、0 条待办，1 条暂无进度。摘要展开数量、零计数过滤、普通身份无分拣区域、手机无横向溢出均通过，未观察到浏览器错误。

视觉检查沿用已批准的旧概览作为样式参考（本轮不生成新概念图）。已通过 Browser/IAB 截图和 view_image 对照：白底深绿、原字体及层级、细边框列表、既有导航、信息字段均保留；顶部摘要和固定分类文案是本次授权变化，无新增图片、渐变、动画或营销卡片。桌面 1066px 与手机 390px 检查通过；临时对照图片验收后清理。

本轮仅修改 src/SchoolDashboard.jsx、src/derive-school-dashboard.mjs、src/school-dashboard.css、tests/school-dashboard.test.mjs 和本说明。server.mjs、全部 lib 文件、数据文件、邮路维护及原交接组件均未改动。

## 冻结校验

开发前后 SHA-256 一致：lib/engine.mjs、lib/logistics.mjs、lib/reference-data.mjs、src/Workbench.jsx、src/workbench-options.mjs、src/style.css、原有五个测试文件、data/state.json。

没有修改 Fact / Projection / inference / folding / 批量快照 / 补寄 / 撤销的语义。没有新增 dashboardStatus、workbenchStatus、route.status。唯一新增持久化字段是获授权的申报张数元数据；现有数据文件本次未写入。未发现需要修改追踪核心才能完成这两个入口的阻塞。
