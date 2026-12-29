import type { Agent, Credential } from "@/types/chat";
import { anthropicAdapter } from "@/engine/providers/anthropicAdapter";
import { geminiAdapter } from "@/engine/providers/geminiAdapter";
import { metaAdapter } from "@/engine/providers/metaAdapter";
import { openaiAdapter } from "@/engine/providers/openaiAdapter";
import {
  ProviderError,
  type AgentProviderAdapter,
} from "@/engine/providers/types";
import { streamResponse } from "@/engine/providers/stream";
import { nativeStream } from "./bridge";
export { ProviderError };
export const demoAllowed = () => false;
const builders = {
  openai: openaiAdapter("https://api.openai.com/v1", "web_search"),
  gemini: geminiAdapter,
  meta: metaAdapter,
  anthropic: anthropicAdapter,
};
export function resolveAdapter(
  agent: Agent,
  credential?: Pick<Credential, "provider">,
  override?: { apiKey?: string },
): AgentProviderAdapter {
  const provider = agent.provider_type;
  if (provider === "mcp-external" || provider === "openai-compatible")
    throw new ProviderError("이 제공사는 웹 서버 연결이 필요해요.");
  if (!override?.apiKey && credential?.provider !== provider)
    throw new ProviderError("API 키를 먼저 연결해 주세요.");
  return {
    source: "api",
    stream(context, signal, onTruncated) {
      // The host chooses the fixed HTTPS endpoint and injects its own key. Never return keys to JavaScript.
      const request = builders[provider](agent, "", context);
      const route =
        provider === "gemini" || provider === "anthropic"
          ? provider
          : request.url.endsWith("/responses")
            ? "responses"
            : "chat";
      const params = {
        provider,
        route,
        model: agent.model.replace(/^models\//, ""),
        body: JSON.stringify(request.body),
        apiKey: override?.apiKey,
      };
      return streamResponse(
        request,
        signal,
        () => nativeStream(params, signal),
        onTruncated,
      );
    },
  };
}
