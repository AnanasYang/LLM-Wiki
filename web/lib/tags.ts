import { readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from 'fs';
import { join, basename } from 'path';
import { getProjectRoot } from './config';
import { getRuntimeTagDisplayMap } from './tag-display-runtime';

const TAGS_PATH = join(getProjectRoot(), 'tags.yml');
const PENDING_PATH = join(getProjectRoot(), 'tags-pending.yml');
const BACKUP_DIR = join(getProjectRoot(), 'tags-backup');

const COLOR_PALETTE = [
  'blue', 'purple', 'emerald', 'orange', 'amber', 'green',
  'red', 'cyan', 'indigo', 'pink', 'teal', 'yellow',
  'lime', 'sky', 'violet', 'rose', 'fuchsia', 'slate',
];

export const DOMAIN_COLOR_CLASSES: Record<string, string> = {
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 border-blue-200',
  purple: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200 border-purple-200',
  emerald: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200 border-emerald-200',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200 border-orange-200',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 border-amber-200',
  green: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200 border-green-200',
  red: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200 border-red-200',
  cyan: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-200 border-cyan-200',
  indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200 border-indigo-200',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-200 border-pink-200',
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200 border-teal-200',
  yellow: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200 border-yellow-200',
  lime: 'bg-lime-100 text-lime-800 dark:bg-lime-900 dark:text-lime-200 border-lime-200',
  sky: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200 border-sky-200',
  violet: 'bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-200 border-violet-200',
  rose: 'bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-200 border-rose-200',
  fuchsia: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900 dark:text-fuchsia-200 border-fuchsia-200',
  slate: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border-slate-200',
  gray: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200 border-gray-200',
};

export interface TagEntry {
  canonical: string;
  display: string;
  aliases: string[];
  domain: string;
  parent?: string;
  level: number;
}

export interface TagDomain {
  display: string;
  color: string;
}

interface TagOntology {
  version: number;
  updated: string;
  domains: Record<string, TagDomain>;
  tags: TagEntry[];
}

export interface PendingTag {
  raw: string;
  suggestedAt: string;
}

export interface TagStats {
  totalTags: number;
  totalDomains: number;
  pendingCount: number;
  domainDistribution: Record<string, number>;
  levelDistribution: Record<number, number>;
}

let _ontologyCache: TagOntology | null = null;
let _canonicalMap: Map<string, string> | null = null;

export function loadTagOntology(): TagOntology {
  if (_ontologyCache) return _ontologyCache;

  if (!existsSync(TAGS_PATH)) {
    return { version: 1, updated: '', domains: {}, tags: [] };
  }

  const raw = readFileSync(TAGS_PATH, 'utf-8');
  const parsed = parseYaml(raw);
  _ontologyCache = parsed;
  return parsed;
}

export function invalidateTagCache(): void {
  _ontologyCache = null;
  _canonicalMap = null;
}

function buildCanonicalMap(): Map<string, string> {
  if (_canonicalMap) return _canonicalMap;
  const ontology = loadTagOntology();
  const map = new Map<string, string>();

  for (const tag of ontology.tags) {
    map.set(tag.canonical.toLowerCase(), tag.canonical);
    for (const alias of tag.aliases) {
      map.set(alias.toLowerCase().trim(), tag.canonical);
    }
  }

  _canonicalMap = map;
  return map;
}

export function normalizeTags(rawTags: string[]): string[] {
  const map = buildCanonicalMap();
  const normalized = new Set<string>();

  for (const raw of rawTags) {
    const key = raw.toLowerCase().trim();
    const canonical = map.get(key);
    if (canonical) {
      normalized.add(canonical);
    } else {
      logNewTagCandidate(raw);
    }
  }

  return Array.from(normalized);
}

export function normalizeTagsWithAutoExpand(
  rawTags: string[],
  context?: { existingTags?: string[] }
): { known: string[]; created: string[]; rejected: string[] } {
  const ontology = loadTagOntology();
  const map = buildCanonicalMap();
  const known: string[] = [];
  const created: string[] = [];
  const rejected: string[] = [];

  // Infer default domain from existing tags on the page
  let defaultDomain = 'general';
  if (context?.existingTags && context.existingTags.length > 0) {
    const domainCounts: Record<string, number> = {};
    for (const t of context.existingTags) {
      const tagInfo = ontology.tags.find((ot) => ot.canonical === t);
      if (tagInfo) {
        domainCounts[tagInfo.domain] = (domainCounts[tagInfo.domain] || 0) + 1;
      }
    }
    const domains = Object.entries(domainCounts).sort((a, b) => b[1] - a[1]);
    if (domains.length > 0) {
      defaultDomain = domains[0][0];
    }
  }
  // Ensure default domain exists
  if (!ontology.domains[defaultDomain]) {
    ontology.domains[defaultDomain] = {
      display: defaultDomain === 'general' ? '通用' : defaultDomain,
      color: autoAssignColor(ontology),
    };
  }

  const seenNew = new Set<string>();

  for (const raw of rawTags) {
    const key = raw.toLowerCase().trim();
    const canonical = map.get(key);
    if (canonical) {
      known.push(canonical);
      continue;
    }

    // Quality checks for new tag
    const proposedCanonical = key.replace(/[^a-z0-9一-龥]+/g, '-').replace(/^-|-$/g, '');
    if (proposedCanonical.length < 2) {
      rejected.push(raw);
      continue;
    }
    if (seenNew.has(proposedCanonical)) {
      rejected.push(raw);
      continue;
    }
    // Check against existing canonicals (case-insensitive)
    const existingCanonical = ontology.tags.find(
      (t) => t.canonical.toLowerCase() === proposedCanonical
    );
    if (existingCanonical) {
      known.push(existingCanonical.canonical);
      continue;
    }
    // Check substring overlap with existing tags
    const hasOverlap = ontology.tags.some(
      (t) =>
        t.canonical.includes(proposedCanonical) ||
        proposedCanonical.includes(t.canonical)
    );
    if (hasOverlap) {
      rejected.push(raw);
      continue;
    }
    // Limit: max 1 new tag per batch
    if (created.length >= 1) {
      rejected.push(raw);
      continue;
    }

    // Create the new tag
    const display = raw
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
    const entry: TagEntry = {
      canonical: proposedCanonical,
      display: display || proposedCanonical,
      aliases: [raw],
      domain: defaultDomain,
      level: 2,
    };
    ontology.tags.push(entry);
    seenNew.add(proposedCanonical);
    created.push(proposedCanonical);
  }

  if (created.length > 0) {
    ontology.updated = new Date().toISOString().split('T')[0];
    saveTagOntology(ontology);
  }

  return { known, created, rejected };
}

export function getTagDisplay(canonical: string): string {
  const ontology = loadTagOntology();
  const tag = ontology.tags.find((t) => t.canonical === canonical);
  return tag?.display || canonical;
}

export function getTagDomain(canonical: string): string | null {
  const ontology = loadTagOntology();
  const tag = ontology.tags.find((t) => t.canonical === canonical);
  return tag?.domain || null;
}

export function getTagInfo(canonical: string): TagEntry | undefined {
  const ontology = loadTagOntology();
  return ontology.tags.find((t) => t.canonical === canonical);
}

export function getDomainColorClass(domain: string): string {
  const ontology = loadTagOntology();
  const colorKey = ontology.domains[domain]?.color || 'gray';
  return DOMAIN_COLOR_CLASSES[colorKey] || DOMAIN_COLOR_CLASSES.gray;
}

// ---- Backup & Restore ----

export interface BackupEntry {
  filename: string;
  timestamp: string;
  version: number;
}

export function backupTagOntology(): void {
  if (!existsSync(TAGS_PATH)) return;
  if (!existsSync(BACKUP_DIR)) mkdirSync(BACKUP_DIR, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = join(BACKUP_DIR, `tags-${timestamp}.yml`);
  copyFileSync(TAGS_PATH, backupPath);
}

export function listBackups(): BackupEntry[] {
  if (!existsSync(BACKUP_DIR)) return [];
  const files = readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.yml') && f.startsWith('tags-'))
    .sort((a, b) => b.localeCompare(a));
  return files.map((f) => {
    const timestamp = f.replace('tags-', '').replace('.yml', '');
    return { filename: f, timestamp, version: 1 };
  });
}

export function restoreBackup(filename: string): void {
  const backupPath = join(BACKUP_DIR, filename);
  if (!existsSync(backupPath)) throw new Error('Backup not found');
  copyFileSync(backupPath, TAGS_PATH);
  invalidateTagCache();
}

export function formatTagPrompt(): string {
  const ontology = loadTagOntology();
  const lines: string[] = [];

  for (const tag of ontology.tags) {
    const indent = '  '.repeat(tag.level - 1);
    lines.push(`${indent}- ${tag.canonical} (${tag.display}) [L${tag.level}]`);
  }

  return lines.join('\n');
}

// ---- Pending tag management ----

export function loadPendingTags(): PendingTag[] {
  if (!existsSync(PENDING_PATH)) return [];
  const raw = readFileSync(PENDING_PATH, 'utf-8');
  const pending: PendingTag[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^-\s*"([^"]+)"\s*#\s*suggested at (.+)$/);
    if (match) {
      pending.push({ raw: match[1], suggestedAt: match[2] });
    }
  }
  return pending;
}

