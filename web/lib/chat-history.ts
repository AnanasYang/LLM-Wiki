import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'fs';
import { join } from 'path';
import { getProjectRoot } from './config';
import { ChatMessage } from '@/types';

const CHAT_DIR = join(getProjectRoot(), 'chat');

export interface ChatConversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatConversationMeta {
  id: string;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

function ensureChatDir(): void {
  if (!existsSync(CHAT_DIR)) mkdirSync(CHAT_DIR, { recursive: true });
}

function getPath(id: string): string {
  return join(CHAT_DIR, `${id}.json`);
}

export function listConversations(): ChatConversationMeta[] {
  ensureChatDir();
  const files = readdirSync(CHAT_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const id = f.replace('.json', '');
      const conv = readConversation(id);
      if (!conv) return null;
      return {
        id: conv.id,
        title: conv.title,
        messageCount: conv.messages.length,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt,
      };
    })
    .filter(Boolean) as ChatConversationMeta[];

  return files.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function readConversation(id: string): ChatConversation | null {
  const path = getPath(id);
  if (!existsSync(path)) return null;
  try {
    const raw = readFileSync(path, 'utf-8');
    return JSON.parse(raw) as ChatConversation;
  } catch {
    return null;
  }
}

export function saveConversation(conversation: ChatConversation): void {
  ensureChatDir();
  const path = getPath(conversation.id);
  writeFileSync(path, JSON.stringify(conversation, null, 2));
}

export function deleteConversation(id: string): void {
  const path = getPath(id);
  if (existsSync(path)) unlinkSync(path);
}

export function generateConversationId(): string {
  return `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function deriveTitle(messages: ChatMessage[]): string {
  const firstUserMsg = messages.find((m) => m.role === 'user');
  if (firstUserMsg) {
    const text = firstUserMsg.content.slice(0, 40);
    return text.length < firstUserMsg.content.length ? text + '…' : text;
  }
  return '新对话';
}
