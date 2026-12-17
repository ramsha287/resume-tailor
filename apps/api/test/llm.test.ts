import { afterEach, describe, expect, it } from "vitest";
import { LlmError, llmFromHeaders, PROVIDERS } from "../src/llm.js";

const headers = (values: Record<string, string>) => (name: string) => values[name];

describe("llmFromHeaders", () => {
  afterEach(() => {
    delete process.env.REQUIRE_USER_KEY;
  });

  it("uses the server model when no provider is sent", () => {
    expect(llmFromHeaders(headers({}))).toEqual({ provider: "server" });
  });

  it("requires a key when the server has no model of its own", () => {
    process.env.REQUIRE_USER_KEY = "true";
    expect(() => llmFromHeaders(headers({}))).toThrowError(LlmError);
    try {
      llmFromHeaders(headers({}));
    } catch (e) {
      expect((e as LlmError).code).toBe("LLM_KEY_REQUIRED");
    }
  });

  it("reads a provider, key and model", () => {
    expect(llmFromHeaders(headers({ "x-llm-provider": "Groq", "x-llm-key": " gsk_test ", "x-llm-model": "llama-3.1-8b-instant" })))
      .toEqual({ provider: "groq", apiKey: "gsk_test", model: "llama-3.1-8b-instant" });
  });

  it("falls back to the provider's default model", () => {
    expect(llmFromHeaders(headers({ "x-llm-provider": "gemini", "x-llm-key": "k" })))
      .toMatchObject({ model: PROVIDERS.gemini.defaultModel });
  });

  it("rejects unknown providers, so no request can point the server at another URL", () => {
    expect(() => llmFromHeaders(headers({ "x-llm-provider": "http://169.254.169.254", "x-llm-key": "k" }))).toThrowError(/Unknown AI provider/);
    expect(() => llmFromHeaders(headers({ "x-llm-provider": "toString", "x-llm-key": "k" }))).toThrowError(/Unknown AI provider/);
  });

  it("asks for a key when a provider is chosen without one", () => {
    expect(() => llmFromHeaders(headers({ "x-llm-provider": "openai" }))).toThrowError(/Add your OpenAI key/);
  });

  it("rejects malformed keys and model names", () => {
    expect(() => llmFromHeaders(headers({ "x-llm-provider": "openai", "x-llm-key": "a b" }))).toThrowError(/does not look valid/);
    expect(() => llmFromHeaders(headers({ "x-llm-provider": "openai", "x-llm-key": "k", "x-llm-model": "gpt; rm -rf" }))).toThrowError(/model name/);
  });
});
