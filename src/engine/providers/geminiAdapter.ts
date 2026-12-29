import { ProviderError, type RequestBuilder } from "./types";

interface Candidate {
  content?: { parts?: { text?: string; thought?: boolean }[] };
  groundingMetadata?: { groundingChunks?: { web?: { uri?: string } }[] };
  finishReason?: string;
}

export const geminiAdapter: RequestBuilder = (agent, apiKey, context) => {
  const model = agent.model.replace(/^models\//, "");
  if (!/^[\w.-]+$/.test(model))
    throw new ProviderError("Gemini 모델 이름을 확인해 주세요.");
  return {
    url:
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      model +
      ":streamGenerateContent?alt=sse",
    headers: { "x-goog-api-key": apiKey },
    body: {
      systemInstruction: { parts: [{ text: context.system }] },
      contents: context.messages.map(({ role, content }) => ({
        role: role === "assistant" ? "model" : "user",
        parts: [{ text: content }],
      })),
      ...(/^gemini-[12]\./.test(model)
        ? { generationConfig: { temperature: agent.temperature } }
        : {}),
      ...(agent.enable_web_search ? { tools: [{ google_search: {} }] } : {}),
    },
    decode(_, data) {
      const candidate = (data.candidates as Candidate[] | undefined)?.[0];
      const finish = candidate?.finishReason;
      if (
        finish &&
        !["STOP", "MAX_TOKENS", "FINISH_REASON_UNSPECIFIED"].includes(finish)
      ) {
        throw new ProviderError("Gemini가 응답을 완료하지 못했어요.");
      }
      return {
        text: candidate?.content?.parts
          ?.filter((part) => !part.thought && typeof part.text === "string")
          .map((part) => part.text)
          .join(""),
        links: candidate?.groundingMetadata?.groundingChunks?.flatMap(
          (chunk) => (chunk.web?.uri ? [chunk.web.uri] : []),
        ),
        complete: finish === "STOP" || finish === "MAX_TOKENS",
        truncated: finish === "MAX_TOKENS",
      };
    },
  };
};