export function removePendingTag(raw: string): void {
  if (!existsSync(PENDING_PATH)) return;
  const rawContent = readFileSync(PENDING_PATH, 'utf-8');
  const lines = rawContent.split('\n').filter((line) => !line.includes(`"${raw}"`));
  writeFileSync(PENDING_PATH, lines.join('\n'));
}

function logNewTagCandidate(raw: string): void {
  const entry = `- "${raw}" # suggested at ${new Date().toISOString()}\n`;
  if (existsSync(PENDING_PATH)) {
    const existing = readFileSync(PENDING_PATH, 'utf-8');
    if (!existing.includes(`"${raw}"`)) {
      writeFileSync(PENDING_PATH, existing + entry);
    }
  } else {
    writeFileSync(PENDING_PATH, '# Pending tag candidates (review and add to tags.yml)\n' + entry);
  }
}

// ---- Tag CRUD ----

function autoAssignColor(ontology: TagOntology): string {
  const usedColors = new Set(Object.values(ontology.domains).map((d) => d.color));
  for (const color of COLOR_PALETTE) {
    if (!usedColors.has(color)) return color;
  }
  // All colors used, cycle back
  const index = Object.keys(ontology.domains).length % COLOR_PALETTE.length;
  return COLOR_PALETTE[index];
}

