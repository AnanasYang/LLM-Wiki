# LLM Wiki

基于 [Karpathy 的 LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) 模式构建的知识管理系统。

核心思想：**知识应该被编译和持久化，而不是每次提问临时检索**。LLM 负责将原始资料转化为结构化的 wiki，人负责审阅、提问和归档。

---

## 架构

```
PersonalDev/
├── data/                       # 数据目录（Obsidian Vault 可直接挂载）
│   ├── raw/                    # 原始资料（immutable，LLM 只读）
│   │   └── assets/             # 本地化图片、附件
│   ├── wiki/                   # LLM 生成的知识页面
│   │   ├── index.md            # 内容索引（自动维护）
│   │   └── log.md              # 操作日志（自动维护）
│   ├── tags.yml                # Tag 本体（层级、别名、Domain）
│   ├── ingest-status.json      # Ingest 任务状态（持久化）
│   ├── CLAUDE.md               # Wiki Schema 规则
│   └── .llm-wiki-config.json   # LLM API 配置（加密存储）
│
└── web/                        # Next.js 16 Web 服务
    ├── app/                    # App Router（页面 + API Routes）
    ├── lib/                    # 工具函数、LLM 客户端、Tag 管理
    └── components/             # UI 组件（shadcn/ui + base-ui）
```

---

## 功能

### 资料与知识生产

- **资料上传** — 拖拽 Markdown/纯文本到 Sources 页，自动识别处理状态（暂不支持 PDF）
- **资料阅读** — 在 Sources 页直接查看 Markdown 原文，支持一键将外部图片本地化到 `raw/assets/`
- **Ingest** — LLM 两阶段（Plan → 并行 Generate）自动生成 wiki 页面：
  - `source-*`：资料导读页（资料概述 + 内容结构 + 概念索引 + 方法论提炼）
  - `entity-*`：人物、组织、产品等实体
  - `concept-*`：理论、方法、模式等抽象概念
  - `synthesis-*`：跨资料通用方法论（LLM 自主判断，非硬凑）
  - 自动更新索引、日志、标签
- **笔记创建** — 手动创建 `note-*` 页面，支持 `[[页面名称]]` 语法建立链接
- **链接质量** — Ingest 生成时提供可用链接清单，写入后自动清理指向不存在页面的链接

### 知识消费

- **Wiki 浏览** — 按类型浏览，全文搜索，标签过滤
- **Wiki 详情** — Markdown 渲染 + 元数据侧边栏 + 出链/入链 + 在线编辑 + 中文 slug 支持
- **对话查询** — 向知识库提问，LLM 综合 wiki 内容回答，带引用标注
- **知识图谱** — 力导向图可视化页面链接关系，物理引擎持续运行，空格键居中，支持拖拽交互

### 标签与质量管理

- **Tag 本体** — 层级结构（L1/L2/L3），别名映射，Domain 分组
- **一致性检查** — 扫描未纳入本体的标签、显示名缺失
- **批量补全** — 为历史文档自动推断并补全标签
- **Lint** — wiki 健康检查（计划中的功能）

### 集成与配置

- **LLM 配置** — 支持 OpenAI-compatible / Anthropic-compatible（DeepSeek、Kimi、SiliconFlow 等）
- **访问控制** — 可选密码保护
- **Obsidian 集成** — `data/` 目录可直接作为 Obsidian Vault 打开

---

## 快速开始

### Docker 部署（推荐）

```bash
# 构建并启动
docker compose up --build -d

# 访问 http://localhost:3000

# 查看日志
docker compose logs -f

# 停止
docker compose down
```

数据通过 Docker volume `llm-wiki-data:/data` 持久化，升级镜像时数据不会丢失。

首次使用：
1. 进入 **Settings** 配置 LLM API
2. 进入 **Sources** 上传 Markdown 资料
3. 点击 **处理**，LLM 自动生成 wiki（页面可刷新，后台任务不中断）
4. 进入 **Wiki** 浏览生成的知识页面
5. 进入 **Chat** 向知识库提问

### 本地开发

```bash
cd web
npm install
npm run dev
```

---

## 页面类型

| 类型 | 说明 | 创建方式 |
|------|------|----------|
| `source` | 资料导读页（概述+结构+索引+提炼） | Ingest 自动生成 |
| `entity` | 人、组织、产品等具体事物 | Ingest 自动生成 |
| `concept` | 理论、方法、模式等抽象概念 | Ingest 自动生成 |
| `synthesis` | 跨资料通用方法论（可选） | Ingest 自动生成（LLM 判断） |
| `note` | 用户笔记、想法、草稿 | 手动创建 |
| `index` | 自动维护的内容索引 | 系统生成 |
| `log` | 操作时间线 | 系统生成 |

---

## 技术栈

- **Next.js 16** App Router
- **React 19** + TypeScript
- **Tailwind CSS v4** + shadcn/ui / base-ui
- **gray-matter** — frontmatter 解析
- **react-force-graph-2d** — 知识图谱可视化
- **Docker** — 容器化部署

---

## 数据安全

- 所有数据以 Markdown 文件形式存储在 `data/` 目录，不依赖数据库
- API Key 使用 AES-256-GCM 加密存储
- 适合本地部署和小范围分享场景
