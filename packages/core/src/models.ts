import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { logsDir } from './config.js';
import type { CmdkiConfig } from './config.js';

/**
 * Model router — local-first interop between Ollama (local models) and
 * Claude (via the `claude` CLI). The split follows the Constitution:
 * implementation belongs to Claude Code (art. 11); the companion may route
 * *judgment* tasks (summarization, relevance) to a local model, and every
 * invocation is logged with its inputs so results can be re-derived
 * (art. 8–9). If no model is configured or reachable, callers fall back
 * to deterministic behavior — a model is never on the critical path.
 */

export interface ModelInvocation {
  at: string;
  provider: 'ollama' | 'claude';
  model: string;
  purpose: string;
  promptChars: number;
  responseChars: number;
  durationMs: number;
}

export interface OllamaModel {
  name: string;
  sizeBytes: number;
  capabilities?: string[];
}

export class ModelRouter {
  constructor(private config: CmdkiConfig) {}

  private ollamaUrl(): string {
    return this.config.models.ollamaUrl;
  }

  async ollamaAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.ollamaUrl()}/api/tags`, {
        signal: AbortSignal.timeout(1500),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async listOllamaModels(): Promise<OllamaModel[]> {
    try {
      const res = await fetch(`${this.ollamaUrl()}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        models?: Array<{ name: string; size: number; details?: { families?: string[] | null }; capabilities?: string[] }>;
      };
      return (data.models ?? []).map((m) => ({
        name: m.name,
        sizeBytes: m.size,
        capabilities: m.capabilities,
      }));
    } catch {
      return [];
    }
  }

  claudeAvailable(): boolean {
    return spawnSync('which', ['claude'], { stdio: 'ignore' }).status === 0;
  }

  /** The model configured for a purpose, e.g. "ollama:qwen3:8b" → parsed. */
  routeFor(purpose: 'summarize'): { provider: 'ollama' | 'claude'; model: string } | undefined {
    const spec = this.config.models[purpose];
    if (!spec || spec === 'none') return undefined;
    if (spec.startsWith('ollama:')) return { provider: 'ollama', model: spec.slice(7) };
    if (spec === 'claude' || spec.startsWith('claude:')) {
      return { provider: 'claude', model: spec.includes(':') ? spec.slice(7) : 'default' };
    }
    return undefined;
  }

  /**
   * Summarize text with the configured model. Returns undefined when no
   * route is configured or the provider is unreachable — callers must
   * treat that as "keep the original text".
   */
  async summarize(text: string, hint: string): Promise<{ text: string; invocation: ModelInvocation } | undefined> {
    const route = this.routeFor('summarize');
    if (!route) return undefined;
    const prompt =
      `Condense the following document to its essential technical content` +
      `${hint ? ` relevant to: ${hint}` : ''}. Keep concrete names, paths, decisions and constraints. ` +
      `Output only the condensed text, no preamble.\n\n---\n${text}`;
    const started = performance.now();

    let response: string | undefined;
    if (route.provider === 'ollama') {
      response = await this.ollamaGenerate(route.model, prompt);
    } else {
      response = this.claudeGenerate(prompt);
    }
    if (!response) return undefined;

    const invocation: ModelInvocation = {
      at: new Date().toISOString(),
      provider: route.provider,
      model: route.model,
      purpose: 'summarize',
      promptChars: prompt.length,
      responseChars: response.length,
      durationMs: Math.round(performance.now() - started),
    };
    this.log(invocation);
    return { text: response, invocation };
  }

  private async ollamaGenerate(model: string, prompt: string): Promise<string | undefined> {
    try {
      const res = await fetch(`${this.ollamaUrl()}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          prompt,
          stream: false,
          options: { temperature: 0 }, // reproducibility over creativity (art. 8)
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) return undefined;
      const data = (await res.json()) as { response?: string };
      return data.response?.trim() || undefined;
    } catch {
      return undefined;
    }
  }

  private claudeGenerate(prompt: string): string | undefined {
    try {
      const result = spawnSync('claude', ['-p', prompt], {
        encoding: 'utf8',
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      if (result.status !== 0) return undefined;
      return result.stdout.trim() || undefined;
    } catch {
      return undefined;
    }
  }

  /** Append-only invocation log — nothing a model does is invisible. */
  private log(invocation: ModelInvocation): void {
    try {
      fs.mkdirSync(logsDir(), { recursive: true });
      fs.appendFileSync(
        path.join(logsDir(), 'model-invocations.jsonl'),
        JSON.stringify(invocation) + '\n',
      );
    } catch {
      // logging must never break the caller
    }
  }
}
