"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { Upload, Trash2, FileText, Loader2, Sparkles, CheckCircle, Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { SourceFile } from "@/types";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const STAGE_PROGRESS: Record<string, number> = {
  start: 5,
  reading: 10,
  analyzing: 20,
  retrieving: 30,
  planning: 40,
  generating: 50,
  pageReady: 55,
  writing: 85,
  indexing: 95,
  done: 100,
  error: 0,
};

const STAGE_LABEL: Record<string, string> = {
  start: "准备中",
  reading: "读取资料",
  analyzing: "分析关联",
  retrieving: "检索页面",
  planning: "制定计划",
  generating: "生成内容",
  pageReady: "生成中",
  writing: "写入 Wiki",
  indexing: "更新索引",
  done: "完成",
  error: "出错",
};

interface IngestProgress {
  stage: string;
  message: string;
  slug?: string;
  title?: string;
  current?: number;
  total?: number;
  pagesCreated?: string[];
  pagesUpdated?: string[];
  error?: string;
}

interface GeneratedPage {
  slug: string;
  title: string;
}

export default function SourcesPage() {
  const [sources, setSources] = useState<SourceFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [ingesting, setIngesting] = useState<string | null>(null);
  const [ingestProgress, setIngestProgress] = useState<IngestProgress | null>(null);
  const [generatedPages, setGeneratedPages] = useState<GeneratedPage[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerTitle, setViewerTitle] = useState("");
  const [viewerContent, setViewerContent] = useState("");
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  const hasToastedRef = useRef(false);

  const loadSources = useCallback(async () => {
    const res = await fetch("/api/sources");
    const data = await res.json();
    setSources(data.sources || []);
  }, []);

  useEffect(() => {
    loadSources();
    checkStatus();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function checkStatus() {
    try {
      const res = await fetch("/api/ingest/status");
      const status = await res.json();

      if (status.active && status.sourceName) {
        setIngesting(status.sourceName);
        setIngestProgress({
          stage: status.stage,
          message: status.message,
          current: status.current,
          total: status.total,
        });
        if (status.completedPages?.length) {
          setGeneratedPages(status.completedPages);
        }
        startPolling();
      } else if (status.stage === "done" || status.stage === "error") {
        // 处理已完成但用户刚回来——显示结果然后清理
        if (!hasToastedRef.current) {
          hasToastedRef.current = true;
          if (status.stage === "done" && status.result) {
            toast.success(
              `${status.message}\n创建: ${status.result.pagesCreated?.join(", ") || "无"}\n更新: ${status.result.pagesUpdated?.join(", ") || "无"}`,
              { duration: 6000 }
            );
          } else if (status.stage === "error") {
            toast.error(status.message || "处理失败", { duration: 8000 });
          }
        }
        clearRemoteStatus();
        setIngesting(null);
        setIngestProgress(null);
        setGeneratedPages([]);
        await loadSources();
      }
    } catch {
      // ignore
    }
  }

  function startPolling() {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch("/api/ingest/status");
        const status = await res.json();

        if (!status.active) {
          // 处理结束
          if (pollRef.current) clearInterval(pollRef.current);
          setIngesting(null);
          setIngestProgress(null);
          setGeneratedPages([]);

          if (status.stage === "done" && status.result) {
            toast.success(
              `${status.message}\n创建: ${status.result.pagesCreated?.join(", ") || "无"}\n更新: ${status.result.pagesUpdated?.join(", ") || "无"}`,
              { duration: 6000 }
            );
          } else if (status.stage === "error") {
            toast.error(status.message || "处理失败", { duration: 8000 });
          }

          await loadSources();
        } else {
          setIngestProgress({
            stage: status.stage,
            message: status.message,
            current: status.current,
            total: status.total,
          });
          if (status.completedPages?.length) {
            setGeneratedPages((prev) => {
              const existing = new Set(prev.map((p) => p.slug));
              const newPages = status.completedPages.filter(
                (p: GeneratedPage) => !existing.has(p.slug)
              );
              return newPages.length > 0 ? [...prev, ...newPages] : prev;
            });
          }
        }
      } catch {
        // ignore
      }
    }, 2000);
  }

  async function clearRemoteStatus() {
    try {
      await fetch("/api/ingest/status", { method: "DELETE" });
    } catch {
      // ignore
    }
  }

  async function uploadFile(file: File) {
    const formData = new FormData();
    formData.append("file", file);

    setLoading(true);
    try {
      const res = await fetch("/api/sources", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(`已上传 ${file.name}`);
        await loadSources();
      } else {
        toast.error(data.error || "上传失败");
      }
    } finally {
      setLoading(false);
    }
  }

  async function deleteFile(name: string) {
    if (!confirm(`确定要删除 ${name} 吗？\n\n关联的 wiki 页面也将被一并删除或清理。`)) return;

    const res = await fetch(`/api/sources?name=${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (res.ok) {
      const parts: string[] = ["已删除资料"];
      if (data.deletedPages?.length) {
        parts.push(`删除页面: ${data.deletedPages.join(", ")}`);
      }
      if (data.cleanedPages?.length) {
        parts.push(`清理来源: ${data.cleanedPages.join(", ")}`);
      }
      toast.success(parts.join("\n"), { duration: 5000 });
      await loadSources();
    } else {
      toast.error(data.error || "删除失败");
    }
  }

  async function viewSource(name: string) {
    try {
      const res = await fetch(`/api/sources?name=${encodeURIComponent(name)}`);
      const data = await res.json();
      if (res.ok) {
        setViewerTitle(data.name);
        setViewerContent(data.content);
        setViewerOpen(true);
      } else {
        toast.error(data.error || "无法读取资料");
      }
    } catch {
      toast.error("读取资料失败");
    }
  }

  async function localizeAssets() {
    if (!viewerTitle) return;
    try {
      const res = await fetch("/api/sources/localize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: viewerTitle }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(
          `本地化完成：下载 ${data.localized} 个，已存在 ${data.skipped} 个，失败 ${data.failed} 个`,
          { duration: 5000 }
        );
        // Refresh viewer content
        const refreshRes = await fetch(`/api/sources?name=${encodeURIComponent(viewerTitle)}`);
        const refreshData = await refreshRes.json();
        if (refreshRes.ok) {
          setViewerContent(refreshData.content);
        }
      } else {
        toast.error(data.error || "本地化失败");
      }
    } catch {
      toast.error("本地化请求失败");
    }
  }

  async function ingestSource(name: string) {
    setIngesting(name);
    setIngestProgress({ stage: "start", message: "准备中..." });
    setGeneratedPages([]);
    hasToastedRef.current = false;

    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceName: name }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || "处理失败", { duration: 8000 });
        setIngesting(null);
        setIngestProgress(null);
        setGeneratedPages([]);
        return;
      }

      // Start polling as a fallback in case the stream is interrupted
      startPolling();

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const update = JSON.parse(line) as IngestProgress;
            if (update.stage === "pageReady" && update.slug && update.title) {
              const { slug, title } = update;
              setGeneratedPages((prev) =>
                prev.some((p) => p.slug === slug) ? prev : [...prev, { slug, title }]
              );
              setIngestProgress(update);
            } else {
              setIngestProgress(update);
            }
          } catch {
            // Ignore malformed lines
          }
        }
      }

      // Drain remaining buffer
      if (buffer.trim()) {
        try {
          const update = JSON.parse(buffer) as IngestProgress;
          if (update.stage === "pageReady" && update.slug && update.title) {
            const { slug, title } = update;
            setGeneratedPages((prev) =>
              prev.some((p) => p.slug === slug) ? prev : [...prev, { slug, title }]
            );
            setIngestProgress(update);
          } else {
            setIngestProgress(update);
          }
        } catch {
          // Ignore
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "请求异常，请检查网络或 LLM 配置", {
        duration: 8000,
      });
      // Stream failed but polling will continue to track backend status
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    files.forEach((f) => uploadFile(f));
  }

  const isProcessing = ingesting !== null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">资料</h1>
        <p className="text-muted-foreground">管理原始资料，触发 LLM 处理</p>
      </div>

      {isProcessing && ingestProgress && (
        <Card className="border-primary/50 bg-primary/5">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span className="text-sm font-medium">正在处理: {ingesting}</span>
              <Badge variant="outline" className="text-xs">
                {STAGE_LABEL[ingestProgress.stage] || ingestProgress.stage}
              </Badge>
            </div>
            <Progress
              value={
                ingestProgress.stage === "generating" && ingestProgress.current && ingestProgress.total
                  ? 50 + Math.round((ingestProgress.current / ingestProgress.total) * 30)
                  : STAGE_PROGRESS[ingestProgress.stage] ?? 0
              }
              className="h-2"
            />
            <p className="text-xs text-muted-foreground">{ingestProgress.message}</p>
            {generatedPages.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-medium text-foreground">已生成页面</p>
                  <span className="text-xs text-muted-foreground">({generatedPages.length} 页)</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {generatedPages.map((p) => (
                    <Badge key={p.slug} variant="outline" className="text-xs">
                      {p.title}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div
        className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
          dragOver ? "border-primary bg-primary/5" : "border-muted"
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
        <p className="text-sm font-medium">拖拽文件到此处上传</p>
        <p className="text-xs text-muted-foreground mt-1">支持 Markdown、纯文本，暂不支持 PDF</p>
        <input
          type="file"
          className="hidden"
          id="file-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadFile(file);
          }}
        />
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => document.getElementById("file-input")?.click()}
          disabled={loading}
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Upload className="h-4 w-4 mr-1" />}
          选择文件
        </Button>
      </div>

      <div className="space-y-2">
        {sources.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">暂无资料，请上传</p>
        ) : (
          sources.map((source) => (
            <Card key={source.name} className="hover:shadow-sm transition-shadow">
              <CardContent className="p-4 flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="h-5 w-5 text-muted-foreground shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium truncate">{source.name}</p>
                      {source.processed && (
                        <Badge variant="outline" className="text-xs h-5 px-1.5 gap-1">
                          <CheckCircle className="h-3 w-3" />
                          已处理
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {(source.size / 1024).toFixed(1)} KB · {new Date(source.modified).toLocaleString()}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => viewSource(source.name)}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant={source.processed ? "secondary" : "outline"}
                    onClick={() => ingestSource(source.name)}
                    disabled={isProcessing}
                  >
                    {ingesting === source.name ? (
                      <Loader2 className="h-3 w-3 animate-spin mr-1" />
                    ) : (
                      <Sparkles className="h-3 w-3 mr-1" />
                    )}
                    {source.processed ? "重新处理" : "处理"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => deleteFile(source.name)}
                    disabled={isProcessing}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <Sheet open={viewerOpen} onOpenChange={setViewerOpen}>
        <SheetContent side="right" className="w-full sm:max-w-3xl flex flex-col p-0">
          <SheetHeader className="px-6 py-4 border-b shrink-0">
            <SheetTitle className="truncate text-base">{viewerTitle}</SheetTitle>
            <SheetDescription>资料原文 · {Math.round(viewerContent.length / 1024)} KB</SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-hidden">
            <ScrollArea className="h-full">
              <div className="px-6 py-5 prose prose-sm dark:prose-invert max-w-none">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{viewerContent}</ReactMarkdown>
              </div>
            </ScrollArea>
          </div>
          <div className="px-6 py-3 border-t shrink-0 flex items-center justify-between bg-muted/30">
            <span className="text-xs text-muted-foreground">外部图片资源可一键下载到本地</span>
            <Button size="sm" variant="outline" onClick={localizeAssets}>
              本地化资源
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
