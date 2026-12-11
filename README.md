# 漫拍档 · Man Pai Dang

> 漫展摄影 / 妆娘 / Coser 的档期与预约管理微信小程序

服务方（摄影师、妆娘）创建场次、生成开单码、配置套餐与预约须知；Coser 扫码预约、回答必填问题、下单并支付定金 / 尾款。档期、订单、收入在一个小程序里闭环。

---

## 目录

- [功能概览](#功能概览)
- [界面预览](#界面预览)
- [技术栈](#技术栈)
- [目录结构](#目录结构)
- [快速开始](#快速开始)
- [数据模型](#数据模型)
- [权限与数据隔离](#权限与数据隔离)
- [业务规则](#业务规则)
- [常见问题](#常见问题)
- [已知限制](#已知限制)

---

## 功能概览

| 角色 | 能做什么 |
| --- | --- |
| 摄影师 | 创建多天场次、生成 6 位开单码、配置套餐（类型 / 张数 / 价格）、设置预约须知与自定义问题、查看排期与订单、确认定金 / 尾款、查看收入统计 |
| 妆娘 | 同上，与摄影师数据完全隔离；不设「张数」维度，需求通过自定义问题收集 |
| Coser（客人） | 输入开单码或扫码进入预约、选择套餐与张数、填写必填问题、同意须知后下单、查看自己的订单 |

核心能力：

- **多身份隔离**：同一微信账号可切换摄影师 / 妆娘 / Coser，服务方之间的场次、套餐、订单互不可见
- **开单码预约**：6 位码（去除 `0/O/1/I` 等易混字符），扫码或手输进入
- **多天档期**：一个场次可覆盖多天，按 DAY 分组展示，逐日剩余名额实时计算
- **须知 + 自定义问题**：支持图片须知、必填 / 选填问题，必填未答无法提交
- **订单与收入**：定金 / 尾款流转、取消退款、收入口径统一，已取消且收入为 0 的订单可由服务方左滑删除
- **无感登录**：启动即静默换取微信身份，无需点登录按钮

---

## 界面预览

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/01-身份选择.png" width="220" alt="身份选择"><br/><sub><b>01</b> 身份选择</sub></td>
    <td align="center"><img src="docs/screenshots/02-创建场次.png" width="220" alt="创建场次"><br/><sub><b>02</b> 创建场次</sub></td>
    <td align="center"><img src="docs/screenshots/03-首页.png" width="220" alt="首页"><br/><sub><b>03</b> 首页 / 场次列表</sub></td>
    <td align="center"><img src="docs/screenshots/04-套餐管理.png" width="220" alt="套餐管理"><br/><sub><b>04</b> 套餐管理</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/05-须知问题定金.png" width="220" alt="须知与问题"><br/><sub><b>05</b> 须知 / 问题 / 定金</sub></td>
    <td align="center"><img src="docs/screenshots/06-场次排期.png" width="220" alt="场次排期"><br/><sub><b>06</b> 场次排期</sub></td>
    <td align="center"><img src="docs/screenshots/07-订单详情.png" width="220" alt="订单详情"><br/><sub><b>07</b> 订单详情</sub></td>
    <td align="center"><img src="docs/screenshots/08-订单收入.png" width="220" alt="订单收入"><br/><sub><b>08</b> 订单与收入</sub></td>
  </tr>
</table>

截图内场次名、开单码、CN、价格均为**演示数据**。

高保真交互原型：打开 [`prototype/index.html`](prototype/index.html) 可交互体验全部页面；原版界面对照截图位于 [`prototype/screenshots/`](prototype/screenshots/)。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| 客户端 | 微信小程序原生（WXML / WXSS / JavaScript，无第三方框架） |
| 后端 | WorkBuddy Cloud Service（Serverless BaaS，托管 PostgreSQL） |
| 数据访问 | `@tencent-ai/workbuddy-cloud-sdk`（`/miniprogram` 子路径） |
| 权限 | 数据库行级安全策略（RLS） + 服务端 `auth.uid()` |
| 构建 | 微信开发者工具「构建 npm」 |

---

## 目录结构

```text
comic-photo-miniapp/
├── app.js                      # 应用入口：无感登录、身份与首页路由
├── app.json                    # 页面注册、自定义导航栏、懒加载
├── app.wxss                    # 全局样式（设计变量、通用组件样式）
├── project.config.json         # 微信开发者工具项目配置
├── package.json                # 云 SDK 依赖
├── sitemap.json                # 搜索索引规则
├── .wbapp_xxx.privacy.json     # 小程序隐私协议声明（发布用）
│
├── pages/
│   ├── app/                    # 主工作台：场次 / 套餐 / 须知 / 问题 / 订单 / 收入
│   ├── role/                   # 身份选择
│   ├── login/                  # 登录兜底页
│   ├── photo-home/             # 服务方首页
│   ├── photo-events/           # 场次列表
│   ├── photo-event-edit/       # 创建 / 编辑场次
│   ├── photo-packages/         # 套餐管理
│   ├── photo-notice/           # 预约须知
│   ├── photo-questions/        # 自定义问题
│   ├── photo-orders/           # 服务方订单
│   ├── profile/                # 个人资料
│   ├── customer-home/          # 客人首页
│   ├── book/                   # 开单码预约
│   ├── book-result/            # 预约结果
│   ├── customer-orders/        # 客人订单
│   └── notice-view/            # 须知详情（含图片）
│
├── components/
│   ├── tab-bar/                # 自定义底部导航
│   └── top-bar/                # 自定义顶部导航
│
├── utils/
│   ├── cloud.js                # 云客户端初始化（endpoint / publishableKey）
│   ├── auth.js                 # 会话、微信静默登录、页面守卫
│   ├── store.js                # 数据表访问封装、订单状态、开单码生成
│   ├── app-cloud.js            # 业务层：场次 / 套餐 / 须知 / 订单的编解码
│   ├── schedule-export.js      # 排期导出
│   └── workbuddy-*.js          # SDK 诊断与数据访问辅助
│
└── docs/
    └── screenshots/            # README 使用的界面截图
```

---

## 快速开始

### 1. 环境要求

- 微信开发者工具（稳定版即可）
- Node.js ≥ 18（仅用于安装依赖）
- 一个微信小程序 AppID（[微信公众平台](https://mp.weixin.qq.com) 注册，个人主体可用）

### 2. 获取代码

```bash
git clone <your-repo-url> comic-photo-miniapp
cd comic-photo-miniapp
```

### 3. 安装依赖

```bash
npm install
```

> `node_modules` 未提交到仓库，必须先执行这一步，否则导入后会报模块找不到。

### 4. 导入微信开发者工具

1. 打开微信开发者工具 → 「导入项目」
2. 目录选择本仓库根目录（含 `app.json` 的那一层）
3. AppID 填你自己的小程序 AppID（见下一步）
4. 项目名称可自定义

### 5. 替换 AppID

仓库里的 `project.config.json` 默认是 `"appid": "touristappid"`（游客模式，**不能真机调试、不能上传、不能使用云服务**）。把它改成你自己的 AppID：

```json
{
  "appid": "wx1234567890abcdef",
  "projectname": "man-paidang"
}
```

### 6. 构建 npm

云 SDK 通过 npm 引入，导入项目后必须构建一次：

> 开发者工具菜单 → **工具 → 构建 npm**

构建成功后会生成 `miniprogram_npm/` 目录（已在 `.gitignore` 中忽略，无需提交）。

### 7. 配置云服务（重要，否则登录与数据不可用）

本项目的数据与登录依赖 WorkBuddy 云服务。仓库中 [`utils/cloud.js`](utils/cloud.js) 里的配置**属于原作者的应用**，直接运行只能看到界面，登录与读写数据会失败。

要完整跑通，请：

1. 在 WorkBuddy 中为自己的应用开通云服务，拿到 `publicConfig`
2. 用返回的值替换 `utils/cloud.js` 中的三个字段：

```js
const cloud = createMiniProgramWorkBuddyCloud({
    endpoint: publicConfig.endpoint,              // 替换为你的 endpoint
    publishableKey: publicConfig.publishableKey,  // 替换为你的 publishableKey
    workBuddyOAuthClientId: publicConfig.workBuddyOAuthClientId,
    wx: createDiagnosticWx(wx),
})
```

3. 按 [数据模型](#数据模型) 在自己的云环境中建好 6 张表，并开启 RLS

> `endpoint` 必须来自 `publicConfig`，不要手写或用测试域名，否则请求会被服务端按来源拒绝。

---

## 数据模型

云端共 6 张表：

| 表 | 用途 | 主要字段 |
| --- | --- | --- |
| `profiles` | 账号档案 | `id` `user_id` `role` `nickname` `cn` `created_at` |
| `events` | 场次 | `id` `owner_id` `name` `event_date` `code` `slots` `remark` `created_at` |
| `packages` | 套餐 | `id` `owner_id` `name` `price` `description` `created_at` |
| `notices` | 预约须知 | `id` `owner_id` `content` `images` `updated_at` |
| `questions` | 自定义问题 | `id` `owner_id` `label` `kind` `options` `required` `enabled` `sort_order` `created_at` |
| `orders` | 订单 | `id` `cn` `character_name` `event_id` `event_name` `slot` `code` `package_id` `package_name` `package_price` `shoot_type` `total` `deposit` `status` `remark` `agreed` `answers` `coser_id` `photographer_id` `created_at` |

说明：

- `events.slots` 为 JSON 字段，承载多天档期、每日时段、身份标记等扩展信息（`_v` 字段做版本兼容）
- `notices.content` 为 JSON，承载须知正文、定金规则、问题列表等配置
- `orders.remark` 为 JSON，承载实收金额、退款标记等收入口径数据
- `owner_id` / `coser_id` / `photographer_id` 由客户端提交的业务字段；**真实归属由服务端 `auth.uid()` 与 RLS 判定**，客户端不得伪造

---

## 权限与数据隔离

- 所有业务表启用 **RLS**，默认拒绝，按登录用户身份放行
- 服务方：只能读写 `owner_id = auth.uid()` 的数据
- 客人：只能读取自己 `coser_id = auth.uid()` 的订单，不能读他人订单
- 删除策略单独收紧：仅「本人订单 + 已取消 + 收入为 0」才允许服务方删除；Coser 可删除自己已取消的订单
- 收入校验在数据库侧完成（`remark` 中的实收与退款），不依赖前端判断

---

## 业务规则

**订单状态**

| 状态 | 含义 |
| --- | --- |
| `pending` | 待确认 |
| `deposit_paid` | 已交定金 |
| `completed` | 已完成 |
| `cancelled` | 已取消 |

**收入口径**

| 状态 | 计入收入 |
| --- | --- |
| 待确认 | 0 |
| 已交定金 | 定金金额 |
| 已完成 | 订单总额 |
| 已取消 | 实收金额 − 退款金额（≥ 0） |

**预约校验**

- 套餐为必填，未选择不允许提交
- 摄影师场次若配置了张数选项，张数必选
- 自定义问题中标记为必填的，未作答不允许提交
- 必须勾选同意预约须知

---

## 常见问题

**打开后报 `module not found` / 白屏**

未构建 npm。执行「工具 → 构建 npm」，确认生成了 `miniprogram_npm/`。

**能进界面，但登录失败或数据一直加载**

`utils/cloud.js` 用的还是原作者的云配置。按 [第 7 步](#7-配置云服务重要否则登录与数据不可用) 换成你自己的 `publicConfig`。

**上传时提示代码包超过 2MB**

检查是否把截图、原型等素材放进了项目目录。仓库已通过 `project.config.json` 的 `packOptions.ignore` 排除 `docs/`、`PROTOTYPE.html`、`README.md`；自己新增素材时记得一并排除。

**改了代码，线上没变化**

小程序不会自动同步，需要在发布面板重新发布 / 在开发者工具重新上传。

**切了身份，看到别人的数据**

检查 RLS 是否建全，以及 `owner_id` 是否由服务端写入（客户端不应提交归属字段）。

---

## 已知限制

- 依赖 WorkBuddy 云服务，**不能脱离该后端独立运行**；迁移到其他后端需要重写 `utils/store.js` 与 `utils/cloud.js`
- `project.config.json` 中 AppID 为 `touristappid`，需自行替换
- 云端表结构与 RLS 策略需在对应云环境中手动创建，仓库不包含建表脚本
- 截图与原型中的名称、价格、开单码均为演示数据，非真实业务数据

---

## 许可

本仓库未附带开源许可证。如需公开复用，请自行补充 `LICENSE` 文件并明确授权范围。

