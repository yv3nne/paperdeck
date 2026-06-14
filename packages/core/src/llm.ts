import type { EffortLevel, ModelSlot } from './types.js';

/**
 * Provider-agnostic chat call. The app routes each task to an effort level
 * (quick = definitions/tool-calls, standard = summaries/flashcards,
 * deep = long-context fact checking / coherence passes) and settings map
 * each level to a provider+model+key. Dependency-free: plain fetch.
 */

export interface LlmRequest {
  system?: string;
  prompt: string;
  maxTokens?: number;
  json?: boolean;
}

export class LlmError extends Error {
  constructor(msg: string, public status?: number) {
    super(msg);
  }
}

/**
 * Refuse to send API keys / prompts over a cleartext connection. HTTPS is
 * required for any remote host; plain http is tolerated only for loopback
 * (a local Ollama / self-hosted gateway on the same machine).
 */
function assertSecureUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new LlmError(`Invalid endpoint URL: ${url}`);
  }
  if (u.protocol === 'https:') return;
  const loopback =
    u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1';
  if (u.protocol === 'http:' && loopback) return;
  throw new LlmError(
    `Refusing to send credentials over an insecure connection (${u.protocol}//${u.hostname}). Use https://.`,
  );
}

export async function complete(slot: ModelSlot, req: LlmRequest): Promise<string> {
  const max = req.maxTokens ?? 2048;
  switch (slot.provider) {
    case 'anthropic': {
      const url = (slot.baseUrl ?? 'https://api.anthropic.com') + '/v1/messages';
      assertSecureUrl(url);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': slot.apiKey ?? '',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: slot.model,
          max_tokens: max,
          system: req.system,
          messages: [{ role: 'user', content: req.prompt }],
        }),
      });
      if (!res.ok) throw new LlmError(await res.text(), res.status);
      const data = (await res.json()) as any;
      return data.content?.map((b: any) => b.text ?? '').join('') ?? '';
    }
    case 'openai':
    case 'mistral':
    case 'ollama': {
      const base =
        slot.baseUrl ??
        (slot.provider === 'openai'
          ? 'https://api.openai.com/v1'
          : slot.provider === 'mistral'
            ? 'https://api.mistral.ai/v1'
            : 'http://localhost:11434/v1');
      const url = base + '/chat/completions';
      assertSecureUrl(url);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(slot.apiKey ? { authorization: `Bearer ${slot.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: slot.model,
          max_tokens: max,
          ...(req.json ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            ...(req.system ? [{ role: 'system', content: req.system }] : []),
            { role: 'user', content: req.prompt },
          ],
        }),
      });
      if (!res.ok) throw new LlmError(await res.text(), res.status);
      const data = (await res.json()) as any;
      return data.choices?.[0]?.message?.content ?? '';
    }
    case 'gemini': {
      const base = slot.baseUrl ?? 'https://generativelanguage.googleapis.com';
      const url = `${base}/v1beta/models/${slot.model}:generateContent?key=${slot.apiKey}`;
      assertSecureUrl(url);
      const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
            contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
            generationConfig: { maxOutputTokens: max },
          }),
        },
      );
      if (!res.ok) throw new LlmError(await res.text(), res.status);
      const data = (await res.json()) as any;
      return (
        data.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? ''
      );
    }
  }
}

export function pickSlot(
  models: Record<EffortLevel, ModelSlot | null>,
  level: EffortLevel,
): ModelSlot {
  // Fall back gracefully so one configured slot is enough to use the app.
  const order: EffortLevel[] =
    level === 'deep'
      ? ['deep', 'standard', 'quick']
      : level === 'standard'
        ? ['standard', 'deep', 'quick']
        : ['quick', 'standard', 'deep'];
  for (const l of order) {
    const s = models[l];
    if (s) return s;
  }
  throw new LlmError(
    'No model configured. Add one under Settings → Models for at least one effort level.',
  );
}
