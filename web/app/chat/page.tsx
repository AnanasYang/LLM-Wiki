"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import {
  Send,
  Loader2,
  BookOpen,
  Save,
  Bot,
  User,
  Plus,
  Trash2,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
} from "lucide-react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChatMessage } from "@/types";

interface ConversationMeta {
  id: string;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

function autoLinkSlugs(
  content: string,
  slugMap: Record<string, { title: string }>
): string {
  const slugs = Object.keys(slugMap).sort((a, b) => b.length - a.length);

  // Protect code blocks, inline code, markdown links, wiki links
  const protectedPattern = /(```[\s\S]*?```|`[^`]+`|\[[^\]]*\]\([^)]*\)|\[\[[^\]]*\]\])/g;

  let result = "";
  let lastIndex = 0;
  let match;

  while ((match = protectedPattern.exec(content)) !== null) {
    let segment = content.slice(lastIndex, match.index);
    for (const slug of slugs) {
      const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(
        `(^|[^a-zA-Z0-9_\\-/.])${escaped}([^a-zA-Z0-9_\\-/.]|$)`,
        "g"
      );
      segment = segment.replace(regex, (m, before, after) => {
        return `${before}[[${slug}|${slugMap[slug].title}]]${after}`;
      });
    }
    result += segment + match[0];
    lastIndex = match.index + match[0].length;
    protectedPattern.lastIndex = lastIndex;
  }

  let segment = content.slice(lastIndex);
  for (const slug of slugs) {
    const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(
      `(^|[^a-zA-Z0-9_\\-/.])${escaped}([^a-zA-Z0-9_\\-/.]|$)`,
      "g"
    );
    segment = segment.replace(regex, (m, before, after) => {
      return `${before}[[${slug}|${slugMap[slug].title}]]${after}`;
    });
  }
  result += segment;

  return result;
}

function isLinkLegitimate(
  slug: string,
  text: string,
  slugMap: Record<string, { title: string }>
): boolean {
  const info = slugMap[slug];
  if (!info) return false;

  const normalizedText = text.toLowerCase().replace(/[^a-z0-9一-龥]/g, "");
  const normalizedTitle = info.title.toLowerCase().replace(/[^a-z0-9一-龥]/g, "");
  const normalizedSlug = slug.replace(/^[^-]+-/, "").toLowerCase().replace(/[^a-z0-9一-龥]/g, "");

  // Direct containment
  if (normalizedText.includes(normalizedTitle) || normalizedTitle.includes(normalizedText))
    return true;
  if (normalizedText.includes(normalizedSlug) || normalizedSlug.includes(normalizedText))
    return true;

  // Word-level overlap with title
  const textWords = text.toLowerCase().split(/[\s\-]+/).filter((w) => w.length > 2);
  const titleWords = info.title.toLowerCase().split(/[\s\-]+/).filter((w) => w.length > 2);
  for (const w of textWords) {
    if (titleWords.some((tw) => tw === w || tw.includes(w) || w.includes(tw))) return true;
  }

  return false;
}

function processMessageContent(
  content: string,
  slugMap?: Record<string, { title: string }>
): string {
  let processed = content;

  // Step 0: strip wiki links to unknown or mismatched slugs (LLM hallucination guard)
  if (slugMap) {
    const knownSlugs = new Set(Object.keys(slugMap));
    // [[slug|Text]]: strip if slug unknown OR text doesn't match slug's title
    processed = processed.replace(
      /\[\[([^|\]]+)\|([^|\]]+)\]\]/g,
      (match, slug, text) =>
        knownSlugs.has(slug) && isLinkLegitimate(slug, text, slugMap) ? match : text
    );
    // [[slug]]: strip if slug unknown; keep as plain text if known (will be handled in Step 3)
    processed = processed.replace(
      /\[\[([^|\]]+)\]\]/g,
      (match, slug) => (knownSlugs.has(slug) ? match : slug)
    );
  }

  // Step 1: auto-link bare slugs that are known wiki pages
  processed = slugMap ? autoLinkSlugs(processed, slugMap) : processed;

  // Step 2: convert [[slug|title]] -> [title](/wiki/slug)
  processed = processed.replace(
    /\[\[([^|\]]+)\|([^|\]]+)\]\]/g,
    "[$2](/wiki/$1)"
  );

  // Step 3: convert [[slug]] -> [title](/wiki/slug) using known titles
  processed = processed.replace(
    /\[\[([^|\]]+)\]\]/g,
    (match, slug) => {
      const title = slugMap?.[slug]?.title || slug;
      return `[${title}](/wiki/${slug})`;
    }
  );

  return processed;
}

export default function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [useWiki, setUseWiki] = useState(true);
  const [convId, setConvId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationMeta[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [wikiPageMap, setWikiPageMap] = useState<
    Record<string, { title: string; type?: string }>
  >({});
  const [allWikiMap, setAllWikiMap] = useState<
    Record<string, { title: string; type?: string }>
  >({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  // Load conversation list on mount
  useEffect(() => {
    loadConversations();
  }, []);

  // Load all wiki pages for link resolution
  useEffect(() => {
    fetch("/api/wiki")
      .then((r) => r.json())
      .then((data) => {
        const map: Record<string, { title: string; type?: string }> = {};
        for (const p of data.pages || []) {
          map[p.slug] = { title: p.title, type: p.type };
        }
        setAllWikiMap(map);
      })
      .catch(() => {});
  }, []);

  // Auto-save conversation after assistant response completes
  useEffect(() => {
    if (
      messages.length > 0 &&
      messages[messages.length - 1].role === "assistant" &&
      messages[messages.length - 1].content &&
      !loading
    ) {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = setTimeout(() => {
        saveCurrentConversation(messages);
      }, 1500);
    }
    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, [messages, loading]);

  const saveCurrentConversation = useCallback(
    async (msgs: ChatMessage[]) => {
      if (msgs.length === 0) return;
      try {
        const res = await fetch("/api/chat/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: convId, messages: msgs }),
        });
        const data = await res.json();
        if (data.conversation && !convId) {
          setConvId(data.conversation.id);
        }
        loadConversations();
      } catch (err) {
        console.error("Auto-save failed:", err);
      }
    },
    [convId]
  );

  async function loadConversations() {
    try {
      const res = await fetch("/api/chat/history");
      const data = await res.json();
      setConversations(data.conversations || []);
    } catch (err) {
      console.error("Failed to load conversations:", err);
    }
  }

  async function loadConversation(id: string) {
    try {
      const res = await fetch(`/api/chat/history?id=${id}`);
      const data = await res.json();
      if (data.conversation) {
        setConvId(data.conversation.id);
        setMessages(data.conversation.messages || []);
      }
    } catch (err) {
      toast.error("加载对话失败");
    }
  }

  function newConversation() {
    setConvId(null);
    setMessages([]);
    setInput("");
  }

  async function deleteConversation(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm("确定删除此对话？")) return;
    try {
      await fetch(`/api/chat/history?id=${id}`, { method: "DELETE" });
      if (convId === id) {
        newConversation();
      }
      loadConversations();
    } catch (err) {
      toast.error("删除失败");
    }
  }

  async function sendMessage() {
    if (!input.trim() || loading) return;

    const userMsg: ChatMessage = { role: "user", content: input.trim() };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    const assistantMsg: ChatMessage = { role: "assistant", content: "" };
    setMessages((prev) => [...prev, assistantMsg]);

    try {
      const res = await fetch("/api/llm/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...messages, userMsg],
          useWiki,
        }),
      });

      const reader = res.body?.getReader();
      if (!reader) throw new Error("No response body");

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const dataLine = line.trim();
          if (!dataLine.startsWith("data: ")) continue;

          const data = dataLine.slice(6);
          if (data === "[DONE]") continue;

          try {
            const parsed = JSON.parse(data);
            if (parsed.citations) {
              const newMap: Record<string, { title: string; type?: string }> = {};
              for (const c of parsed.citations) {
                if (typeof c === "object" && c.slug) {
                  newMap[c.slug] = {
                    title: c.title || c.slug,
                    type: c.type,
                  };
                }
              }
              setWikiPageMap(newMap);
              setMessages((prev) => {
                const updated = [...prev];
                updated[updated.length - 1] = {
                  ...updated[updated.length - 1],
                  citations: parsed.citations,
                };
                return updated;
              });
            }
            if (parsed.chunk) {
              setMessages((prev) => {
                const updated = [...prev];
                updated[updated.length - 1] = {
                  ...updated[updated.length - 1],
                  content: updated[updated.length - 1].content + parsed.chunk,
                };
                return updated;
              });
            }
            if (parsed.error) {
              toast.error(parsed.error);
            }
          } catch {
            // ignore parse errors
          }
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "请求失败");
    } finally {
      setLoading(false);
    }
  }

  async function archiveToWiki() {
    const lastMsg = messages[messages.length - 1];
    if (!lastMsg || lastMsg.role !== "assistant" || !lastMsg.content) {
      toast.error("没有可归档的内容");
      return;
    }

    const title = prompt("输入归档页面标题:");
    if (!title) return;

    const slug = `synthesis-${title
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9\-]/g, "")}`;
    const content = lastMsg.content;

    const res = await fetch("/api/wiki", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug,
        title,
        type: "synthesis",
        content,
        sources: [],
      }),
    });

    if (res.ok) {
      toast.success(
        <div className="flex items-center gap-2">
          <span>已归档到 wiki</span>
          <a href={`/wiki/${slug}`} className="underline text-primary">
            查看
          </a>
        </div>
      );
    } else {
      toast.error("归档失败");
    }
  }

  return (
    <div className="flex h-[calc(100vh-48px)] gap-4">
      {/* Sidebar */}
      {sidebarOpen && (
        <div className="w-56 flex-shrink-0 flex flex-col gap-3">
          <Card className="flex-1 flex flex-col overflow-hidden">
            <CardContent className="flex flex-col p-3 h-full">
              <Button
                variant="outline"
                size="sm"
                className="w-full mb-3"
                onClick={newConversation}
              >
                <Plus className="h-3 w-3 mr-1" />
                新对话
              </Button>

              <ScrollArea className="flex-1 -mx-1">
                <div className="space-y-1 px-1">
                  {conversations.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-4">
                      暂无历史对话
                    </p>
                  ) : (
                    conversations.map((conv) => (
                      <div
                        key={conv.id}
                        onClick={() => loadConversation(conv.id)}
                        className={`group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer text-sm ${
                          conv.id === convId
                            ? "bg-primary/10 text-primary font-medium"
                            : "hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <MessageSquare className="h-3 w-3 flex-shrink-0" />
                        <span className="flex-1 truncate">{conv.title}</span>
                        <button
                          onClick={(e) => deleteConversation(conv.id, e)}
                          className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-red-500 transition-opacity"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              onClick={() => setSidebarOpen(!sidebarOpen)}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeft className="h-4 w-4" />
              )}
            </Button>
            <div>
              <h1 className="text-2xl font-bold">对话</h1>
              <p className="text-muted-foreground text-sm">
                {convId
                  ? conversations.find((c) => c.id === convId)?.title || "对话"
                  : "向知识库提问"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant={useWiki ? "default" : "outline"}
              size="sm"
              onClick={() => setUseWiki(!useWiki)}
            >
              <BookOpen className="h-3 w-3 mr-1" />
              {useWiki ? "使用 Wiki" : "仅 LLM"}
            </Button>
            {messages.length > 0 && (
              <Button variant="ghost" size="sm" onClick={newConversation}>
                清空
              </Button>
            )}
          </div>
        </div>

        <Card className="flex-1 flex flex-col overflow-hidden">
          <CardContent className="flex-1 flex flex-col p-0 min-h-0">
            <div className="flex-1 min-h-0 overflow-y-auto p-4">
              {messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                  <Bot className="h-12 w-12 mb-4 opacity-50" />
                  <p className="text-sm">开始一个对话</p>
                  <p className="text-xs mt-1">
                    {useWiki
                      ? "LLM 会参考 Wiki 中的知识来回答"
                      : "直接询问 LLM，不参考 Wiki"}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {messages.map((msg, i) => (
                    <div
                      key={i}
                      className={`flex gap-3 ${
                        msg.role === "user" ? "justify-end" : ""
                      }`}
                    >
                      {msg.role === "assistant" && (
                        <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                          <Bot className="h-4 w-4 text-primary" />
                        </div>
                      )}
                      <div
                        className={`max-w-[80%] rounded-lg p-3 ${
                          msg.role === "user"
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted"
                        }`}
                      >
                        {msg.role === "user" ? (
                          <p className="text-sm whitespace-pre-wrap">
                            {msg.content}
                          </p>
                        ) : (
                          <div className="prose prose-sm dark:prose-invert max-w-none">
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                a: ({ href, children }) => {
                                  if (href?.startsWith("/wiki/")) {
                                    return (
                                      <Link
                                        href={href}
                                        className="text-primary hover:underline"
                                        target="_blank"
                                      >
                                        {children}
                                      </Link>
                                    );
                                  }
                                  return (
                                    <a
                                      href={href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-primary hover:underline"
                                    >
                                      {children}
                                    </a>
                                  );
                                },
                              }}
                            >
                              {processMessageContent(msg.content, allWikiMap)}
                            </ReactMarkdown>
                          </div>
                        )}
                        {msg.role === "assistant" &&
                          msg.citations &&
                          msg.citations.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {msg.citations.map((c) => {
                                const slug =
                                  typeof c === "string" ? c : c.slug;
                                const title =
                                  typeof c === "string"
                                    ? c
                                        .split("-")
                                        .map(
                                          (w) =>
                                            w.charAt(0).toUpperCase() +
                                            w.slice(1)
                                        )
                                        .join(" ")
                                    : c.title;
                                const type =
                                  typeof c === "string"
                                    ? null
                                    : c.type || null;
                                const typeColor = type
                                  ? {
                                      source:
                                        "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100",
                                      entity:
                                        "bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100",
                                      concept:
                                        "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100",
                                      synthesis:
                                        "bg-green-50 text-green-700 border-green-200 hover:bg-green-100",
                                      note: "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100",
                                    }[type]
                                  : "hover:bg-accent";
                                return (
                                  <Link
                                    key={slug}
                                    href={`/wiki/${slug}`}
                                    target="_blank"
                                  >
                                    <Badge
                                      variant="outline"
                                      className={`text-xs cursor-pointer transition-colors ${typeColor}`}
                                    >
                                      {title}
                                    </Badge>
                                  </Link>
                                );
                              })}
                            </div>
                          )}
                      </div>
                      {msg.role === "user" && (
                        <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center shrink-0">
                          <User className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                  ))}
                  <div ref={scrollRef} />
                </div>
              )}
            </div>

            <Separator />

            <div className="p-4 space-y-2">
              {messages.length > 0 &&
                messages[messages.length - 1].role === "assistant" &&
                messages[messages.length - 1].content && (
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={archiveToWiki}
                    >
                      <Save className="h-3 w-3 mr-1" />
                      归档到 Wiki
                    </Button>
                  </div>
                )}
              <div className="flex gap-2">
                <Input
                  placeholder="输入问题..."
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage();
                    }
                  }}
                  disabled={loading}
                />
                <Button
                  onClick={sendMessage}
                  disabled={loading || !input.trim()}
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
