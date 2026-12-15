import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { TaskStep } from './types.js';
import type { LLMConfig, LLMProvider } from '../llm/types.js';
import { createProvider } from '../llm/provider.js';
import { loadLLMConfig } from '../llm/config.js';
import { SamplingProvider } from '../llm/sampling.js';
import { LLMError } from '../llm/types.js';

/**
 * FallbackProvider implements LLMProvider using keyword-based decomposition.
 * Used when no external LLM provider and no MCP sampling server are available.
 */
export class FallbackProvider implements LLMProvider {
  async decompose(description: string): Promise<TaskStep[]> {
    const trimmed = description.trim();
    if (!trimmed) return [];

    if (/^https?:\/\//i.test(trimmed)) {
      return [{
        id: this.shortId(),
        agentType: 'investigator',
        command: trimmed,
        description: trimmed.substring(0, 50),
        dependsOn: [],
      }];
    }

    if (/^search:/i.test(trimmed)) {
      return [{
        id: this.shortId(),
        agentType: 'investigator',
        command: trimmed,
        description: `Search: ${trimmed.replace(/^search:\s*/i, '').substring(0, 40)}`,
        dependsOn: [],
      }];
    }

    const commands = trimmed.split(/\s*&&\s*/).filter(Boolean);
    if (commands.length > 1) {
      const steps: TaskStep[] = [];
      for (let i = 0; i < commands.length; i++) {
        steps.push({
          id: this.shortId(),
          agentType: 'executor',
          command: commands[i].trim(),
          description: commands[i].trim().substring(0, 50),
          dependsOn: i > 0 ? [steps[i - 1].id] : [],
        });
      }
      return steps;
    }

    return [{
      id: this.shortId(),
      agentType: 'executor',
      command: trimmed,
      description: trimmed.substring(0, 50),
      dependsOn: [],
    }];
  }

  private shortId(): string {
    return Math.random().toString(36).substring(2, 8);
  }
}

/**
 * SharedLLMProvider implements LLMProvider by delegating to the configured
 * external provider (ollama/openai/anthropic via MIMIR_LLM_PROVIDER),
 * falling back to MCP sampling when an mcpServer is provided,
 * and finally to keyword-based fallback decomposition.
 *
 * Resolution order:
 * 1. MIMIR_LLM_PROVIDER → appropriate adapter (OllamaProvider, OpenAIProvider, AnthropicProvider)
 * 2. No config + mcpServer → SamplingProvider (editor's LLM via MCP createMessage)
 * 3. No config + no mcpServer → FallbackProvider (keyword-based patterns)
 */
export class SharedLLMProvider implements LLMProvider {
  private provider: LLMProvider | null = null;
  private resolving = false;

  constructor(private mcpServer?: Server) {}

  private async ensureProvider(): Promise<LLMProvider> {
    if (this.provider) return this.provider;
    if (this.resolving) {
      // Esperar brevemente si otra llamada ya está resolviendo
      await new Promise((r) => setTimeout(r, 10));
      return this.ensureProvider();
    }
    this.resolving = true;

    const config = loadLLMConfig();

    if (config) {
      // External provider configured via MIMIR_LLM_PROVIDER
      try {
        this.provider = await createProvider(config);
      } catch {
        // If the external provider cannot be instantiated, fall through to fallback.
        this.provider = new FallbackProvider();
      }
      this.resolving = false;
      return this.provider;
    }

    if (this.mcpServer) {
      // MCP sampling: editor's LLM via createMessage
      this.provider = new SamplingProvider(this.mcpServer);
      this.resolving = false;
      return this.provider;
    }

    // No LLM available → keyword-based fallback
    this.provider = new FallbackProvider();
    this.resolving = false;
    return this.provider;
  }

  async decompose(description: string): Promise<TaskStep[]> {
    const provider = await this.ensureProvider();

    try {
      return await provider.decompose(description);
    } catch (err) {
      // If the configured provider fails (e.g. not connected, timeout),
      // fall back to keyword-based decomposition per the spec:
      // "If LLM unavailable → uses existing keyword-based fallback."
      if (err instanceof LLMError) {
        const msg = err.message.toLowerCase();
        if (
          msg.includes('not connected') ||
          msg.includes('sampling failed') ||
          msg.includes('timeout') ||
          msg.includes('connection') ||
          msg.includes('refused')
        ) {
          return new FallbackProvider().decompose(description);
        }
      }
      // For non-LLM errors, also fall back to keep the system resilient.
      return new FallbackProvider().decompose(description);
    }
  }
}
