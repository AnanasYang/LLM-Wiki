import { NextResponse } from 'next/server';
import { readIngestStatus, clearIngestStatus } from '@/lib/ingest-status';

export async function GET() {
  const status = readIngestStatus();
  return NextResponse.json(status);
}

export async function DELETE() {
  clearIngestStatus();
  return NextResponse.json({ success: true });
}
