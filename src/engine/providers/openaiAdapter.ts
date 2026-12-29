import {
  ProviderError,
  type ProviderRequest,
  type RequestBuilder,
} from "./types";

const decodeChat: ProviderRequest["decode"] = (_, data) => {
  const choices = data.choices as
    { delta?: { content?: string }; finish_reason?: string }[] | undefined;
  const choice = choices?.[0];
  if (choice?.finish_reason === "content_filter") {
    throw new ProviderError("제공자가 이 답변의 표시를 제한했어요.");
  }
  return {
    text: choice?.delta?.content,
    complete: !!choice?.finish_reason,
    truncated: choice?.finish_reason === "length",
  };
};

const decodeResponses: ProviderRequest["decode"] = (event, data) => {
  if (
    event === "response.output_text.delta" ||
    event === "response.refusal.delta"
  ) {
    return { text: data.delta as string };
  }
  if (event === "response.output_text.annotation.added") {
    const item = data.annotation as { type?: string; url?: string } | undefined;
    if (item?.type === "url_citation" && item.url) return { links: [item.url] };
  }
  if (event === "response.incomplete") {
    const response = data.response as
      { incomplete_details?: { reason?: string } } | undefined;
    if (response?.incomplete_details?.reason !== "max_output_tokens")
      throw new ProviderError("제공자가 응답을 완료하지 못했어요.");
    return { complete: true, truncated: true };
  }
  return { complete: event === "response.completed" };
};

export function openaiAdapter(
  baseUrl: string,
  searchTool?: string,
): RequestBuilder {
  return (agent, apiKey, context) => {
    const messages = [
      { role: "system", content: context.system },
      ...context.messages,
    ];
    const headers = { Authorization: "Bearer " + apiKey };
    const useDefaults =
      agent.provider_type === "openai" &&
      /^(?:gpt-[56]|o\d)/i.test(agent.model);
    const options = {
      model: agent.model,
      stream: true,
      ...(useDefaults ? {} : { temperature: agent.temperature }),
    };
    if (searchTool && agent.enable_web_search) {
      return {
        url: baseUrl + "/responses",
        headers,
        body: {
          ...options,
          input: messages,
          store: false,
          tools: [{ type: searchTool }],
        },
        decode: decodeResponses,
      };
    }
    return {
      url: baseUrl + "/chat/completions",
      headers,
      body: { ...options, messages },
      decode: decodeChat,
    };
  };
}
