import { beforeAll, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import type { Message } from "@/types/chat";

let chat: typeof import("@/engine/orchestrator").chat;
beforeAll(async () => {
  vi.stubGlobal("window", globalThis);
  ({ chat } = await import("@/engine/orchestrator"));
});

function setup() {
  const room = crypto.randomUUID();
  const question = { id: crypto.randomUUID(), room_id: room } as Message;
  Object.assign(question, {
    sender_type: "user",
    source: "user",
    status: "done",
    content: "질문",
    created_at: "2026-01-01T00:00:00.000Z",
  });
  const answer = {
    ...question,
    id: crypto.randomUUID(),
    sender_type: "agent",
    agent_id: "dot",
    source: "api",
    content: "기존 답변",
    reply_to_message_id: question.id,
    created_at: "2026-01-01T00:00:01.000Z",
  } as Message;
  const rows = [question, answer];
  const find = (query: object) =>
    rows.find((row) =>
      Object.entries(query).every(([k, v]) => row[k as keyof Message] === v),
    );
  // Like the device store, return live rows instead of copies.
  const db = {
    uid: "owner",
    rooms: async () => [
      { id: room, participant_ids: ["dot"], response_mode: "parallel" },
    ],
    recent: () => [],
    list: async (table: string) =>
      table === "agents"
        ? [{ id: "dot", handle: "닷", provider_type: "openai", model: "gpt-6" }]
        : [{ provider: "openai" }],
    one: async (table: string, query: object) =>
      table === "messages" ? find(query) : { max_context_messages: 20 },
    update: async (table: string, query: object, changes: object) =>
      table === "messages" ? Object.assign(find(query)!, changes) : {},
  } as unknown as Database;
  return { db, answer, rows };
}

it("shows the quoted message again when an answer is regenerated", async () => {
  const { db, answer, rows } = setup();
  const quoted = {
    ...answer,
    id: crypto.randomUUID(),
    agent_id: null,
    sender_type: "user",
    content: "인용한 글",
    created_at: "2025-01-01T00:00:00.000Z",
  } as Message;
  rows.unshift(quoted);
  rows[1].reply_to_message_id = quoted.id;
  const sent: string[] = [];
  vi.stubGlobal("AgentRoom", {
    postMessage: (raw: string) => sent.push(raw),
  });
  const controller = new AbortController();
  const response = await chat(
    db,
    { messageId: answer.id },
    true,
    controller.signal,
  );
  await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
  controller.abort();
  await response.text().catch(() => {});
  vi.stubGlobal("AgentRoom", undefined);
  const body = sent.join("");
  expect(body.indexOf("인용한 글")).toBeGreaterThan(-1);
  expect(body.indexOf("인용한 글")).toBeLessThan(body.lastIndexOf("질문"));
});

it("keeps the finished answer when regeneration fails", async () => {
  // No native host is available here, so the provider request always fails.
  const { db, answer } = setup();
  const response = await chat(
    db,
    { messageId: answer.id },
    true,
    new AbortController().signal,
  );
  const events = await response.text();
  expect(answer).toMatchObject({ content: "기존 답변", status: "done" });
  expect(events).toContain("기존 답변을 유지했어요.");
});
