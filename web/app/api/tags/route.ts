import { NextRequest, NextResponse } from 'next/server';
import {
  loadTagOntology,
  loadPendingTags,
  getTagStats,
  addTag,
  deleteTag,
  removePendingTag,
  reviewTagCoverage,
  addDomain,
  invalidateTagCache,
  listBackups,
  restoreBackup,
  prepareReorganizationData,
  applyReorganization,
  TagEntry,
} from '@/lib/tags';
import { getRuntimeTagDisplayMap, addRuntimeTagDisplayMap } from '@/lib/tag-display-runtime';
import { getDomainColorClass } from '@/lib/tags';
import { loadConfig } from '@/lib/config';
import { createLLMClient } from '@/lib/llm';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action');

  if (action === 'stats') {
    return NextResponse.json(getTagStats());
  }

  if (action === 'pending') {
    return NextResponse.json({ pending: loadPendingTags() });
  }

  if (action === 'review') {
    return NextResponse.json(reviewTagCoverage());
  }

  if (action === 'backups') {
    return NextResponse.json({ backups: listBackups() });
  }

  if (action === 'display-map') {
    const ontology = loadTagOntology();
    const displayMap = getRuntimeTagDisplayMap();
    const domainMap: Record<string, string> = {};
    const domainColors: Record<string, string> = {};
    for (const tag of ontology.tags) {
      domainMap[tag.canonical] = tag.domain;
    }
    for (const key of Object.keys(ontology.domains)) {
      domainColors[key] = getDomainColorClass(key);
    }
    return NextResponse.json({ displayMap, domainMap, domainColors });
  }

  if (action === 'reorganize') {
    const config = loadConfig();
    if (!config) {
      return NextResponse.json({ error: 'LLM not configured' }, { status: 400 });
    }

    const data = prepareReorganizationData();
    const client = createLLMClient(config.llm);

    const prompt = `你是一位分类学专家。请分析以下标签本体和使用数据，提出重组建议。

核心原则：
1. 控制标签数量：本体应保持精简聚焦。如果某个标签极少使用（0-1个页面）且与其他标签重叠，建议合并或删除。
2. Domain 清晰度：每个 Domain 应有明确独立的范围。Domain 之间高共现意味着边界模糊。
3. 层级健康：每个 L2+ 标签应有父标签；每个父标签都应真实存在。

当前 Domain：
${Object.entries(data.ontology.domains).map(([k, d]) => `- ${k}: ${d.display}（${Object.values(data.ontology.tags).filter(t => t.domain === k).length} 个标签）`).join('\n')}

Domain 指标（L1/L2/L3 数量、平均使用、热/冷标签）：
${Object.entries(data.domainMetrics).map(([k, m]) =>
  `- ${k}（${m.display}）: ${m.totalTags} 个标签（L1=${m.l1Count}, L2=${m.l2Count}, L3=${m.l3Count}）, 平均使用=${m.avgUsage}\n  热标签: ${m.hotTags.map(t => `${t.canonical}(${t.count})`).join(', ') || '无'}\n  冷标签（0使用）: ${m.coldTags.map(t => t.canonical).join(', ') || '无'}`
).join('\n')}

Domain 共现（哪些 Domain 在同一页面上共同出现——高值意味着边界模糊）：
${data.domainCoOccurrence.slice(0, 10).map(c =>
  `- ${c.domainA} + ${c.domainB}: ${c.coOccurrenceCount} 个页面`
).join('\n') || '未检测到跨 Domain 共现。'}

当前标签：
${data.ontology.tags.map(t => `- [${t.domain}] ${t.canonical}（${t.display}）L${t.level} 父标签=${t.parent || '无'} 别名=[${t.aliases.join(', ')}]`).join('\n')}

标签使用（每个标签出现在多少个页面）：
${Object.entries(data.tagUsage).map(([tag, info]) => `- ${tag}: ${info.count} 个页面`).join('\n')}

检测到的问题：
- 孤儿标签（level>1 但没有父标签）: ${data.potentialIssues.orphans.join(', ') || '无'}
- 不存在的父标签: ${data.potentialIssues.leafParents.join(', ') || '无'}
- 过度使用的 Domain（>50% 标签）: ${data.potentialIssues.overusedDomains.join(', ') || '无'}
- 使用不足的 Domain（≤2 个标签）: ${data.potentialIssues.underusedDomains.join(', ') || '无'}
- 空 Domain（0 个标签）: ${data.potentialIssues.emptyDomains.join(', ') || '无'}
- 潜在重复: ${data.potentialIssues.duplicateConcepts.map(d => `${d.a} ↔ ${d.b}（${d.reason}）`).join('; ') || '无'}

请分析并按以下 JSON 格式提出建议。只包含你有把握的建议。如果不需要改动，返回空数组。优先合并/删除冷标签，而不是创建新标签。

{
  "analysis": "简要分析文本（用中文）",
  "tagsToMerge": [{"source": "要合并的标签", "target": "保留的标签", "reason": "原因（中文）"}],
  "tagsToMove": [{"canonical": "标签名", "newDomain": "新domain", "newParent": "新父标签或null", "newLevel": 2, "reason": "原因（中文）"}],
  "tagsToDelete": ["未使用的标签"],
  "domainsToRename": [{"oldKey": "旧key", "newKey": "新key", "newDisplay": "新显示名"}],
  "domainsToDelete": ["空domain-key"],
  "domainsToSplit": [{"oldKey": "过载domain", "newDomains": [{"key": "新domain-1", "display": "显示名1"}, {"key": "新domain-2", "display": "显示名2"}], "tagAssignments": {"标签canonical": "新domain-key"}}],
  "newDomains": [{"key": "新domain", "display": "显示名"}],
  "newTags": [{"canonical": "新标签", "display": "显示名", "domain": "domain", "level": 2, "parent": "父标签或null", "aliases": ["别名1"]}]
}`;

    try {
      const response = await client.chat([
        { role: 'user', content: prompt },
      ]);

      // Extract JSON from response
      let jsonStr = response;
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (jsonMatch) jsonStr = jsonMatch[0];

      const suggestions = JSON.parse(jsonStr);
      return NextResponse.json({ suggestions, rawData: data });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'LLM analysis failed' },
        { status: 500 }
      );
    }
  }

  const ontology = loadTagOntology();
  return NextResponse.json({
    ontology,
    stats: getTagStats(),
    pending: loadPendingTags(),
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { action, ...data } = body;

  try {
    switch (action) {
      case 'addTag': {
        const entry: TagEntry = {
          canonical: data.canonical,
          display: data.display,
          aliases: data.aliases || [],
          domain: data.domain,
          parent: data.parent,
          level: data.level || 2,
        };
        addTag(entry);
        if (data.fromPending) {
          removePendingTag(data.fromPending);
        }
        return NextResponse.json({ success: true });
      }

      case 'deleteTag': {
        deleteTag(data.canonical);
        return NextResponse.json({ success: true });
      }

      case 'addDomain': {
        addDomain(data.key, { display: data.display, color: data.color });
        return NextResponse.json({ success: true });
      }

      case 'acceptPending': {
        const entry: TagEntry = {
          canonical: data.canonical,
          display: data.display,
          aliases: data.aliases || [],
          domain: data.domain,
          parent: data.parent,
          level: data.level || 2,
        };
        addTag(entry);
        removePendingTag(data.raw);
        return NextResponse.json({ success: true });
      }

      case 'rejectPending': {
        removePendingTag(data.raw);
        return NextResponse.json({ success: true });
      }

      case 'runReview': {
        return NextResponse.json(reviewTagCoverage());
      }

      case 'restoreBackup': {
        restoreBackup(data.filename);
        return NextResponse.json({ success: true });
      }

      case 'applyReorganization': {
        applyReorganization(data.changes);
        return NextResponse.json({ success: true });
      }

      case 'addDisplayMap': {
        addRuntimeTagDisplayMap(data.canonical, data.display);
        return NextResponse.json({ success: true });
      }

      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
