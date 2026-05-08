import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { getProjectRoot } from './config';
import { tagDisplayMap as baseMap } from './tag-display';
import { loadTagOntology } from './tags';

const OVERLAY_PATH = join(getProjectRoot(), 'tag-display-overlay.json');

function loadOverlay(): Record<string, string> {
  if (!existsSync(OVERLAY_PATH)) return {};
  try {
    return JSON.parse(readFileSync(OVERLAY_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

export function getRuntimeTagDisplayMap(): Record<string, string> {
  // Priority: ontology (source of truth) > overlay > hardcoded base
  const ontology = loadTagOntology();
  const ontologyMap: Record<string, string> = {};
  for (const tag of ontology.tags) {
    ontologyMap[tag.canonical] = tag.display;
  }
  return { ...baseMap, ...loadOverlay(), ...ontologyMap };
}

export function runtimeTagDisplayName(tag: string): string {
  return getRuntimeTagDisplayMap()[tag] || tag.replace(/-/g, ' ');
}

export function addRuntimeTagDisplayMap(canonical: string, display: string): void {
  const overlay = loadOverlay();
  overlay[canonical] = display;
  writeFileSync(OVERLAY_PATH, JSON.stringify(overlay, null, 2) + '\n');
}
