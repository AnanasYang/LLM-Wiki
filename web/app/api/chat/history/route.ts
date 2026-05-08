import { NextRequest, NextResponse } from 'next/server';
import {
  listConversations,
  readConversation,
  saveConversation,
  deleteConversation,
  generateConversationId,
  deriveTitle,
  ChatConversation,
} from '@/lib/chat-history';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  if (id) {
    const conv = readConversation(id);
    if (!conv) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    return NextResponse.json({ conversation: conv });
  }

  const conversations = listConversations();
  return NextResponse.json({ conversations });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { id, messages } = body;

  if (!Array.isArray(messages)) {
    return NextResponse.json({ error: 'messages array is required' }, { status: 400 });
  }

  const existing = id ? readConversation(id) : null;
  const convId = id || generateConversationId();
  const title = existing?.title || deriveTitle(messages);

  const conversation: ChatConversation = {
    id: convId,
    title,
    messages,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  saveConversation(conversation);
  return NextResponse.json({ conversation });
}

export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }

  deleteConversation(id);
  return NextResponse.json({ success: true });
}
