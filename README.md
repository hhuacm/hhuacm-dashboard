# HHUACM Dashboard

HHUACM Dashboard 用于河海大学 ACM 队的日常训练和成员管理。

队员可以绑定 Codeforces、AtCoder、洛谷和牛客账号，按平台查看队内排名。所有成员的个人主页都对外公开，展示真实姓名、学号、邮箱、训练数据和获奖经历。

管理员可以维护成员资料、调整成员状态，并为队员编排训练题单。题目均选自洛谷，系统会根据每位队员在洛谷的过题记录自动统计进度。

## 本地开发

本地开发需要 Bun、Node.js（20.9 或更高版本）和 Turso CLI。Bun 版本见 [package.json](package.json) 中的 `packageManager` 字段。

### 首次配置

在仓库根目录安装依赖，为 Web 服务和刷新进程分别创建配置文件。

```bash
bun install
cp apps/web/.env.example apps/web/.env
cp apps/refresh-worker/.env.example apps/refresh-worker/.env
```

运行 `openssl rand -base64 48`，将生成的随机密钥填入 `apps/web/.env` 中的 `BETTER_AUTH_SECRET`。

两份配置默认都指向本地 libSQL 数据库（`http://127.0.0.1:8080`）。

### 启动服务

在一个终端启动本地数据库。

```bash
bun run db:local
```

数据库启动后，另开一个终端。首次运行项目或有新迁移时，先同步数据库。

```bash
bun run db:sync
```

接着启动 Web 服务和刷新进程。

```bash
bun run dev
```

启动后访问 <http://localhost:3001>。首次使用时可以直接[注册账号](http://localhost:3001/register)。

两个进程也可以分别用 `bun run dev:web` 和 `bun run dev:refresh-worker` 启动。

### 提交前验证

```bash
bun run verify
```

`verify` 依次执行以下三条命令。

| 命令 | 作用 |
| --- | --- |
| `bun run fix` | 用 Ultracite 自动修复代码 |
| `bun run check` | 检查数据库迁移文件、TypeScript 类型和代码风格 |
| `bun run test` | 运行全部测试 |

## 项目结构

项目使用 Bun 管理工作区和依赖，通过 Turborepo 运行开发、构建和类型检查任务。前端使用 Next.js、React、HeroUI V3 和 Tailwind CSS v4。

| 目录 | 职责 |
| --- | --- |
| [`apps/web`](apps/web) | 渲染页面，提供 tRPC 接口（`/trpc`）和认证接口（`/api/auth`） |
| [`apps/refresh-worker`](apps/refresh-worker) | 启动独立的刷新进程 |
| [`packages/api`](packages/api) | 定义 tRPC 路由，校验请求参数和访问权限 |
| [`packages/application`](packages/application) | 实现成员管理、排行榜和题单等业务逻辑，调度刷新任务并同步 OJ 数据 |
| [`packages/domain`](packages/domain) | 定义成员状态、OJ 平台及相关业务规则 |
| [`packages/db`](packages/db) | 用 Drizzle ORM 定义表结构，管理 libSQL 连接、迁移和测试数据库 |
| [`packages/auth`](packages/auth) | 配置 Better Auth，处理初始管理员授权 |
| [`packages/env`](packages/env) | 读取并校验环境变量 |

### OJ 数据如何更新

以[洛谷排行榜的查询逻辑](packages/application/src/services/rank/luogu.ts)为例，Web 服务从数据库读取缓存的过题数、AC 加权分等统计结果，页面无需等待洛谷响应。

如果某个账号的统计数据缺失或过期，Web 服务会把刷新请求写入 `refresh_request` 队列。刷新进程从队列中取出请求，向洛谷查询最新数据并写回数据库。

账号统计或获奖经历同步失败时，页面继续显示上次同步成功的结果，刷新进程会定期重试。

## 部署

Web 服务和刷新进程使用同一个 GHCR 镜像，由 Docker Compose 分别启动。每个数据库的刷新队列由一个 `refresh-worker` 实例处理。

站点默认将首个账号设为管理员。首次部署时，先注册这个账号，再对外开放站点。

Turso 数据库配置、反向代理和版本更新步骤见 [VPS 部署指南](docs/vps-deployment.md)。

## 相关文档

- [项目协作准则](AGENTS.md) — 架构取舍、信任边界与运行约束
- [界面设计准则](DESIGN.md) — 布局、配色、组件与交互规范