export function saveTagOntology(ontology: TagOntology): void {
  // Auto-assign colors for domains that don't have one
  for (const [key, domain] of Object.entries(ontology.domains)) {
    if (!domain.color || !DOMAIN_COLOR_CLASSES[domain.color]) {
      domain.color = autoAssignColor(ontology);
    }
  }

  backupTagOntology();

  const lines: string[] = [];
  lines.push(`version: ${ontology.version}`);
  lines.push(`updated: '${ontology.updated}'`);
  lines.push('');
  lines.push('domains:');
  for (const [key, domain] of Object.entries(ontology.domains)) {
    lines.push(`  ${key}:`);
    lines.push(`    display: '${domain.display}'`);
    lines.push(`    color: ${domain.color}`);
  }
  lines.push('');
  lines.push('tags:');
  for (const tag of ontology.tags) {
    lines.push(`  - canonical: ${tag.canonical}`);
    lines.push(`    display: '${tag.display}'`);
    lines.push(`    aliases: [${tag.aliases.map((a) => `'${a}'`).join(', ')}]`);
    lines.push(`    domain: ${tag.domain}`);
    if (tag.parent) lines.push(`    parent: ${tag.parent}`);
    lines.push(`    level: ${tag.level}`);
  }
  writeFileSync(TAGS_PATH, lines.join('\n') + '\n');
  invalidateTagCache();
}

