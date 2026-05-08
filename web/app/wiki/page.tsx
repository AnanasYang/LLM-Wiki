"use client";

import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Search, FileText, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { WikiPage } from "@/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const typeLabels: Record<string, string> = {
  source: "资料",
  entity: "实体",
  concept: "概念",
  synthesis: "综合",
  note: "笔记",
  index: "索引",
  log: "日志",
};

const typeColors: Record<string, string> = {
  source: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
  entity: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
  concept: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
  synthesis: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  note: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200",
};

function WikiPageListInner() {
  const [pages, setPages] = useState<WikiPage[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [noteDialogOpen, setNoteDialogOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [tagDisplayMap, setTagDisplayMap] = useState<Record<string, string>>({});
  const [tagDomainMap, setTagDomainMap] = useState<Record<string, string>>({});
  const [domainColors, setDomainColors] = useState<Record<string, string>>({});
  const searchParams = useSearchParams();
  const router = useRouter();
  const activeTag = searchParams.get("tag");

  function tagDisplayName(tag: string): string {
    return tagDisplayMap[tag] || tag.replace(/-/g, " ");
  }

  function tagColorClass(tag: string): string {
    const domain = tagDomainMap[tag] || "general";
    return domainColors[domain] || "bg-gray-50 text-gray-700 dark:bg-gray-900 dark:text-gray-300 border-gray-200";
  }

  function loadPages() {
    const url = activeTag ? `/api/wiki?tag=${encodeURIComponent(activeTag)}` : "/api/wiki";
    Promise.all([
      fetch(url).then((r) => r.json()),
      fetch("/api/tags?action=display-map").then((r) => r.json()),
    ]).then(([wikiData, displayData]) => {
      setPages(wikiData.pages || []);
      setTagDisplayMap(displayData.displayMap || {});
      setTagDomainMap(displayData.domainMap || {});
      setDomainColors(displayData.domainColors || {});
      setLoading(false);
    });
  }

  async function createNote() {
    if (!noteTitle.trim()) {
      toast.error("请输入标题");
      return;
    }
    const slug = `note-${noteTitle.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9\-]/g, "")}-${Date.now().toString(36)}`;
    const res = await fetch("/api/wiki", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug,
        title: noteTitle.trim(),
        type: "note",
        content: noteContent,
        sources: [],
        tags: [],
      }),
    });
    if (res.ok) {
      toast.success("笔记已保存");
      setNoteDialogOpen(false);
      setNoteTitle("");
      setNoteContent("");
      loadPages();
    } else {
      toast.error("保存失败");
    }
  }

  useEffect(() => {
    loadPages();
  }, [activeTag]);

  const filtered = pages.filter(
    (p) =>
      p.title.toLowerCase().includes(search.toLowerCase()) ||
      p.slug.toLowerCase().includes(search.toLowerCase()) ||
      p.content.toLowerCase().includes(search.toLowerCase())
  );

  const byType = (type: string) => filtered.filter((p) => p.type === type);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Wiki</h1>
          <p className="text-muted-foreground">浏览知识库中的所有页面</p>
        </div>
        <Button size="sm" onClick={() => setNoteDialogOpen(true)}>
          <Plus className="h-4 w-4 mr-1" />
          新建笔记
        </Button>
        <Dialog open={noteDialogOpen} onOpenChange={setNoteDialogOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>新建笔记</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Input
                placeholder="标题"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
              />
              <textarea
                placeholder="内容...（支持 [[页面名称]] 链接）"
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                className="w-full h-48 p-3 rounded-md border bg-background text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setNoteDialogOpen(false)}>
                  取消
                </Button>
                <Button size="sm" onClick={createNote}>
                  保存
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {activeTag && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">筛选标签:</span>
          <Badge className={`${tagColorClass(activeTag)} cursor-pointer`} onClick={() => router.push("/wiki")}>
            {tagDisplayName(activeTag)}
            <X className="h-3 w-3 ml-1" />
          </Badge>
        </div>
      )}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="搜索页面..."
          className="pl-9"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <Tabs defaultValue="all">
        <TabsList className="flex-wrap h-auto gap-1"
        >
          <TabsTrigger value="all">全部 ({filtered.length})</TabsTrigger>
          <TabsTrigger value="source">资料 ({byType("source").length})</TabsTrigger>
          <TabsTrigger value="entity">实体 ({byType("entity").length})</TabsTrigger>
          <TabsTrigger value="concept">概念 ({byType("concept").length})</TabsTrigger>
          <TabsTrigger value="synthesis">综合 ({byType("synthesis").length})</TabsTrigger>
          <TabsTrigger value="note">笔记 ({byType("note").length})</TabsTrigger>
        </TabsList>

        {["all", "source", "entity", "concept", "synthesis", "note"].map((type) => (
          <TabsContent key={type} value={type} className="space-y-2">
            {(type === "all" ? filtered : byType(type)).map((page) => (
              <Link key={page.slug} href={`/wiki/${page.slug}`}>
                <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                  <CardContent className="p-4 flex items-center gap-3">
                    <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                        <span className="font-medium text-sm truncate" title={page.title}>{page.title}</span>
                        <Badge
                          variant="secondary"
                          className={`text-xs shrink-0 ${typeColors[page.type] || ""}`}
                        >
                          {typeLabels[page.type] || page.type}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground truncate mt-0.5">
                        {page.content.slice(0, 120).replace(/\n/g, " ")}...
                      </p>
                      {page.tags.length > 0 && (
                        <div className="flex gap-1 mt-1.5 flex-wrap">
                          {page.tags.map((t) => (
                            <Badge
                              key={t}
                              variant="outline"
                              className={`text-[10px] px-1.5 py-0 h-4 cursor-pointer hover:opacity-80 transition-opacity ${tagColorClass(t)}`}
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                router.push(`/wiki?tag=${encodeURIComponent(t)}`);
                              }}
                            >
                              {tagDisplayName(t)}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {page.updated}
                    </span>
                  </CardContent>
                </Card>
              </Link>
            ))}
            {(type === "all" ? filtered : byType(type)).length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-8">暂无页面</p>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

export default function WikiPageList() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    }>
      <WikiPageListInner />
    </Suspense>
  );
}
