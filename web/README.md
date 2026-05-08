# LLM Wiki Web

Next.js 16 前端服务，提供 LLM Wiki 的 Web 界面和 API。

## 目录结构

```
web/
├── app/                        # App Router
│   ├── page.tsx                # 概览 Dashboard
│   ├── layout.tsx              # 根布局
│   ├── chat/page.tsx           # 对话查询
│   ├── wiki/page.tsx           # Wiki 列表浏览
│   ├── wiki/[...slug]/page.tsx # Wiki 详情 + 编辑
│   ├── sources/page.tsx        # 资料管理
│   ├── tags/page.tsx           # 标签本体管理
│   ├── graph/page.tsx          # 知识图谱可视化
│   ├── settings/page.tsx       # LLM 配置 + 访问控制
│   └── api/                    # API Routes
│       ├── llm/chat/route.ts         # LLM 驱动检索 + 流式回答
│       ├── ingest/route.ts           # 资料 Ingest（生成 wiki 页面）
│       ├── wiki/route.ts             # Wiki CRUD
│       ├── sources/route.ts          # 资料上传/删除
│       ├── tags/route.ts             # Tag 本体 CRUD + Review + Reorganize
│       ├── tags/batch-retag/route.ts # 批量补全历史文档标签
│       ├── tags/repair/route.ts      # 批量修复标签规范化
│       ├── lint/route.ts             # wiki 健康检查
│       ├── chat/history/route.ts     # 对话历史持久化
│       ├── config/route.ts           # 配置读写 + 连接测试
│       └── assets/[...path]/route.ts # 图片/附件代理
├── lib/                        # 服务端工具
│   ├── llm.ts                  # LLM 客户端（OpenAI / Anthropic 格式）
│   ├── fs-utils.ts             # Wiki 文件读写、索引更新
│   ├── tags.ts                 # Tag 本体管理（tags.yml 解析/写入）
│   ├── tag-display.ts          # 共享 tag 中文显示名映射
│   └── config.ts               # 配置读写（加密存储）
├── components/                 # UI 组件（shadcn/ui + 自定义）
│   └── wiki-graph.tsx          # 知识图谱（react-force-graph）
└── types/index.ts              # TypeScript 类型定义
```

## 开发

```bash
npm install
npm run dev
```

访问 http://localhost:3000

## 核心功能说明

### LLM 驱动检索（Chat API）

不同于关键词匹配的 RAG，Chat API 采用 LLM 驱动检索：

1. 读取 `wiki/index.md` 作为目录
2. 调用 LLM 选择相关页面（最多 6 个）
3. 读取选中页面的完整内容
4. 构造 system prompt，要求 LLM 使用 `[[slug|Title]]` 格式引用
5. 流式返回答案 + citation 标注

前端通过 `processMessageContent` 做三重处理：
- **strip 伪造链接**：检测 LLM 把不相关文本套在已知 slug 上的情况（如 `[[entity-cal-newport|Fei-Fei Li]]`），基于 text/title 相似度校验
- **auto-link 裸 slug**：将正文中出现的已知 wiki slug 自动包装为链接
- **补全 title**：将 `[[slug]]` 转换为 `[title](/wiki/slug)`

### Ingest 流程

1. 读取原始资料
2. 调用 LLM 分析，生成 source/entity/concept 页面内容
3. 对已有页面进行 LLM 驱动的合并（`batchMergeWithLLM`），避免重复创建
4. 自动标准化标签（`normalizeTags`）
5. 更新 `wiki/index.md` 和 `wiki/log.md`

### Tag 本体

`tags.yml` 定义了层级化的 tag 体系：

```yaml
domains:
  technology:
    display: '科技'
    color: blue

tags:
  - canonical: artificial-intelligence
    display: '人工智能'
    aliases: ['AI', 'ai', '人工智能']
    domain: technology
    level: 1
  - canonical: large-language-model
    display: '大语言模型'
    aliases: ['LLM', 'llm', '大模型']
    domain: technology
    parent: artificial-intelligence
    level: 2
```

Tags 页面提供：浏览、审核候选、一致性检查、智能重组（LLM 分析建议）、批量补全、历史版本回退。

### 文件系统持久化

所有数据通过文件系统读写，API 直接操作 `data/` 目录下的 Markdown 文件：

- `listWikiPages()` — 扫描 `data/wiki/` 目录
- `readWikiPage(slug)` — 读取单个文件，解析 frontmatter + content
- `writeWikiPage(slug, data)` — 写入文件，自动更新 frontmatter
- `updateWikiIndex()` — 基于所有页面重新生成 `index.md`

## 技术栈

- Next.js 16 App Router
- React 19 + TypeScript
- Tailwind CSS + shadcn/ui
- gray-matter（frontmatter 解析）
- react-force-graph（知识图谱可视化）
