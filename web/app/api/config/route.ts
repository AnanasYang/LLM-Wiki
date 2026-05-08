import { NextRequest, NextResponse } from 'next/server';
import { loadConfig, saveConfig } from '@/lib/config';
import { testLLMConnection } from '@/lib/llm';
import { AppConfig } from '@/types';

export async function GET() {
  const config = loadConfig();
  if (!config) {
    return NextResponse.json({ config: null });
  }
  return NextResponse.json({
    config: {
      llm: {
        provider: config.llm.provider,
        baseUrl: config.llm.baseUrl,
        model: config.llm.model,
        apiKey: config.llm.apiKey ? '••••••••' : '',
      },
      passcode: config.passcode ? '••••••••' : undefined,
    },
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const existing = loadConfig();

  const config: AppConfig = {
    llm: {
      provider: body.llm.provider,
      baseUrl: body.llm.baseUrl,
      apiKey: body.llm.apiKey === '••••••••' ? (existing?.llm.apiKey || '') : body.llm.apiKey,
      model: body.llm.model,
    },
    passcode: body.passcode === '••••••••' ? existing?.passcode : body.passcode,
  };

  saveConfig(config);
  return NextResponse.json({ success: true });
}

export async function PUT(request: NextRequest) {
  const body = await request.json();
  const existing = loadConfig();

  // Support testing before saving: use body config directly,
  // fallback to saved config only when body sends mask placeholder
  const testConfig = {
    provider: body.llm?.provider || existing?.llm.provider || 'openai-compatible',
    baseUrl: body.llm?.baseUrl || existing?.llm.baseUrl || '',
    model: body.llm?.model || existing?.llm.model || '',
    apiKey:
      body.llm?.apiKey === '••••••••'
        ? (existing?.llm.apiKey || '')
        : (body.llm?.apiKey || existing?.llm.apiKey || ''),
  };

  if (!testConfig.apiKey) {
    return NextResponse.json({ ok: false, error: 'API Key is empty' });
  }
  if (!testConfig.baseUrl) {
    return NextResponse.json({ ok: false, error: 'Base URL is empty' });
  }
  if (!testConfig.model) {
    return NextResponse.json({ ok: false, error: 'Model name is empty' });
  }

  const { ok, error } = await testLLMConnection(testConfig as any);
  return NextResponse.json({ ok, error });
}
