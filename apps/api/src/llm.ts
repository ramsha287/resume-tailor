import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

/*
 * Which model does the work.
 *
 * Users bring their own key: the extension sends the provider, key and model
 * with each request (X-LLM-* headers). The key is used for that request only;
 * it is never stored, logged or returned.
 *
 * Without a key the server's own model (LLM_BASE_URL, Ollama by default) is
 * used, unless REQUIRE_USER_KEY=true, which is what a public deployment wants
 * so the operator never pays for anyone's generations.
 */

export const PROVIDERS = {
  gemini: {
    label: "Google Gemini",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    defaultModel: "gemini-2.5-flash",
  },
  groq: {
    label: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
  },
  openrouter: {
    label: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
  },
  openai: {
    label: "OpenAI",
    baseURL: "https://api.openai.com/v1",
    defaultModel: "gpt-5-mini",
  },
  anthropic: {
    label: "Anthropic (Claude)",
    baseURL: "",
    defaultModel: "claude-opus-5-5",
  },
} as const;

export type ProviderId = keyof typeof PROVIDERS;

export type UserLlm = { provider: ProviderId; apiKey: string; model: string };
export type LlmConfig = { provider: "server" } | UserLlm;

export const SERVER_LLM: LlmConfig = { provider: "server" };

export const serverUsesLocalModel = () => !process.env.REQUIRE_USER_KEY || process.env.REQUIRE_USER_KEY === "false";

/** Errors the extension can act on: `code` tells it to open Settings. */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: "LLM_KEY_REQUIRED" | "LLM_KEY_INVALID" | "LLM_QUOTA" | "LLM_MODEL" | "LLM_FAILED" | "LLM_BAD_CONFIG",
  ) {
    super(message);
  }
}

const isProvider = (value: string): value is ProviderId => Object.hasOwn(PROVIDERS, value);

/** Read X-LLM-Provider / X-LLM-Key / X-LLM-Model. Only preset providers: no user-supplied URLs (SSRF). */
export function llmFromHeaders(header: (name: string) => string | undefined): LlmConfig {
  const provider = (header("x-llm-provider") || "").trim().toLowerCase();
  const apiKey = (header("x-llm-key") || "").trim();
  const model = (header("x-llm-model") || "").trim();

  if (!provider || provider === "server") {
    if (!serverUsesLocalModel()) {
      throw new LlmError("Add your AI provider key in Settings to tailor resumes.", 400, "LLM_KEY_REQUIRED");
    }
    return SERVER_LLM;
  }
  if (!isProvider(provider)) throw new LlmError(`Unknown AI provider "${provider}".`, 400, "LLM_BAD_CONFIG");
  if (!apiKey) throw new LlmError(`Add your ${PROVIDERS[provider].label} key in Settings.`, 400, "LLM_KEY_REQUIRED");
  if (apiKey.length > 500 || /\s/.test(apiKey)) throw new LlmError("That API key does not look valid.", 400, "LLM_KEY_INVALID");
  if (model && !/^[\w.:/@-]{1,120}$/.test(model)) throw new LlmError("That model name is not valid.", 400, "LLM_BAD_CONFIG");

  return { provider, apiKey, model: model || PROVIDERS[provider].defaultModel };
}

export const describeLlm = (llm: LlmConfig) =>
  llm.provider === "server" ? `server model (${serverModel()})` : `${PROVIDERS[llm.provider].label} ${llm.model}`;

/* -------------------------------------------------------------------------- */
/*                              ERROR MAPPING                                 */
/* -------------------------------------------------------------------------- */

function statusOf(e: unknown): number | undefined {
  if (e instanceof Anthropic.APIError || e instanceof OpenAI.APIError) return e.status ?? undefined;
  return undefined;
}

/* The provider's own error text, when its error body has one. */
function providerMessage(e: unknown): string {
  const body = e instanceof Anthropic.APIError || e instanceof OpenAI.APIError ? (e.error as unknown) : undefined;
  const first = Array.isArray(body) ? body[0] : body;
  const inner = first && typeof first === "object" && "error" in first ? (first as { error: unknown }).error : first;
  if (inner && typeof inner === "object" && "message" in inner && typeof inner.message === "string") return inner.message;
  return e instanceof Error ? e.message : "";
}

