import { SpeechError, type SpeechLanguage } from '../../types/speech';

export interface ServerHealth {
  ok: boolean;
  engine: string;
  device: string;
  modes: Record<string, { model: string; language: string; loaded: boolean; loading: boolean; error: string | null }>;
  suggest?: { enabled: boolean; backend: string; model?: string };
  report?: { enabled: boolean; backend: string; model?: string };
  icd?: { enabled: boolean; source?: string; release?: string | null };
}

export interface SentenceSuggestion {
  id: string;
  text: string;
  reason: string;
}

export interface ServerTranscription {
  text: string;
  segments: Array<{ start: number; end: number; text: string }>;
  model: string;
  processing_ms: number;
}

export const LANGUAGE_TO_MODE: Record<SpeechLanguage, 'en' | 'hi' | 'hinglish'> = {
  'en-IN': 'en',
  'hi-IN': 'hi',
  hinglish: 'hinglish',
};

function b64utf8(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

const TRANSCRIBE_TIMEOUT_MS = 180_000;
// A report on a laptop can take a minute or two (the model may need loading first).
const REPORT_TIMEOUT_MS = 330_000;

function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

import type { ConsultationMode, IcdResult, ServerReport } from '../../types/report';

/** HTTP client for speech-server/server.py. The token is entered by the user and stays in this browser. */
export class SpeechServerClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 30000,
  ) {}

  private url(path: string) {
    return this.baseUrl.replace(/\/+$/, '') + path;
  }

  private async request(path: string, init: RequestInit, signal?: AbortSignal, timeoutMs?: number): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs ?? this.timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      return await fetch(this.url(path), {
        ...init,
        signal: controller.signal,
        headers: { Authorization: `Bearer ${this.token}`, ...(init.headers ?? {}) },
      });
    } catch {
      if (signal?.aborted) throw new SpeechError('aborted', 'Cancelled.');
      if (timedOut)
        throw new SpeechError(
          'network',
          'The speech server took too long to answer. The first recording after starting the server is slow while the model loads; try again in a minute.',
        );
      // Browsers allow https pages to call http://localhost, so only warn for other hosts.
      if (location.protocol === 'https:' && this.baseUrl.startsWith('http:') && !isLoopback(this.baseUrl))
        throw new SpeechError('network', 'This page is https, so the browser blocks an http speech server. Use an https server URL (see README).');
      throw new SpeechError('network', `Cannot reach the speech server at ${this.baseUrl}.`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private async fail(res: Response): Promise<never> {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    const msg = body?.error?.message ?? `Speech server error (HTTP ${res.status}).`;
    if (res.status === 401) throw new SpeechError('auth', 'The speech server rejected the access token. Check it in Voice settings.');
    if (res.status === 429) throw new SpeechError('server', 'busy');
    throw new SpeechError(res.status >= 500 ? 'server' : 'unknown', msg);
  }

  async health(): Promise<ServerHealth> {
    const res = await this.request('/v1/health', { method: 'GET' });
    if (!res.ok) await this.fail(res);
    return (await res.json()) as ServerHealth;
  }

  /** Sentence check on the server's local language model. */
  async suggest(
    language: SpeechLanguage,
    sentences: Array<{ id: string; text: string }>,
    options: { context?: string[]; medicines?: string[]; signal?: AbortSignal } = {},
  ): Promise<SentenceSuggestion[]> {
    const res = await this.request(
      '/v1/suggest',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, sentences, context: options.context ?? [], medicines: options.medicines ?? [] }),
      },
      options.signal,
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      if (res.status === 401) throw new SpeechError('auth', 'The speech server rejected the access token.');
      const code = body?.error?.code;
      throw new SpeechError(
        code === 'suggest_disabled' || code === 'suggest_unavailable' ? 'not-configured' : 'server',
        body?.error?.message ?? `Sentence check failed (HTTP ${res.status}).`,
      );
    }
    return ((await res.json()) as { suggestions: SentenceSuggestion[] }).suggestions;
  }

  /** Drafts a consultation report from the transcript on the server's local language model. */
  async report(
    language: SpeechLanguage,
    transcript: string,
    options: { medicines?: string[]; signal?: AbortSignal; mode?: ConsultationMode } = {},
  ): Promise<{ report: ServerReport; model: string | null; llm_ms: number }> {
    const res = await this.request(
      '/v1/report',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, transcript, medicines: options.medicines ?? [], mode: options.mode ?? 'dictation' }),
      },
      options.signal,
      REPORT_TIMEOUT_MS,
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      if (res.status === 401) throw new SpeechError('auth', 'The speech server rejected the access token.');
      if (res.status === 404) throw new SpeechError('not-configured', 'This speech server is too old for reports. Update it (git pull) and restart it.');
      const code = body?.error?.code;
      throw new SpeechError(
        code === 'report_disabled' || code === 'report_unavailable' ? 'not-configured' : 'server',
        body?.error?.message ?? `Report failed (HTTP ${res.status}).`,
      );
    }
    return (await res.json()) as { report: ServerReport; model: string | null; llm_ms: number };
  }

  /** ICD-11 codes for a diagnosis phrase (only the phrase is sent). */
  async icdSearch(q: string, signal?: AbortSignal): Promise<IcdResult[]> {
    const res = await this.request(`/v1/icd/search?${new URLSearchParams({ q })}`, { method: 'GET' }, signal, 20_000);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      if (res.status === 401) throw new SpeechError('auth', 'The speech server rejected the access token.');
      if (res.status === 404 || body?.error?.code === 'icd_not_configured')
        throw new SpeechError('not-configured', body?.error?.message ?? 'Update the speech server (git pull) to use ICD-11 codes.');
      throw new SpeechError('server', body?.error?.message ?? `ICD-11 search failed (HTTP ${res.status}).`);
    }
    return ((await res.json()) as { results: IcdResult[] }).results;
  }

  /** Translates report text items (English) into Hindi on the server's local language model. */
  async translate(
    items: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ items: Record<string, string>; kept_english: string[]; model: string | null }> {
    const res = await this.request(
      '/v1/translate',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: 'hi', items }) },
      signal,
      REPORT_TIMEOUT_MS,
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (res.status === 401) throw new SpeechError('auth', 'The speech server rejected the access token.');
      if (res.status === 404) throw new SpeechError('not-configured', 'This speech server is too old for translation. Update it (git pull) and restart it.');
      throw new SpeechError('server', body?.error?.message ?? `Translation failed (HTTP ${res.status}).`);
    }
    return (await res.json()) as { items: Record<string, string>; kept_english: string[]; model: string | null };
  }

  async transcribe(
    wav: Blob,
    language: SpeechLanguage,
    options: { interim?: boolean; vocabulary?: string; signal?: AbortSignal } = {},
  ): Promise<ServerTranscription> {
    const params = new URLSearchParams({ mode: LANGUAGE_TO_MODE[language], interim: options.interim ? '1' : '0' });
    const headers: Record<string, string> = { 'Content-Type': 'audio/wav' };
    if (options.vocabulary?.trim()) headers['X-Vocabulary'] = b64utf8(options.vocabulary.trim());
    // Generous timeout: on a CPU the first request also waits for the model to load.
    const res = await this.request(
      `/v1/transcribe?${params}`,
      { method: 'POST', body: wav, headers },
      options.signal,
      TRANSCRIBE_TIMEOUT_MS,
    );
    if (!res.ok) await this.fail(res);
    return (await res.json()) as ServerTranscription;
  }
}
