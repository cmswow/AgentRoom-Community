import { openaiAdapter } from "./openaiAdapter";

// Meta uses the OpenAI-compatible chat protocol, with web search on Responses.
export const metaAdapter = openaiAdapter(
  "https://api.meta.ai/v1",
  "web_search",
);
