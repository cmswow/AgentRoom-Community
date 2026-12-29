import { ProviderError, type RequestBuilder } from "./types";

export const anthropicAdapter: RequestBuilder = (agent, apiKey, context) => ({
  url: "https://api.anthropic.com/v1/messages",
  headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
  body: {
    model: agent.model,
    stream: true,
    // Thinking counts towards this limit. Every available model allows 32K or more.
    max_tokens: 16384,
    system: context.system,
    messages: context.messages,
  },
  decode(event, data) {
    if (event === "content_block_delta") {
      const delta = data.delta as { text?: string } | undefined;
      return { text: delta?.text };
    }
    if (event === "message_delta") {
      const reason = (data.delta as { stop_reason?: string } | undefined)
        ?.stop_reason;
      if (reason === "refusal")
        throw new ProviderError("제공자가 이 답변의 표시를 제한했어요.");
      return {
        truncated:
          reason === "max_tokens" || reason === "model_context_window_exceeded",
      };
    }
    return { complete: event === "message_stop" };
  },
});