/** Turn a provider error into a message a non-technical user can act on. Never echoes the key. */
function toLlmError(e: unknown, llm: LlmConfig): LlmError {
  if (e instanceof LlmError) return e;
  const name = llm.provider === "server" ? "The AI model" : PROVIDERS[llm.provider].label;
  const model = llm.provider === "server" ? serverModel() : llm.model;
  const status = statusOf(e);
  const detail = providerMessage(e).slice(0, 300);

  if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(detail))) {
    return new LlmError(`${name} rejected your API key. Check it in Settings.`, 400, "LLM_KEY_INVALID");
  }
  if (status === 402 || status === 429) {
    return new LlmError(
      `${name} says you are out of quota or sending requests too fast. Wait a minute, or check your plan and billing with ${name}.`,
      429,
      "LLM_QUOTA",
    );
  }
  if (status === 404) {
    return new LlmError(`${name} has no model called "${model}" for your key. Pick another model in Settings.`, 400, "LLM_MODEL");
  }
  if (llm.provider === "server" && !status) {
    return new LlmError(
      `Cannot reach the AI model at ${serverBaseURL()}. Start Ollama, or add your own AI key in Settings.`,
      502,
      "LLM_FAILED",
    );
  }
  return new LlmError(`${name} returned an error${detail ? `: ${detail}` : "."}`, 502, "LLM_FAILED");
}

/* -------------------------------------------------------------------------- */
/*                                 CLIENTS                                    */
/* -------------------------------------------------------------------------- */

const serverBaseURL = () => process.env.LLM_BASE_URL || "http://localhost:11434/v1";
const serverModel = () => process.env.LLM_MODEL || "llama3.2";

let serverClient: OpenAI | undefined;

/*
 * Gemini's OpenAI-compatible endpoint returns errors as a one-element array,
 * which the OpenAI SDK discards ("400 status code (no body)"). Unwrap it so
 * the user sees Gemini's own message, such as "Please pass a valid API key".
 */
const unwrapArrayErrors: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (res.ok) return res;
  const body = await res.text();
  let fixed = body;
  try {
    const parsed = JSON.parse(body);
    if (Array.isArray(parsed) && parsed.length) fixed = JSON.stringify(parsed[0]);
  } catch {
    // not JSON: pass through unchanged
  }
  return new Response(fixed, { status: res.status, statusText: res.statusText, headers: res.headers });
};

function openAiClient(llm: LlmConfig): { client: OpenAI; model: string } {
  if (llm.provider === "server") {
    serverClient ??= new OpenAI({ apiKey: process.env.LLM_API_KEY || "ollama", baseURL: serverBaseURL() });
    return { client: serverClient, model: serverModel() };
  }
  return {
    client: new OpenAI({
      apiKey: llm.apiKey,
      baseURL: PROVIDERS[llm.provider].baseURL,
      maxRetries: 1,
      timeout: 180_000,
      defaultHeaders: llm.provider === "openrouter" ? { "X-Title": "Resume Tailor" } : undefined,
      ...(llm.provider === "gemini" ? { fetch: unwrapArrayErrors as never } : {}),
    }),
    model: llm.model,
  };
}

/* Claude models that accept server-side refusal fallbacks. */
const CLAUDE_FALLBACK_MODELS = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-[12])$/;

