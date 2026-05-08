"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tags, FolderTree, Clock, AlertCircle, Check, X, Plus, Search, RotateCcw, Trash2, ArrowLeft, BrainCircuit, History, Undo2 } from "lucide-react";
import { toast } from "sonner";

interface TagEntry { canonical: string; display: string; aliases: string[]; domain: string; parent?: string; level: number; }
interface TagDomain { display: string; color: string; }
interface TagOntology { version: number; updated: string; domains: Record<string, TagDomain>; tags: TagEntry[]; }
interface PendingTag { raw: string; suggestedAt: string; }
interface TagStats { totalTags: number; totalDomains: number; pendingCount: number; domainDistribution: Record<string, number>; levelDistribution: Record<number, number>; }
interface BackupEntry { filename: string; timestamp: string; }

export default function TagsPage() {
  const [ontology, setOntology] = useState<TagOntology | null>(null);
  const [stats, setStats] = useState<TagStats | null>(null);
  const [pending, setPending] = useState<PendingTag[]>([]);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewResult, setReviewResult] = useState<{
    unknowns: { raw: string; pages: string[] }[];
    displayMapGaps: { canonical: string; display: string }[];
  } | null>(null);
  const [reorgLoading, setReorgLoading] = useState(false);
  const [reorgSuggestions, setReorgSuggestions] = useState<any>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<any>(null);
  const [batchScope, setBatchScope] = useState<'empty-only' | 'all'>('empty-only');
  const [batchUseLLM, setBatchUseLLM] = useState(true);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [newTag, setNewTag] = useState<Partial<TagEntry>>({ level: 2, aliases: [] });
  const [newAlias, setNewAlias] = useState("");

  function loadAll() {
    Promise.all([
      fetch("/api/tags").then((r) => r.json()),
      fetch("/api/tags?action=stats").then((r) => r.json()),
      fetch("/api/tags?action=pending").then((r) => r.json()),
      fetch("/api/tags?action=backups").then((r) => r.json()),
    ]).then(([ontoData, statsData, pendingData, backupData]) => {
      setOntology(ontoData.ontology);
      setStats(statsData);
      setPending(pendingData.pending || []);
      setBackups(backupData.backups || []);
      setLoading(false);
    });
  }

  useEffect(() => { loadAll(); }, []);

  async function handleAcceptPending(item: PendingTag) {
    const suggestedCanonical = item.raw.toLowerCase().replace(/[^a-z0-9一-龥]+/g, "-").replace(/^-|-$/g, "");
    const res = await fetch("/api/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "acceptPending", raw: item.raw, canonical: suggestedCanonical, display: item.raw, aliases: [item.raw], domain: "technology", level: 2 }) });
    if (res.ok) { toast.success(`已接受: ${item.raw}`); loadAll(); } else { toast.error("操作失败"); }
  }

  async function handleRejectPending(item: PendingTag) {
    const res = await fetch("/api/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rejectPending", raw: item.raw }) });
    if (res.ok) { toast.success(`已拒绝: ${item.raw}`); loadAll(); }
  }

  async function handleDeleteTag(canonical: string) {
    const res = await fetch("/api/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "deleteTag", canonical }) });
    if (res.ok) { toast.success(`已删除: ${canonical}`); loadAll(); }
  }

  async function handleRunReview() {
    setReviewLoading(true);
    const res = await fetch("/api/tags?action=review").then((r) => r.json());
    setReviewResult({
      unknowns: res.unknowns || [],
      displayMapGaps: res.displayMapGaps || [],
    });
    setReviewLoading(false);
  }

  async function handleQuickAddUnknown(raw: string) {
    const canonical = raw.toLowerCase().replace(/[^a-z0-9一-龥]+/g, "-").replace(/^-|-$/g, "");
    const display = raw.replace(/-/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase()).trim();
    const res = await fetch("/api/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "addTag",
        canonical,
        display: display || raw,
        aliases: [raw],
        domain: "general",
        level: 2,
      }),
    });
    if (res.ok) {
      toast.success(`已添加: ${raw}`);
      setReviewResult((prev) =>
        prev
          ? { ...prev, unknowns: prev.unknowns.filter((u) => u.raw !== raw) }
          : null
      );
      loadAll();
    } else {
      toast.error("添加失败");
    }
  }

  async function handleAddAllUnknowns() {
    if (!reviewResult || reviewResult.unknowns.length === 0) return;
    for (const item of reviewResult.unknowns) {
      await handleQuickAddUnknown(item.raw);
    }
  }

  async function handleFixDisplayMapGap(canonical: string, display: string) {
    const res = await fetch("/api/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "addDisplayMap",
        canonical,
        display,
      }),
    });
    if (res.ok) {
      toast.success(`已补全映射: ${canonical} → ${display}`);
      setReviewResult((prev) =>
        prev
          ? { ...prev, displayMapGaps: prev.displayMapGaps.filter((g) => g.canonical !== canonical) }
          : null
      );
    } else {
      toast.error("补全失败");
    }
  }

  async function handleFixAllDisplayMapGaps() {
    if (!reviewResult || reviewResult.displayMapGaps.length === 0) return;
    for (const item of reviewResult.displayMapGaps) {
      await handleFixDisplayMapGap(item.canonical, item.display);
    }
  }

  async function handleRunReorganize() {
    setReorgLoading(true);
    const res = await fetch("/api/tags?action=reorganize").then((r) => r.json());
    setReorgLoading(false);
    if (res.error) { toast.error(res.error); return; }
    setReorgSuggestions(res.suggestions);
  }

  async function handleApplyReorg(changes: any) {
    const res = await fetch("/api/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "applyReorganization", changes }) });
    if (res.ok) { toast.success("重组已应用"); setReorgSuggestions(null); loadAll(); } else { toast.error("应用失败"); }
  }

  async function handleRestoreBackup(filename: string) {
    const res = await fetch("/api/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "restoreBackup", filename }) });
    if (res.ok) { toast.success("已回退到备份版本"); loadAll(); } else { toast.error("回退失败"); }
  }

  async function handleAddTag() {
    if (!newTag.canonical || !newTag.display || !newTag.domain) { toast.error("请填写完整信息"); return; }
    const res = await fetch("/api/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "addTag", canonical: newTag.canonical, display: newTag.display, aliases: newTag.aliases || [], domain: newTag.domain, parent: newTag.parent, level: newTag.level || 2 }) });
    if (res.ok) { toast.success("Tag 已添加"); setAddDialogOpen(false); setNewTag({ level: 2, aliases: [] }); loadAll(); } else { toast.error("添加失败"); }
  }

  async function handleBatchRetag() {
    setBatchLoading(true);
    setBatchResult(null);
    toast.info("开始批量补全，请稍候...");
    try {
      const res = await fetch("/api/tags/batch-retag", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: batchScope, useLLM: batchUseLLM }),
      });
      const data = await res.json();
      if (data.error) { toast.error(data.error); } else { setBatchResult(data); toast.success(`处理完成：${data.summary.pagesWithNewTags} 篇新增 tag，${data.summary.pagesWithLLM} 篇由 LLM 补充`); }
    } catch (err) {
      toast.error("批量补全失败");
    } finally {
      setBatchLoading(false);
      loadAll();
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  const filteredTags = ontology?.tags.filter((t) => t.canonical.toLowerCase().includes(search.toLowerCase()) || t.display.toLowerCase().includes(search.toLowerCase()) || t.aliases.some((a) => a.toLowerCase().includes(search.toLowerCase()))) || [];
  const tagsByDomain: Record<string, TagEntry[]> = {};
  for (const t of filteredTags) { if (!tagsByDomain[t.domain]) tagsByDomain[t.domain] = []; tagsByDomain[t.domain].push(t); }

  function domainColorClass(colorKey: string): string {
    const map: Record<string, string> = {
      blue: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 border-blue-200",
      purple: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200 border-purple-200",
      emerald: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200 border-emerald-200",
      orange: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200 border-orange-200",
      amber: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 border-amber-200",
      green: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200 border-green-200",
      red: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200 border-red-200",
      cyan: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-200 border-cyan-200",
      indigo: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200 border-indigo-200",
      pink: "bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-200 border-pink-200",
      teal: "bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200 border-teal-200",
      yellow: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200 border-yellow-200",
      lime: "bg-lime-100 text-lime-800 dark:bg-lime-900 dark:text-lime-200 border-lime-200",
      sky: "bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200 border-sky-200",
      violet: "bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-200 border-violet-200",
      rose: "bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-200 border-rose-200",
      fuchsia: "bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900 dark:text-fuchsia-200 border-fuchsia-200",
      slate: "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border-slate-200",
      gray: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200 border-gray-200",
    };
    return map[colorKey] || map.gray;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/"><Button variant="ghost" size="sm"><ArrowLeft className="h-4 w-4" /></Button></Link>
          <div>
            <h1 className="text-2xl font-bold">标签管理</h1>
            <p className="text-muted-foreground">管理 Tag 本体、审核候选、运行一致性检查与智能重组</p>
          </div>
        </div>
        <Button size="sm" onClick={() => setAddDialogOpen(true)}><Plus className="h-4 w-4 mr-1" />新建 Tag</Button>
        <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader><DialogTitle>新建 Tag</DialogTitle></DialogHeader>
            <div className="space-y-3 pt-2">
              <Input placeholder="Canonical (kebab-case)" value={newTag.canonical || ""} onChange={(e) => setNewTag({ ...newTag, canonical: e.target.value })} />
              <Input placeholder="显示名称" value={newTag.display || ""} onChange={(e) => setNewTag({ ...newTag, display: e.target.value })} />
              <div className="flex gap-2">
                <Input placeholder="Domain" value={newTag.domain || ""} onChange={(e) => setNewTag({ ...newTag, domain: e.target.value })} className="flex-1" />
                <Input placeholder="Level" type="number" value={newTag.level || 2} onChange={(e) => setNewTag({ ...newTag, level: parseInt(e.target.value) })} className="w-24" />
              </div>
              <Input placeholder="Parent (可选)" value={newTag.parent || ""} onChange={(e) => setNewTag({ ...newTag, parent: e.target.value })} />
              <div className="flex gap-2">
                <Input placeholder="添加 alias" value={newAlias} onChange={(e) => setNewAlias(e.target.value)} className="flex-1" />
                <Button size="sm" variant="outline" onClick={() => { if (newAlias.trim()) { setNewTag({ ...newTag, aliases: [...(newTag.aliases || []), newAlias.trim()] }); setNewAlias(""); } }}>添加</Button>
              </div>
              {newTag.aliases && newTag.aliases.length > 0 && (
                <div className="flex flex-wrap gap-1">{newTag.aliases.map((a) => <Badge key={a} variant="outline" className="text-xs">{a}</Badge>)}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setAddDialogOpen(false)}>取消</Button>
                <Button size="sm" onClick={handleAddTag}>保存</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-4 gap-4">
          <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Tag 总数</CardTitle></CardHeader><CardContent><div className="flex items-center gap-2"><Tags className="h-5 w-5 text-blue-500" /><span className="text-2xl font-bold">{stats.totalTags}</span></div></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Domain 数</CardTitle></CardHeader><CardContent><div className="flex items-center gap-2"><FolderTree className="h-5 w-5 text-purple-500" /><span className="text-2xl font-bold">{stats.totalDomains}</span></div></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">待审核</CardTitle></CardHeader><CardContent><div className="flex items-center gap-2"><Clock className="h-5 w-5 text-amber-500" /><span className="text-2xl font-bold">{stats.pendingCount}</span></div></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">层级分布</CardTitle></CardHeader><CardContent><div className="flex items-center gap-2 text-sm">{Object.entries(stats.levelDistribution).map(([level, count]) => <span key={level}>L{level}: <strong>{count}</strong></span>)}</div></CardContent></Card>
        </div>
      )}

      <Tabs defaultValue="browse">
        <TabsList>
          <TabsTrigger value="browse">浏览 ({stats?.totalTags || 0})</TabsTrigger>
          <TabsTrigger value="pending">待审核 ({stats?.pendingCount || 0})</TabsTrigger>
          <TabsTrigger value="review">一致性检查</TabsTrigger>
          <TabsTrigger value="reorganize">智能重组</TabsTrigger>
          <TabsTrigger value="batch">批量补全</TabsTrigger>
          <TabsTrigger value="backups">历史版本 ({backups.length})</TabsTrigger>
        </TabsList>

        {/* Browse Tab */}
        <TabsContent value="browse" className="space-y-4">
          <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" /><Input placeholder="搜索 tag..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          {Object.entries(tagsByDomain).map(([domainKey, tags]) => {
            const domain = ontology?.domains[domainKey];
            return (
              <Card key={domainKey}>
                <CardHeader className="pb-2"><div className="flex items-center gap-2"><Badge className={domainColorClass(domain?.color || "gray")}>{domain?.display || domainKey}</Badge><span className="text-xs text-muted-foreground">{tags.length} 个 tag</span></div></CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {tags.map((tag) => (
                      <div key={tag.canonical} className="flex items-start justify-between p-2 rounded-md hover:bg-muted transition-colors">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm">{tag.display}</span>
                            <span className="text-xs text-muted-foreground font-mono">{tag.canonical}</span>
                            <Badge variant="outline" className="text-[10px] h-4">L{tag.level}</Badge>
                            {tag.parent && <Badge variant="outline" className="text-[10px] h-4 text-muted-foreground">← {tag.parent}</Badge>}
                          </div>
                          <div className="flex flex-wrap gap-1">{tag.aliases.map((a) => <span key={a} className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{a}</span>)}</div>
                        </div>
                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive" onClick={() => handleDeleteTag(tag.canonical)}><Trash2 className="h-3.5 w-3.5" /></Button>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
          })}
          {filteredTags.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">没有找到匹配的 tag</p>}
        </TabsContent>

        {/* Pending Tab */}
        <TabsContent value="pending" className="space-y-4">
          {pending.length === 0 ? <p className="text-sm text-muted-foreground text-center py-8">没有待审核的 tag 候选</p> : pending.map((item) => (
            <Card key={item.raw}>
              <CardContent className="p-4 flex items-center justify-between">
                <div><span className="font-medium">{item.raw}</span><p className="text-xs text-muted-foreground">建议于 {new Date(item.suggestedAt).toLocaleString()}</p></div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => handleAcceptPending(item)}><Check className="h-3.5 w-3.5 mr-1" />接受</Button>
                  <Button size="sm" variant="ghost" onClick={() => handleRejectPending(item)}><X className="h-3.5 w-3.5 mr-1" />拒绝</Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        {/* Review Tab */}
        <TabsContent value="review" className="space-y-4">
          <div className="flex items-center gap-4">
            <Button onClick={handleRunReview} disabled={reviewLoading}><RotateCcw className={`h-4 w-4 mr-1 ${reviewLoading ? "animate-spin" : ""}`} />运行一致性检查</Button>
            <p className="text-sm text-muted-foreground">扫描所有 wiki 页面，检查未纳入本体的 tag 和前端显示名缺失</p>
          </div>
          {reviewResult && reviewResult.unknowns.length === 0 && reviewResult.displayMapGaps.length === 0 && (
            <div className="flex items-center gap-2 text-green-600 dark:text-green-400 py-4"><Check className="h-5 w-5" /><span>所有 tag 已归一化且显示名完整，未发现异常</span></div>
          )}
          {reviewResult && reviewResult.unknowns.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400"><AlertCircle className="h-5 w-5" /><span>发现 {reviewResult.unknowns.length} 个未纳入本体的 tag</span></div>
                <Button size="sm" variant="outline" onClick={handleAddAllUnknowns}><Plus className="h-3.5 w-3.5 mr-1" />一键添加全部</Button>
              </div>
              {reviewResult.unknowns.map((item) => (
                <Card key={item.raw}>
                  <CardContent className="p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium font-mono">{item.raw}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{item.pages.length} 页面</Badge>
                        <Button size="sm" variant="outline" onClick={() => handleQuickAddUnknown(item.raw)}><Plus className="h-3.5 w-3.5 mr-1" />添加</Button>
                      </div>
                    </div>
                    <ScrollArea className="h-24"><div className="flex flex-wrap gap-1">{item.pages.map((slug) => <Link key={slug} href={`/wiki/${slug}`}><Badge variant="secondary" className="text-xs cursor-pointer hover:bg-primary/20">{slug}</Badge></Link>)}</div></ScrollArea>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          {reviewResult && reviewResult.displayMapGaps.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-red-600 dark:text-red-400"><AlertCircle className="h-5 w-5" /><span>发现 {reviewResult.displayMapGaps.length} 个 tag 缺少前端中文显示名映射</span></div>
                <Button size="sm" variant="outline" onClick={handleFixAllDisplayMapGaps}><Plus className="h-3.5 w-3.5 mr-1" />一键补全全部</Button>
              </div>
              {reviewResult.displayMapGaps.map((item) => (
                <Card key={item.canonical}>
                  <CardContent className="p-4 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-medium font-mono">{item.canonical}</span>
                      <span className="text-sm text-muted-foreground">{item.display}</span>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => handleFixDisplayMapGap(item.canonical, item.display)}><Plus className="h-3.5 w-3.5 mr-1" />补全映射</Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Reorganize Tab */}
        <TabsContent value="reorganize" className="space-y-4">
          <div className="flex items-center gap-4">
            <Button onClick={handleRunReorganize} disabled={reorgLoading}><BrainCircuit className={`h-4 w-4 mr-1 ${reorgLoading ? "animate-spin" : ""}`} />运行智能重组分析</Button>
            <p className="text-sm text-muted-foreground">调用 LLM 分析现有 tag 体系，生成合并、拆分、domain 调整建议</p>
          </div>

          {reorgSuggestions && (
            <div className="space-y-4">
              <Card><CardContent className="p-4"><p className="text-sm">{reorgSuggestions.analysis || "分析完成"}</p></CardContent></Card>

              {reorgSuggestions.tagsToMerge && reorgSuggestions.tagsToMerge.length > 0 && (
                <Card><CardHeader className="pb-2"><CardTitle className="text-sm">建议合并</CardTitle></CardHeader><CardContent className="space-y-2">
                  {reorgSuggestions.tagsToMerge.map((m: any, i: number) => (
                    <div key={i} className="flex items-center justify-between p-2 bg-muted rounded-md">
                      <span className="text-sm"><code className="text-xs bg-background px-1 rounded">{m.source}</code> → <code className="text-xs bg-background px-1 rounded">{m.target}</code> <span className="text-muted-foreground">({m.reason})</span></span>
                    </div>
                  ))}
                </CardContent></Card>
              )}

              {reorgSuggestions.tagsToMove && reorgSuggestions.tagsToMove.length > 0 && (
                <Card><CardHeader className="pb-2"><CardTitle className="text-sm">建议移动/调整</CardTitle></CardHeader><CardContent className="space-y-2">
                  {reorgSuggestions.tagsToMove.map((m: any, i: number) => (
                    <div key={i} className="flex items-center justify-between p-2 bg-muted rounded-md">
                      <span className="text-sm"><code className="text-xs bg-background px-1 rounded">{m.canonical}</code> → domain:{m.newDomain} level:{m.newLevel} <span className="text-muted-foreground">({m.reason})</span></span>
                    </div>
                  ))}
                </CardContent></Card>
              )}

              {reorgSuggestions.domainsToRename && reorgSuggestions.domainsToRename.length > 0 && (
                <Card><CardHeader className="pb-2"><CardTitle className="text-sm">建议重命名 Domain</CardTitle></CardHeader><CardContent className="space-y-2">
                  {reorgSuggestions.domainsToRename.map((r: any, i: number) => (
                    <div key={i} className="flex items-center justify-between p-2 bg-muted rounded-md">
                      <span className="text-sm"><code className="text-xs bg-background px-1 rounded">{r.oldKey}</code> → <code className="text-xs bg-background px-1 rounded">{r.newKey}</code> ({r.newDisplay})</span>
                    </div>
                  ))}
                </CardContent></Card>
              )}

              {reorgSuggestions.newDomains && reorgSuggestions.newDomains.length > 0 && (
                <Card><CardHeader className="pb-2"><CardTitle className="text-sm">建议新增 Domain</CardTitle></CardHeader><CardContent className="space-y-2">
                  {reorgSuggestions.newDomains.map((d: any, i: number) => (
                    <div key={i} className="flex items-center justify-between p-2 bg-muted rounded-md">
                      <span className="text-sm"><code className="text-xs bg-background px-1 rounded">{d.key}</code> ({d.display})</span>
                    </div>
                  ))}
                </CardContent></Card>
              )}

              <div className="flex gap-2">
                <Button onClick={() => handleApplyReorg({ tagsToMerge: reorgSuggestions.tagsToMerge || [], tagsToMove: reorgSuggestions.tagsToMove || [], domainsToRename: reorgSuggestions.domainsToRename || [], domainsToDelete: reorgSuggestions.domainsToDelete || [] })}><Check className="h-4 w-4 mr-1" />应用建议</Button>
                <Button variant="outline" onClick={() => setReorgSuggestions(null)}><X className="h-4 w-4 mr-1" />忽略</Button>
              </div>
            </div>
          )}
        </TabsContent>

        {/* Batch Retag Tab */}
        <TabsContent value="batch" className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">批量补全历史文档 Tag</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                为已有 wiki 页面自动推断并补全 tag。先运行本地关键词匹配，再对匹配不足的文档调用 LLM 语义推断。
              </p>

              <div className="flex flex-wrap gap-4 items-center">
                <div className="flex items-center gap-2">
                  <span className="text-sm">范围:</span>
                  <select
                    className="text-sm border rounded-md px-2 py-1 bg-background"
                    value={batchScope}
                    onChange={(e) => setBatchScope(e.target.value as 'empty-only' | 'all')}
                  >
                    <option value="empty-only">仅补全无 tag 的文档</option>
                    <option value="all">重新刷所有文档（覆盖现有 tag）</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={batchUseLLM}
                    onChange={(e) => setBatchUseLLM(e.target.checked)}
                    className="rounded"
                  />
                  使用 LLM 补充推断（对本地匹配不足的文档）
                </label>
              </div>

              <Button onClick={handleBatchRetag} disabled={batchLoading}>
                <RotateCcw className={`h-4 w-4 mr-1 ${batchLoading ? "animate-spin" : ""}`} />
                {batchLoading ? "处理中..." : "开始批量补全"}
              </Button>
            </CardContent>
          </Card>

          {batchResult && (
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-base">处理报告</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  <div className="grid grid-cols-4 gap-4">
                    <div className="text-center p-3 bg-muted rounded-lg">
                      <div className="text-2xl font-bold">{batchResult.summary.totalPages}</div>
                      <div className="text-xs text-muted-foreground">处理文档数</div>
                    </div>
                    <div className="text-center p-3 bg-muted rounded-lg">
                      <div className="text-2xl font-bold text-green-600">{batchResult.summary.pagesWithNewTags}</div>
                      <div className="text-xs text-muted-foreground">本地匹配新增</div>
                    </div>
                    <div className="text-center p-3 bg-muted rounded-lg">
                      <div className="text-2xl font-bold text-blue-600">{batchResult.summary.pagesWithLLM}</div>
                      <div className="text-xs text-muted-foreground">LLM 补充</div>
                    </div>
                    <div className="text-center p-3 bg-muted rounded-lg">
                      <div className="text-2xl font-bold text-amber-600">{batchResult.summary.stillEmpty}</div>
                      <div className="text-xs text-muted-foreground">仍无 tag</div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {batchResult.localResults.length > 0 && (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-sm">本地关键词匹配结果</CardTitle></CardHeader>
                  <CardContent className="space-y-2">
                    <ScrollArea className="h-64">
                      <div className="space-y-2">
                        {batchResult.localResults.map((r: any) => (
                          <div key={r.slug} className="flex items-center justify-between p-2 bg-muted rounded-md">
                            <div className="flex items-center gap-2">
                              <Link href={`/wiki/${r.slug}`}><span className="text-sm font-medium hover:underline">{r.title}</span></Link>
                              <span className="text-xs text-muted-foreground">{r.previousTags.length > 0 ? `原有: ${r.previousTags.join(', ')}` : '无 tag'}</span>
                            </div>
                            <div className="flex gap-1">
                              {r.newTags.map((t: string) => <Badge key={t} variant="outline" className="text-xs">{t}</Badge>)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </CardContent>
                </Card>
              )}

              {batchResult.llmResults.length > 0 && (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-sm">LLM 推断结果</CardTitle></CardHeader>
                  <CardContent className="space-y-2">
                    <ScrollArea className="h-64">
                      <div className="space-y-2">
                        {batchResult.llmResults.map((r: any) => (
                          <div key={r.slug} className="flex items-center justify-between p-2 bg-muted rounded-md">
                            <div className="flex items-center gap-2">
                              <Link href={`/wiki/${r.slug}`}><span className="text-sm font-medium hover:underline">{r.title}</span></Link>
                              <span className="text-xs text-muted-foreground">原有: {r.previousTags.length > 0 ? r.previousTags.join(', ') : '无'}</span>
                            </div>
                            <div className="flex gap-1">
                              {r.newTags.map((t: string) => <Badge key={t} variant="secondary" className="text-xs">{t}</Badge>)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </TabsContent>

        {/* Backups Tab */}
        <TabsContent value="backups" className="space-y-4">
          {backups.length === 0 ? <p className="text-sm text-muted-foreground text-center py-8">暂无备份历史（每次修改 tags.yml 时自动备份）</p> : (
            <div className="space-y-2">
              {backups.map((b) => (
                <Card key={b.filename}>
                  <CardContent className="p-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <History className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm font-mono">{b.filename}</span>
                      <span className="text-xs text-muted-foreground">{new Date(b.timestamp.replace(/-/g, ':').replace(/T/, ' ').slice(0, 19)).toLocaleString()}</span>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => handleRestoreBackup(b.filename)}><Undo2 className="h-3.5 w-3.5 mr-1" />回退到此版本</Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
