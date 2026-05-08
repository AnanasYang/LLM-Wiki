/**
 * Shared tag display name mapping.
 * Used by both frontend wiki pages and backend review/lint.
 * Keep in sync with tags.yml canonical names.
 */
export const tagDisplayMap: Record<string, string> = {
  "artificial-intelligence": "人工智能",
  "large-language-model": "大语言模型",
  "retrieval-augmented-generation": "检索增强生成",
  "agent-system": "智能体系统",
  "knowledge-compilation": "知识编译",
  "software-engineering": "软件工程",
  "context-engineering": "上下文工程",
  "harness-engineering": "Harness工程",
  "open-source": "开源",
  "knowledge-management": "知识管理",
  "knowledge-base": "知识库",
  memex: "Memex",
  "note-taking": "笔记方法",
  "idea-file": "Idea File",
  "ai-engineering": "AI工程",
  "ai-team-practice": "AI团队实践",
  "production-llm": "生产级LLM",
  people: "人物",
  researcher: "研究者",
  developer: "开发者",
  "machine-learning": "机器学习",
  neuroscience: "神经科学",
  attention: "注意力机制",
  psychology: "心理学",
  productivity: "生产力",
  cognition: "认知科学",
  focus: "专注力",
  education: "教育",
  author: "作家",
  educator: "教育家",
  "ai-researcher": "AI研究者",
};

export function tagDisplayName(tag: string): string {
  return tagDisplayMap[tag] || tag.replace(/-/g, " ");
}