async function completeWithClaude(
  llm: UserLlm,
  system: string,
  user: string,
  maxTokens: number,
): Promise<string> {
  const client = new Anthropic({ apiKey: llm.apiKey, maxRetries: 1, timeout: 300_000 });
  const fallbacks = CLAUDE_FALLBACK_MODELS.test(llm.model);

  const response = await client.beta.messages.create({
    model: llm.model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
    // On a policy decline, the API retries on a suitable model within the same call.
    ...(fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });

  if (response.stop_reason === "refusal") {
    throw new LlmError("Claude declined this request. Try again, or edit the job text.", 502, "LLM_FAILED");
  }
  if (response.stop_reason === "max_tokens") {
    throw new LlmError("Claude's reply was cut off before it finished. Try again.", 502, "LLM_FAILED");
  }
  return response.content.map(block => (block.type === "text" ? block.text : "")).join("");
}

async function completeWithOpenAiApi(
  llm: LlmConfig,
  system: string,
  user: string,
  temperature: number,
): Promise<string> {
  const { client, model } = openAiClient(llm);

  /*
   * Not every OpenAI-compatible model accepts every option: some reasoning
   * models reject a custom temperature, some free models reject JSON mode.
   * Drop the option the provider names and try once more.
   */
  const options: { temperature?: number; json?: boolean } = { temperature, json: true };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const completion = await client.chat.completions.create({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.json ? { response_format: { type: "json_object" as const } } : {}),
      });
      return completion.choices[0]?.message?.content || "";
    } catch (e) {
      const message = e instanceof Error ? e.message.toLowerCase() : "";
      if (statusOf(e) !== 400) throw e;
      if (options.temperature !== undefined && message.includes("temperature")) delete options.temperature;
      else if (options.json && (message.includes("response_format") || message.includes("json"))) options.json = false;
      else throw e;
    }
  }
  throw new LlmError("The AI provider rejected the request.", 502, "LLM_FAILED");
}

/**
 * One system + user turn; returns the model's text. The prompts ask for a
 * single JSON object, and JSON mode is used where the provider supports it.
 * maxTokens applies to Claude, which requires it; the other providers use
 * their own default limit.
 */
export async function complete(
  llm: LlmConfig,
  { system, user, maxTokens = 16000, temperature = 0.2 }: { system: string; user: string; maxTokens?: number; temperature?: number },
): Promise<string> {
  try {
    if (llm.provider === "anthropic") return await completeWithClaude(llm, system, user, maxTokens);
    return await completeWithOpenAiApi(llm, system, user, temperature);
  } catch (e) {
    throw toLlmError(e, llm);
  }
}

/* -------------------------------------------------------------------------- */
/*                                KEY CHECK                                   */
/* -------------------------------------------------------------------------- */

/* Models that cannot write a resume (speech, images, embeddings and so on). */
const NOT_CHAT = /embed|tts|whisper|dall-e|image|audio|realtime|transcri|moderation|guard|veo|imagen|aqa|search|computer|codex|instruct-?\d{4}|davinci|babbage/i;

async function listModels(llm: UserLlm): Promise<string[]> {
  if (llm.provider === "anthropic") {
    const client = new Anthropic({ apiKey: llm.apiKey, maxRetries: 0 });
    const ids: string[] = [];
    for await (const model of client.models.list()) ids.push(model.id);
    return ids;
  }
  const { client } = openAiClient(llm);
  const ids: string[] = [];
  for await (const model of client.models.list()) ids.push(model.id.replace(/^models\//, ""));
  const chat = ids.filter(id => !NOT_CHAT.test(id));
  // OpenRouter lists hundreds; show the free ones first.
  return llm.provider === "openrouter"
    ? [...chat.filter(id => id.endsWith(":free")), ...chat.filter(id => !id.endsWith(":free"))]
    : chat.sort();
}

/**
 * Prove the key and model work with a tiny request, and list the key's models
 * for the Settings picker. Listing alone is not enough: some providers list
 * models without checking the key.
 */
export async function checkLlm(llm: LlmConfig): Promise<{ ok: true; model: string; models: string[] }> {
  if (llm.provider === "server") {
    await complete(llm, { system: "Reply with one JSON object.", user: 'Return {"ok": true}.', maxTokens: 50 });
    return { ok: true, model: serverModel(), models: [serverModel()] };
  }

  // Room for models that think before answering.
  await complete(llm, { system: "Reply with one JSON object.", user: 'Return {"ok": true}.', maxTokens: 2000 });

  let models: string[] = [];
  try {
    models = (await listModels(llm)).slice(0, 300);
  } catch {
    // The key works; the picker just falls back to typing a model name.
  }
  return { ok: true, model: llm.model, models };
}
