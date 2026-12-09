import fs from "node:fs";

export class ProviderError extends Error {
  constructor(
    public readonly code: "NO_API_KEY" | "RATE_LIMITED" | "UPSTREAM_ERROR" | "BAD_JSON",
    message: string,
    public readonly statusCode: number = 502,
    public readonly retryAfterSec?: number
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmJsonResult {
  data: Record<string, unknown>;
  model: string;
  latencyMs: number;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

// Per-model cooldown timestamp when 429 is encountered
const cooldownUntil = new Map<string, number>();

export function resolveGroqKey(): string | null {
  const envKey = process.env.GROQ_API_KEY?.trim();
  if (envKey) return envKey;

  // Optional local dev helper path via env var (never hardcoded in source)
  const keyFile = process.env.GROQ_API_KEY_FILE?.trim();
  if (keyFile && fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, "utf-8");
    const match = raw.match(/(gsk_[A-Za-z0-9_]+)/);
    if (match) return match[1];
  }
  return null;
}

export function extractJsonObject(raw: string): Record<string, unknown> {
  // Strip any stray <think>...</think> blocks or markdown fences
  let cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new ProviderError("BAD_JSON", "Model response did not contain a JSON object", 502);
  }
  cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Root JSON value must be an object");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new ProviderError(
      "BAD_JSON",
      `Failed to parse model JSON: ${err instanceof Error ? err.message : String(err)}`,
      502
    );
  }
}

async function callSingleGroqModel(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number; timeoutMs?: number }
): Promise<LlmJsonResult> {
  const t0 = Date.now();
  const body: Record<string, unknown> = {
    model,
    messages,
    response_format: { type: "json_object" },
    temperature: options.temperature ?? 0.2,
    max_tokens: options.maxTokens ?? 4096,
  };
  if (model.includes("gpt-oss")) {
    body.reasoning_effort = "low";
  }

  const res = await fetch(GROQ_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "CausalForge/1.0",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
  });

  if (res.status === 429) {
    const retryHeader = Number(res.headers.get("retry-after"));
    const cooldownSec = Number.isFinite(retryHeader) && retryHeader > 0 ? Math.min(retryHeader, 120) : 60;
    cooldownUntil.set(model, Date.now() + cooldownSec * 1000);
    throw new ProviderError(
      "RATE_LIMITED",
      `Model ${model} hit rate limit (retry in ~${cooldownSec}s)`,
      429,
      cooldownSec
    );
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ProviderError(
      "UPSTREAM_ERROR",
      `Model ${model} returned HTTP ${res.status}: ${text.slice(0, 180)}`,
      res.status >= 500 ? 502 : res.status
    );
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: LlmJsonResult["usage"];
  };
  const content = json.choices?.[0]?.message?.content ?? "";
  const data = extractJsonObject(content);
  return {
    data,
    model,
    latencyMs: Date.now() - t0,
    usage: json.usage,
  };
}

export async function callGroqJsonWithFailover(
  models: string[],
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {}
): Promise<LlmJsonResult> {
  const apiKey = resolveGroqKey();
  if (!apiKey) {
    throw new ProviderError(
      "NO_API_KEY",
      "Live model synthesis is not configured on this instance. Explore the bundled interactive presets or set GROQ_API_KEY.",
      503
    );
  }

  let lastError: ProviderError | null = null;
  let allRateLimited = true;
  const now = Date.now();

  for (const model of models) {
    const cool = cooldownUntil.get(model) ?? 0;
    if (cool > now) {
      lastError = new ProviderError(
        "RATE_LIMITED",
        `Model ${model} is in rate-limit cooldown`,
        429,
        Math.ceil((cool - now) / 1000)
      );
      continue;
    }

    // Up to 2 attempts on transient 5xx/timeout; immediate failover on 429
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return await callSingleGroqModel(apiKey, model, messages, options);
      } catch (err) {
        const pErr =
          err instanceof ProviderError
            ? err
            : new ProviderError(
                "UPSTREAM_ERROR",
                err instanceof Error ? err.message : "Network error contacting AI provider",
                502
              );
        lastError = pErr;
        if (pErr.code === "RATE_LIMITED") {
          break; // immediately move to next model quota bucket
        }
        allRateLimited = false;
        if (attempt < 2 && (pErr.statusCode >= 500 || pErr.code === "BAD_JSON")) {
          const jitter = 250 + Math.floor(Math.random() * 250);
          await new Promise((r) => setTimeout(r, jitter));
          continue;
        }
        break;
      }
    }
  }

  if (allRateLimited && lastError) {
    throw new ProviderError(
      "RATE_LIMITED",
      "Free-tier AI synthesis quota is temporarily busy across fallback models. You can still interact with all loaded models and bundled presets at 60fps, or retry in ~60 seconds.",
      429,
      lastError.retryAfterSec ?? 60
    );
  }

  throw (
    lastError ??
    new ProviderError("UPSTREAM_ERROR", "All configured AI models failed to respond.", 502)
  );
}

export function resetProviderCircuitBreakers(): void {
  cooldownUntil.clear();
}