export function addTag(entry: TagEntry): void {
  const ontology = loadTagOntology();
  const existing = ontology.tags.findIndex((t) => t.canonical === entry.canonical);
  if (existing >= 0) {
    ontology.tags[existing] = entry;
  } else {
    ontology.tags.push(entry);
  }
  ontology.updated = new Date().toISOString().split('T')[0];
  saveTagOntology(ontology);
}

export function deleteTag(canonical: string): void {
  const ontology = loadTagOntology();
  ontology.tags = ontology.tags.filter((t) => t.canonical !== canonical);
  ontology.updated = new Date().toISOString().split('T')[0];
  saveTagOntology(ontology);
}

export function addDomain(key: string, domain: TagDomain): void {
  const ontology = loadTagOntology();
  if (!domain.color || !DOMAIN_COLOR_CLASSES[domain.color]) {
    domain.color = autoAssignColor(ontology);
  }
  ontology.domains[key] = domain;
  ontology.updated = new Date().toISOString().split('T')[0];
  saveTagOntology(ontology);
}

// ---- Stats ----

export function getTagStats(): TagStats {
  const ontology = loadTagOntology();
  const pending = loadPendingTags();
  const domainDistribution: Record<string, number> = {};
  const levelDistribution: Record<number, number> = {};

  for (const tag of ontology.tags) {
    domainDistribution[tag.domain] = (domainDistribution[tag.domain] || 0) + 1;
    levelDistribution[tag.level] = (levelDistribution[tag.level] || 0) + 1;
  }

  return {
    totalTags: ontology.tags.length,
    totalDomains: Object.keys(ontology.domains).length,
    pendingCount: pending.length,
    domainDistribution,
    levelDistribution,
  };
}

// ---- Review: scan all wiki pages for untagged/unknown tags ----

export function reviewUnknownTags(): { raw: string; pages: string[] }[] {
  const { listWikiPages } = require('./fs-utils');
  const pages = listWikiPages() as Array<{ slug: string; tags: string[] }>;
  const ontology = loadTagOntology();
  const known = new Set(ontology.tags.map((t) => t.canonical));

  const unknownMap = new Map<string, string[]>();
  for (const page of pages) {
    for (const tag of page.tags || []) {
      if (!known.has(tag)) {
        const arr = unknownMap.get(tag) || [];
        arr.push(page.slug);
        unknownMap.set(tag, arr);
      }
    }
  }

  return Array.from(unknownMap.entries()).map(([raw, pages]) => ({ raw, pages }));
}

export interface TagReviewResult {
  unknowns: { raw: string; pages: string[] }[];
  displayMapGaps: { canonical: string; display: string }[];
}

export function reviewTagCoverage(): TagReviewResult {
  const unknowns = reviewUnknownTags();

  const ontology = loadTagOntology();
  const runtimeMap = getRuntimeTagDisplayMap();
  const displayMapGaps = ontology.tags
    .filter((t) => !runtimeMap[t.canonical])
    .map((t) => ({ canonical: t.canonical, display: t.display }));

  return { unknowns, displayMapGaps };
}

// ---- Reorganization analysis: prepare data for LLM review ----

