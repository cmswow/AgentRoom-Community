import type { RequestBuilder } from "./types";

export const anthropicAdapter: RequestBuilder = (agent, apiKey, context) => ({
  url: "https://api.anthropic.com/v1/messages",
  headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
  body: {
    model: agent.model,
    stream: true,
    max_tokens: 2048,
    system: context.system,
    messages: context.messages,
  },
  decode(event, data) {
    if (event === "content_block_delta") {
      const delta = data.delta as { text?: string } | undefined;
      return { text: delta?.text };
    }
    return { complete: event === "message_stop" };
  },
});
