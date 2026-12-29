import type { Agent, Context } from "@/types/chat";

export interface AgentProviderAdapter {
  source: "api" | "demo";
  stream(
    context: Context,
    signal: AbortSignal,
    onTruncated?: () => void,
  ): AsyncIterable<string>;
}

export interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  decode(
    event: string,
    data: Record<string, unknown>,
  ): {
    text?: string;
    links?: string[];
    complete?: boolean;
    truncated?: boolean;
  };
}

export type RequestBuilder = (
  agent: Agent,
  apiKey: string,
  context: Context,
) => ProviderRequest;

// Only fixed messages may cross the boundary from an upstream provider to our UI.
export class ProviderError extends Error {}