export interface ReorganizationData {
  ontology: TagOntology;
  tagUsage: Record<string, { count: number; pages: string[] }>;
  potentialIssues: {
    orphans: string[];                    // tags with no parent but level > 1
    leafParents: string[];                // tags that are parent but have no children
    overusedDomains: string[];            // domains with >50% of tags
    underusedDomains: string[];           // domains with 1-2 tags
    duplicateConcepts: Array<{ a: string; b: string; reason: string }>;
    emptyDomains: string[];               // domains with 0 tags
  };
  domainMetrics: Record<string, {
    display: string;
    totalTags: number;
    l1Count: number;
    l2Count: number;
    l3Count: number;
    avgUsage: number;
    hotTags: Array<{ canonical: string; count: number }>;
    coldTags: Array<{ canonical: string; count: number }>;
  }>;
  domainCoOccurrence: Array<{
    domainA: string;
    domainB: string;
    coOccurrenceCount: number;
    pages: string[];
  }>;
}

export function prepareReorganizationData(): ReorganizationData {
  const { listWikiPages } = require('./fs-utils');
  const ontology = loadTagOntology();
  const pages = listWikiPages() as Array<{ slug: string; tags: string[]; title: string }>;

  // Count tag usage across all pages
  const tagUsage: Record<string, { count: number; pages: string[] }> = {};
  for (const page of pages) {
    for (const tag of page.tags || []) {
      if (!tagUsage[tag]) tagUsage[tag] = { count: 0, pages: [] };
      tagUsage[tag].count++;
      tagUsage[tag].pages.push(page.slug);
    }
  }

  const tagCanonicals = new Set(ontology.tags.map((t) => t.canonical));
  const parentSet = new Set(ontology.tags.map((t) => t.parent).filter(Boolean) as string[]);

  const orphans = ontology.tags
    .filter((t) => t.level > 1 && !t.parent)
    .map((t) => t.canonical);

  const leafParents = Array.from(parentSet).filter(
    (p) => !ontology.tags.some((t) => t.canonical === p)
  );

  const domainCounts: Record<string, number> = {};
  for (const tag of ontology.tags) {
    domainCounts[tag.domain] = (domainCounts[tag.domain] || 0) + 1;
  }
  const totalTags = ontology.tags.length;
  const overusedDomains = Object.entries(domainCounts)
    .filter(([, count]) => count > totalTags * 0.5)
    .map(([domain]) => domain);
  const underusedDomains = Object.entries(domainCounts)
    .filter(([, count]) => count <= 2)
    .map(([domain]) => domain);

  // Empty domains: defined in ontology but have 0 tags
  const emptyDomains = Object.keys(ontology.domains).filter(
    (d) => !domainCounts[d]
  );

  // Heuristic duplicate detection: tags with same aliases or substring overlap
  const duplicateConcepts: Array<{ a: string; b: string; reason: string }> = [];
  for (let i = 0; i < ontology.tags.length; i++) {
    for (let j = i + 1; j < ontology.tags.length; j++) {
      const a = ontology.tags[i];
      const b = ontology.tags[j];
      const sharedAliases = a.aliases.filter((al) =>
        b.aliases.some((bl) => bl.toLowerCase() === al.toLowerCase())
      );
      if (sharedAliases.length > 0) {
        duplicateConcepts.push({
          a: a.canonical,
          b: b.canonical,
          reason: `shared aliases: ${sharedAliases.join(', ')}`,
        });
      } else if (
        a.canonical.includes(b.canonical) ||
        b.canonical.includes(a.canonical)
      ) {
        duplicateConcepts.push({
          a: a.canonical,
          b: b.canonical,
          reason: 'substring overlap',
        });
      }
    }
  }

  // ---- Domain-level metrics ----
  const domainMetrics: ReorganizationData['domainMetrics'] = {};
  for (const [key, domain] of Object.entries(ontology.domains)) {
    const domainTags = ontology.tags.filter((t) => t.domain === key);
    const l1Count = domainTags.filter((t) => t.level === 1).length;
    const l2Count = domainTags.filter((t) => t.level === 2).length;
    const l3Count = domainTags.filter((t) => t.level === 3).length;

    const tagUsages = domainTags
      .map((t) => ({ canonical: t.canonical, count: tagUsage[t.canonical]?.count || 0 }))
      .sort((a, b) => b.count - a.count);

    const totalUsage = tagUsages.reduce((sum, t) => sum + t.count, 0);
    const avgUsage = domainTags.length > 0 ? totalUsage / domainTags.length : 0;

    domainMetrics[key] = {
      display: domain.display,
      totalTags: domainTags.length,
      l1Count,
      l2Count,
      l3Count,
      avgUsage: Math.round(avgUsage * 10) / 10,
      hotTags: tagUsages.slice(0, 3),
      coldTags: tagUsages.filter((t) => t.count === 0).slice(0, 3),
    };
  }

  // ---- Domain co-occurrence: which domains appear together on same pages ----
  const coOccurMap = new Map<string, { count: number; pages: string[] }>();
  for (const page of pages) {
    const pageDomains = new Set<string>();
    for (const tag of page.tags || []) {
      const tagInfo = ontology.tags.find((t) => t.canonical === tag);
      if (tagInfo) pageDomains.add(tagInfo.domain);
    }
    const domainList = Array.from(pageDomains).sort();
    for (let i = 0; i < domainList.length; i++) {
      for (let j = i + 1; j < domainList.length; j++) {
        const pairKey = `${domainList[i]}|${domainList[j]}`;
        const existing = coOccurMap.get(pairKey);
        if (existing) {
          existing.count++;
          existing.pages.push(page.slug);
        } else {
          coOccurMap.set(pairKey, { count: 1, pages: [page.slug] });
        }
      }
    }
  }
  const domainCoOccurrence = Array.from(coOccurMap.entries())
    .map(([key, val]) => {
      const [domainA, domainB] = key.split('|');
      return { domainA, domainB, coOccurrenceCount: val.count, pages: val.pages.slice(0, 5) };
    })
    .sort((a, b) => b.coOccurrenceCount - a.coOccurrenceCount);

  return {
    ontology,
    tagUsage,
    potentialIssues: {
      orphans,
      leafParents,
      overusedDomains,
      underusedDomains,
      duplicateConcepts,
      emptyDomains,
    },
    domainMetrics,
    domainCoOccurrence,
  };
}

