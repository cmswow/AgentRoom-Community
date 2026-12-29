import { describe, expect, it } from "vitest";
import { anthropicAdapter } from "@/engine/providers/anthropicAdapter";
import { geminiAdapter } from "@/engine/providers/geminiAdapter";
import { openaiAdapter } from "@/engine/providers/openaiAdapter";
import { streamResponse } from "@/engine/providers/stream";
import type { Agent } from "@/types/chat";

const context = { system: "", messages: [] };
const agent = (enable_web_search = false) =>
  ({
    model: "test-model",
    provider_type: "openai",
    temperature: 1,
    enable_web_search,
  }) as Agent;
const openai = openaiAdapter("https://api.test.invalid/v1", "web_search");

async function read(
  request: ReturnType<typeof openai>,
  frames: Record<string, unknown>[],
) {
  const body = frames
    .map((frame) => "data: " + JSON.stringify(frame) + "\n\n")
    .join("");
  let truncated = false;
  let text = "";
  const chunks = streamResponse(
    request,
    new AbortController().signal,
    async () => new Response(body),
    () => (truncated = true),
  );
  for await (const chunk of chunks) text += chunk;
  return { text, truncated };
}

const chatFrame = (finish_reason: string) => [
  { choices: [{ delta: { content: "답" }, finish_reason }] },
];
const claude = (stop_reason: string, text = "답") => [
  { type: "content_block_delta", delta: { type: "text_delta", text } },
  { type: "message_delta", delta: { stop_reason } },
  { type: "message_stop" },
];
const gemini = (finishReason: string) => [
  { candidates: [{ content: { parts: [{ text: "답" }] }, finishReason }] },
];
const responses = (reason: string) => [
  { type: "response.output_text.delta", delta: "답" },
  {
    type: "response.incomplete",
    response: { incomplete_details: { reason } },
  },
];

describe("answers cut off by a length limit", () => {
  it.each([
    ["chat", openai(agent(), "", context), chatFrame("length")],
    ["responses", openai(agent(true), "", context), responses("max_output_tokens")],
    ["gemini", geminiAdapter(agent(), "", context), gemini("MAX_TOKENS")],
    ["anthropic", anthropicAdapter(agent(), "", context), claude("max_tokens")],
  ])("keeps the text and reports it (%s)", async (_, request, frames) => {
    expect(await read(request, frames)).toEqual({ text: "답", truncated: true });
  });
  it.each([
    ["chat", openai(agent(), "", context), chatFrame("stop")],
    ["gemini", geminiAdapter(agent(), "", context), gemini("STOP")],
    ["anthropic", anthropicAdapter(agent(), "", context), claude("end_turn")],
  ])("stays silent for a finished answer (%s)", async (_, request, frames) => {
    expect(await read(request, frames)).toEqual({ text: "답", truncated: false });
  });
  it("still fails for filtered, refused or empty answers", async () => {
    await expect(
      read(openai(agent(true), "", context), responses("content_filter")),
    ).rejects.toThrow("완료하지 못했어요");
    await expect(
      read(anthropicAdapter(agent(), "", context), claude("refusal")),
    ).rejects.toThrow("표시를 제한");
    await expect(
      read(anthropicAdapter(agent(), "", context), claude("max_tokens", "")),
    ).rejects.toThrow("길이 제한");
  });
});
