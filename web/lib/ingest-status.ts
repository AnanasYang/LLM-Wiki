import { readFileSync, writeFileSync, existsSync, statSync } from 'fs';
import { join } from 'path';

const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), '..', 'data');
const STATUS_PATH = join(DATA_DIR, 'ingest-status.json');

export interface IngestStatus {
  active: boolean;
  sourceName: string | null;
  stage: string;
  message: string;
  startedAt: string | null;
  updatedAt: string | null;
  result: {
    pagesCreated: string[];
    pagesUpdated: string[];
  } | null;
  completedPages?: { slug: string; title: string }[];
  current?: number;
  total?: number;
}

const DEFAULT_STATUS: IngestStatus = {
  active: false,
  sourceName: null,
  stage: 'idle',
  message: '',
  startedAt: null,
  updatedAt: null,
  result: null,
  completedPages: [],
};

const STALE_THRESHOLD_MS = 15 * 60 * 1000;

export function readIngestStatus(): IngestStatus {
  if (!existsSync(STATUS_PATH)) return { ...DEFAULT_STATUS };
  try {
    const status = JSON.parse(readFileSync(STATUS_PATH, 'utf-8')) as IngestStatus;

    // Use updatedAt (last status write) for stale detection. If processing is healthy,
    // each stage change triggers a writeIngestStatus, keeping updatedAt fresh.
    const checkpoint = status.updatedAt || status.startedAt;
    if (status.active && checkpoint) {
      const age = Date.now() - new Date(checkpoint).getTime();
      if (age > STALE_THRESHOLD_MS) {
        const stale: IngestStatus = {
          ...DEFAULT_STATUS,
          stage: 'error',
          message: `处理超时（${Math.round(age / 60000)} 分钟无更新）。可能是后端被中断，请重新触发。`,
        };
        writeFileSync(STATUS_PATH, JSON.stringify(stale, null, 2) + '\n');
        return stale;
      }
    }
    return status;
  } catch {
    return { ...DEFAULT_STATUS };
  }
}

export function writeIngestStatus(status: Partial<IngestStatus>): void {
  const current = readIngestStatus();
  const next = { ...current, ...status, updatedAt: new Date().toISOString() };
  writeFileSync(STATUS_PATH, JSON.stringify(next, null, 2) + '\n');
}

export function clearIngestStatus(): void {
  writeFileSync(STATUS_PATH, JSON.stringify(DEFAULT_STATUS, null, 2) + '\n');
}