export function applyReorganization(changes: {
  tagsToMerge?: Array<{ source: string; target: string }>;
  tagsToDelete?: string[];
  tagsToMove?: Array<{ canonical: string; newDomain: string; newParent?: string; newLevel?: number }>;
  domainsToRename?: Array<{ oldKey: string; newKey: string; newDisplay?: string }>;
  domainsToDelete?: string[];
  domainsToSplit?: Array<{
    oldKey: string;
    newDomains: Array<{ key: string; display: string }>;
    tagAssignments: Record<string, string>;
  }>;
}): void {
  const ontology = loadTagOntology();
  const { listWikiPages, writeWikiPage, readWikiPage } = require('./fs-utils');

  // 1. Merge tags: update all wiki pages, then delete source tag
  if (changes.tagsToMerge) {
    for (const { source, target } of changes.tagsToMerge) {
      const pages = listWikiPages() as Array<{ slug: string; tags: string[] }>;
      for (const page of pages) {
        if (page.tags.includes(source)) {
          const existing = readWikiPage(page.slug);
          if (existing) {
            const newTags = page.tags
              .filter((t) => t !== source)
              .concat(target)
              .filter((v, i, a) => a.indexOf(v) === i);
            writeWikiPage(page.slug, { ...existing, tags: newTags });
          }
        }
      }
      // Remove source tag from ontology
      ontology.tags = ontology.tags.filter((t) => t.canonical !== source);
    }
  }

  // 2. Delete tags
  if (changes.tagsToDelete) {
    for (const canonical of changes.tagsToDelete) {
      ontology.tags = ontology.tags.filter((t) => t.canonical !== canonical);
      // Also remove from wiki pages
      const pages = listWikiPages() as Array<{ slug: string; tags: string[] }>;
      for (const page of pages) {
        if (page.tags.includes(canonical)) {
          const existing = readWikiPage(page.slug);
          if (existing) {
            writeWikiPage(page.slug, {
              ...existing,
              tags: page.tags.filter((t) => t !== canonical),
            });
          }
        }
      }
    }
  }

  // 3. Move tags (change domain/parent/level)
  if (changes.tagsToMove) {
    for (const { canonical, newDomain, newParent, newLevel } of changes.tagsToMove) {
      const tag = ontology.tags.find((t) => t.canonical === canonical);
      if (tag) {
        if (newDomain) tag.domain = newDomain;
        if (newParent !== undefined) tag.parent = newParent;
        if (newLevel !== undefined) tag.level = newLevel;
      }
    }
  }

  // 4. Rename domains
  if (changes.domainsToRename) {
    for (const { oldKey, newKey, newDisplay } of changes.domainsToRename) {
      if (ontology.domains[oldKey]) {
        ontology.domains[newKey] = {
          ...ontology.domains[oldKey],
          display: newDisplay || ontology.domains[oldKey].display,
        };
        if (oldKey !== newKey) {
          delete ontology.domains[oldKey];
        }
        // Update all tags in this domain
        for (const tag of ontology.tags) {
          if (tag.domain === oldKey) tag.domain = newKey;
        }
      }
    }
  }

  // 5. Delete domains (only if empty)
  if (changes.domainsToDelete) {
    for (const key of changes.domainsToDelete) {
      const hasTags = ontology.tags.some((t) => t.domain === key);
      if (!hasTags) {
        delete ontology.domains[key];
      }
    }
  }

  // 6. Split domains: create new domains and reassign tags
  if (changes.domainsToSplit) {
    for (const split of changes.domainsToSplit) {
      // Create new domains with auto-assigned colors
      for (const nd of split.newDomains) {
        if (!ontology.domains[nd.key]) {
          ontology.domains[nd.key] = {
            display: nd.display,
            color: autoAssignColor(ontology),
          };
        }
      }
      // Reassign tags
      for (const [tagCanonical, newDomain] of Object.entries(split.tagAssignments)) {
        const tag = ontology.tags.find((t) => t.canonical === tagCanonical);
        if (tag) {
          tag.domain = newDomain;
        }
      }
      // Remove old domain if now empty
      const stillHasTags = ontology.tags.some((t) => t.domain === split.oldKey);
      if (!stillHasTags) {
        delete ontology.domains[split.oldKey];
      }
    }
  }

  ontology.updated = new Date().toISOString().split('T')[0];
  saveTagOntology(ontology);
}

