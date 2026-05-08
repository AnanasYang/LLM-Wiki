"use client";

import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MousePointerClick } from "lucide-react";
import dynamic from "next/dynamic";

type ColorMode = "type" | "tag" | null;

interface GraphNode {
  slug: string;
  title: string;
  type: string;
  tags: string[];
  id: string;
  val: number;
  linkCount?: number;
}

interface GraphLink {
  source: string;
  target: string;
}

interface WikiGraphProps {
  nodes: Array<{
    slug: string;
    title: string;
    type: string;
    tags: string[];
    isCenter?: boolean;
  }>;
  links: Array<{ source: string; target: string }>;
}

const TYPE_COLORS: Record<string, string> = {
  source: "#3b82f6",
  entity: "#8b5cf6",
  concept: "#f59e0b",
  synthesis: "#22c55e",
  note: "#6b7280",
  index: "#ec4899",
  log: "#a855f7",
};

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), {
  ssr: false,
});

export default function WikiGraph({
  nodes: rawNodes,
  links: rawLinks,
}: WikiGraphProps) {
  const [colorMode, setColorMode] = useState<ColorMode>(null);
  const [highlightTag, setHighlightTag] = useState("");

  // 用 ref 存 hover 状态，避免触发 React 重渲染导致布局跳动
  const hoveredNodeRef = useRef<string | null>(null);
  const fgRef = useRef<any>(null);
  const hasCenteredRef = useRef(false);

  const { nodes, links, adjacency } = useMemo(() => {
    const nodeMap = new Map<string, GraphNode & { linkCount: number }>();

    for (const n of rawNodes) {
      nodeMap.set(n.slug, {
        id: n.slug,
        slug: n.slug,
        title: n.title,
        type: n.type,
        tags: n.tags || [],
        val: n.isCenter ? 3 : 1,
        linkCount: 0,
      });
    }

    const validLinks: GraphLink[] = [];
    for (const l of rawLinks) {
      if (nodeMap.has(l.source) && nodeMap.has(l.target)) {
        validLinks.push(l);
        nodeMap.get(l.source)!.linkCount++;
        nodeMap.get(l.target)!.linkCount++;
      }
    }

    const nodeCount = nodeMap.size;
    const nodes = Array.from(nodeMap.values()).map((n, i) => ({
      ...n,
      val: n.val >= 3 ? 3 : 0.35 + Math.min(n.linkCount * 0.45, 2.2),
      // 预设对称初始位置，避免全部从 (0,0) 堆叠启动导致漂移偏右
      x: Math.cos((i / nodeCount) * Math.PI * 2) * 100,
      y: Math.sin((i / nodeCount) * Math.PI * 2) * 100,
    }));

    const adjacency = new Map<string, Set<string>>();
    for (const n of nodes) adjacency.set(n.id, new Set());
    for (const l of validLinks) {
      adjacency.get(l.source)?.add(l.target);
      adjacency.get(l.target)?.add(l.source);
    }

    return { nodes, links: validLinks, adjacency };
  }, [rawNodes, rawLinks]);

  // 调整物理参数——只在数据就绪后执行一次
  useEffect(() => {
    if (nodes.length === 0) return;
    const id = setTimeout(() => {
      if (!fgRef.current) return;
      const linkF = fgRef.current.d3Force("link");
      if (linkF) {
        linkF.distance(60);
        linkF.strength(0.25);
      }
      const chargeF = fgRef.current.d3Force("charge");
      if (chargeF) {
        chargeF.strength(-60);
        chargeF.distanceMax(200);
      }
      // 显式设置 center force 锚定在原点，防止数值积分漂移导致偏右
      const centerF = fgRef.current.d3Force("center");
      if (centerF) {
        centerF.x(0);
        centerF.y(0);
      }
    }, 500);
    return () => clearTimeout(id);
  }, [nodes.length]);

  const getNodeColor = useCallback(
    (n: GraphNode) => {
      if (!colorMode) return "#94a3b8";
      if (colorMode === "type") return TYPE_COLORS[n.type] || "#64748b";
      if (colorMode === "tag" && highlightTag) {
        return n.tags.includes(highlightTag) ? "#ef4444" : "#94a3b8";
      }
      return "#94a3b8";
    },
    [colorMode, highlightTag]
  );

  // 节点绘制：小气泡、核心集中，带平滑 hover 过渡
  const nodeCanvasObject = useCallback(
    (node: any, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const n = node as GraphNode & {
        x: number;
        y: number;
        val: number;
        animOpacity?: number;
        animRadius?: number;
      };
      const color = getNodeColor(n);

      const hovered = hoveredNodeRef.current;
      const isHovered = hovered === n.id;
      const isNeighbor = hovered ? adjacency.get(n.id)?.has(hovered) : false;

      // 目标值
      let targetOpacity = 1;
      if (colorMode === "tag" && highlightTag) {
        targetOpacity = n.tags.includes(highlightTag) ? 1 : 0.15;
      } else if (hovered) {
        targetOpacity = !isHovered && !isNeighbor ? 0.18 : isNeighbor ? 0.55 : 1;
      }

      const baseR = Math.sqrt(n.val) * 2.0;
      const targetR = isHovered ? baseR * 1.25 : baseR;

      // 平滑插值（每帧移动剩余距离的 12%，约 300ms 接近目标）
      const lerp = (c: number, t: number, f: number) => c + (t - c) * f;
      n.animOpacity = lerp(n.animOpacity ?? targetOpacity, targetOpacity, 0.12);
      n.animRadius = lerp(n.animRadius ?? targetR, targetR, 0.12);

      const r = n.animRadius;
      const opacity = n.animOpacity;

      if (!isFinite(n.x) || !isFinite(n.y) || !isFinite(r) || r <= 0) return;

      ctx.save();
      ctx.globalAlpha = opacity;

      // 软边外层（很小很淡）
      ctx.beginPath();
      ctx.arc(n.x, n.y, r * 1.2, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(color, 0.08);
      ctx.fill();

      // 中层（薄）
      ctx.beginPath();
      ctx.arc(n.x, n.y, r * 1.05, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(color, 0.22);
      ctx.fill();

      // 核心（实）
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(color, 0.85);
      ctx.fill();

      // 左上高光点
      ctx.beginPath();
      ctx.arc(n.x - r * 0.15, n.y - r * 0.15, r * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${isHovered ? 0.5 : 0.28})`;
      ctx.fill();

      // 标签
      const label = isHovered
        ? n.title
        : n.title.length > 10
          ? n.title.slice(0, 10) + "…"
          : n.title;
      const fontSize = isHovered
        ? Math.max(12 / globalScale, 5)
        : Math.max(9 / globalScale, 4);
      ctx.font = `${isHovered ? "600" : "400"} ${fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = isHovered ? "#0f172a" : "#64748b";
      ctx.fillText(label, n.x, n.y + r + 4 / globalScale);

      ctx.restore();
    },
    [getNodeColor, adjacency, colorMode, highlightTag]
  );

  const nodePointerAreaPaint = useCallback(
    (node: any, color: string, ctx: CanvasRenderingContext2D) => {
      const n = node as GraphNode & { x: number; y: number; val: number };
      if (!isFinite(n.x) || !isFinite(n.y)) return;
      const r = Math.sqrt(n.val) * 2.0 * 1.25;
      if (!isFinite(r) || r <= 0) return;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r * 1.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    },
    []
  );

  // 连线样式：读取 ref，不依赖 state
  const linkColor = useCallback(
    (link: any) => {
      const hovered = hoveredNodeRef.current;
      if (colorMode === "tag" && highlightTag) {
        const s = link.source as GraphNode;
        const t = link.target as GraphNode;
        const h = s.tags.includes(highlightTag) || t.tags.includes(highlightTag);
        return h ? "rgba(148,163,184,0.45)" : "rgba(203,213,225,0.15)";
      }
      if (hovered) {
        const s = link.source as GraphNode;
        const t = link.target as GraphNode;
        const c = s.id === hovered || t.id === hovered;
        return c ? "rgba(100,116,139,0.45)" : "rgba(203,213,225,0.12)";
      }
      return "rgba(148,163,184,0.22)";
    },
    [colorMode, highlightTag]
  );

  const linkWidth = useCallback((link: any) => {
    const hovered = hoveredNodeRef.current;
    if (hovered) {
      const s = link.source as GraphNode;
      const t = link.target as GraphNode;
      return s.id === hovered || t.id === hovered ? 1.5 : 0.3;
    }
    return 0.6;
  }, []);

  const linkCurvature = useCallback(() => 0.05, []);

  // 固定粒子数，避免动态变化导致重建
  const linkDirectionalParticles = useCallback(() => 1, []);

  const linkDirectionalParticleWidth = useCallback(() => 1.5, []);

  const linkDirectionalParticleColor = useCallback(
    (link: any) => {
      const hovered = hoveredNodeRef.current;
      if (hovered) {
        const s = link.source as GraphNode;
        const t = link.target as GraphNode;
        const c = s.id === hovered || t.id === hovered;
        return c ? "rgba(15,23,42,0.7)" : "rgba(148,163,184,0.08)";
      }
      return "rgba(100,116,139,0.35)";
    },
    []
  );

  const handleNodeHover = useCallback((node: any | null) => {
    hoveredNodeRef.current = node ? node.id : null;
  }, []);

  const handleNodeClick = useCallback((node: any) => {
    if (typeof window !== "undefined") {
      window.location.href = `/wiki/${node.slug}`;
    }
  }, []);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const n of rawNodes) {
      for (const t of n.tags || []) set.add(t);
    }
    return Array.from(set).sort();
  }, [rawNodes]);

  // Spacebar to center the graph
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.code === 'Space' && fgRef.current) {
        e.preventDefault();
        fgRef.current.zoomToFit(400, 50);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={colorMode || "default"} onValueChange={(v) => setColorMode(v === "default" ? null : (v as ColorMode))}>
          <TabsList>
            <TabsTrigger value="default">默认</TabsTrigger>
            <TabsTrigger value="type">按类型</TabsTrigger>
            <TabsTrigger value="tag">按标签</TabsTrigger>
          </TabsList>
        </Tabs>

        {colorMode === "tag" && (
          <div className="flex items-center gap-1.5">
            <Input
              placeholder="输入标签高亮…"
              value={highlightTag}
              onChange={(e) => setHighlightTag(e.target.value)}
              className="h-7 text-xs w-40"
              list="graph-tags"
            />
            <datalist id="graph-tags">
              {allTags.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            {highlightTag && (
              <Badge variant="secondary" className="text-xs h-7">
                {rawNodes.filter((n) => n.tags.includes(highlightTag)).length} 个节点
              </Badge>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {colorMode === "type" &&
          Object.entries(TYPE_COLORS).map(([type, color]) => (
            <div key={type} className="flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: color }}
              />
              <span className="text-muted-foreground capitalize">{type}</span>
            </div>
          ))}
        {colorMode === "tag" && (
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-red-500" />
            <span className="text-muted-foreground">匹配标签</span>
            <span className="w-2 h-2 rounded-full bg-slate-400 ml-2" />
            <span className="text-muted-foreground">其他</span>
          </div>
        )}
      </div>

      <div
        className="relative rounded-xl border border-slate-200 bg-white overflow-hidden"
        style={{ height: 600 }}
      >
        <ForceGraph2D
          ref={fgRef}
          graphData={{ nodes, links }}
          width={undefined}
          height={600}
          backgroundColor="transparent"
          nodeRelSize={6}
          nodeCanvasObject={nodeCanvasObject}
          nodeCanvasObjectMode={() => "replace"}
          nodePointerAreaPaint={nodePointerAreaPaint}
          linkColor={linkColor}
          linkWidth={linkWidth}
          linkCurvature={linkCurvature}
          linkDirectionalParticles={linkDirectionalParticles}
          linkDirectionalParticleSpeed={0.003}
          linkDirectionalParticleWidth={linkDirectionalParticleWidth}
          linkDirectionalParticleColor={linkDirectionalParticleColor}
          warmupTicks={0}
          d3AlphaDecay={0.003}
          d3AlphaMin={0}
          d3VelocityDecay={0.15}
          autoPauseRedraw={false}
          minZoom={0.05}
          maxZoom={10}
          onNodeClick={handleNodeClick}
          onNodeHover={handleNodeHover}
          onEngineStop={() => {
            // No auto-center on engine stop — physics stays alive.
            // Use Spacebar to center manually when needed.
          }}
          enableNodeDrag={true}
          enableZoomInteraction={true}
          enablePanInteraction={true}
        />

        <div className="absolute bottom-3 left-3 flex items-center gap-1.5 text-[10px] text-slate-400 bg-white/80 backdrop-blur-sm px-2.5 py-1.5 rounded-md pointer-events-none border border-slate-100">
          <MousePointerClick className="h-3 w-3" />
          滚轮缩放 · 拖拽平移 · 悬停聚焦 · 点击跳转
        </div>
      </div>
    </div>
  );
}