// Simple YAML parser for our controlled format
function parseYaml(raw: string): TagOntology {
  const lines = raw.split('\n');
  const result: TagOntology = { version: 1, updated: '', domains: {}, tags: [] };
  let mode: 'root' | 'domains' | 'tags' = 'root';
  let currentTag: Partial<TagEntry> | null = null;
  let currentDomainKey = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('#') || trimmed === '') continue;

    if (trimmed === 'domains:') {
      mode = 'domains';
      continue;
    }
    if (trimmed === 'tags:') {
      mode = 'tags';
      continue;
    }

    if (mode === 'root') {
      const versionMatch = trimmed.match(/^version:\s*(\d+)/);
      if (versionMatch) result.version = parseInt(versionMatch[1]);
      const updatedMatch = trimmed.match(/^updated:\s*(.+)/);
      if (updatedMatch) result.updated = updatedMatch[1].replace(/^['"]|['"]$/g, '');
    }

    if (mode === 'domains') {
      const keyMatch = trimmed.match(/^([\w-]+):$/);
      if (keyMatch) {
        currentDomainKey = keyMatch[1];
        result.domains[currentDomainKey] = { display: '', color: '' };
      } else if (currentDomainKey) {
        const displayMatch = trimmed.match(/^display:\s*(.+)/);
        if (displayMatch) result.domains[currentDomainKey].display = displayMatch[1].replace(/^['"]|['"]$/g, '');
        const colorMatch = trimmed.match(/^color:\s*(.+)/);
        if (colorMatch) result.domains[currentDomainKey].color = colorMatch[1];
      }
    }

    if (mode === 'tags') {
      const itemMatch = trimmed.match(/^-\s+canonical:\s*(.+)/);
      if (itemMatch) {
        if (currentTag && currentTag.canonical) {
          result.tags.push(currentTag as TagEntry);
        }
        currentTag = { canonical: itemMatch[1].replace(/^['"]|['"]$/g, ''), aliases: [] };
      } else if (currentTag) {
        const displayMatch = trimmed.match(/^display:\s*(.+)/);
        if (displayMatch) currentTag.display = displayMatch[1].replace(/^['"]|['"]$/g, '');
        const aliasesMatch = trimmed.match(/^aliases:\s*\[(.*)\]/);
        if (aliasesMatch) {
          currentTag.aliases = aliasesMatch[1]
            .split(',')
            .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
            .filter(Boolean);
        }
        const domainMatch = trimmed.match(/^domain:\s*(.+)/);
        if (domainMatch) currentTag.domain = domainMatch[1];
        const parentMatch = trimmed.match(/^parent:\s*(.+)/);
        if (parentMatch) currentTag.parent = parentMatch[1];
        const levelMatch = trimmed.match(/^level:\s*(\d+)/);
        if (levelMatch) currentTag.level = parseInt(levelMatch[1]);
      }
    }
  }

  if (currentTag && currentTag.canonical) {
    result.tags.push(currentTag as TagEntry);
  }

  return result;
}

// ---- Batch tag matching for historical documents ----

export interface BatchMatchResult {
  slug: string;
  title: string;
  previousTags: string[];
  newTags: string[];
  method: 'local-match' | 'llm-infer';
}

export function batchMatchTagsLocal(scope: 'empty-only' | 'all', types?: string[]): BatchMatchResult[] {
  const { listWikiPages, writeWikiPage, readWikiPage } = require('./fs-utils');
  const ontology = loadTagOntology();
  const pages = listWikiPages() as Array<{ slug: string; title: string; type: string; content: string; tags: string[] }>;
  const results: BatchMatchResult[] = [];

  for (const page of pages) {
    // Skip index/log unless explicitly included
    if (page.type === 'index' || page.type === 'log') continue;
    // Type filter
    if (types && types.length > 0 && !types.includes(page.type)) continue;

    const previousTags = page.tags || [];

    if (scope === 'empty-only' && previousTags.length > 0) continue;

    const matched = new Set<string>();
    const contentLower = (page.title + ' ' + page.content).toLowerCase();

    for (const tag of ontology.tags) {
      const keywords = [tag.canonical.toLowerCase(), tag.display.toLowerCase(), ...tag.aliases.map(a => a.toLowerCase())];
      // Use word boundary matching to reduce false positives
      for (const kw of keywords) {
        if (kw.length < 2) continue;
        const pattern = new RegExp(`(?:^|[^a-z0-9一-龥])${escapeRegExp(kw)}(?:[^a-z0-9一-龥]|$)`, 'i');
        if (pattern.test(contentLower)) {
          matched.add(tag.canonical);
          break;
        }
      }
    }

    const newTags = Array.from(matched);
    if (newTags.length > 0) {
      // Merge with existing tags (incremental)
      const merged = [...new Set([...previousTags, ...newTags])];
      const existing = readWikiPage(page.slug);
      if (existing) {
        writeWikiPage(page.slug, { ...existing, tags: merged });
      }
    }

    results.push({
      slug: page.slug,
      title: page.title,
      previousTags,
      newTags,
      method: 'local-match',
    });
  }

  return results;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
