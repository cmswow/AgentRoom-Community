import { describe, expect, it } from "vitest";
import { routeAgents } from "@/engine/autoRouter";
import { buildContext } from "@/engine/contextBuilder";
import { parseMentions } from "@/engine/mentionParser";
import type { Agent, Message, Room } from "@/types/chat";

const shared = { user_id: "owner", created_at: "", updated_at: "" };
function agent(id: string, handle: string): Agent {
  return {
    ...shared,
    id,
    handle,
    name: handle,
    provider_type: "openai",
    model: "",
    role: "비서",
    description: "",
    avatar_emoji: "",
    accent_color: "blue",
    temperature: 0.5,
    system_prompt: `${handle}의 개별 지침`,
    enable_web_search: false,
    is_built_in: false,
  };
}
const dot = agent("a", "닷");
const gemini = agent("b", "제미니");
const muse = agent("c", "뮤즈");
const agents = [dot, gemini, muse];
const room: Room = {
  ...shared,
  id: "r",
  name: "토론",
  type: "group",
  participant_ids: ["b", "a"],
  response_mode: "sequential",
  unmentioned_policy: "all",
  last_responder_id: "a",
};
function turn(
  content: string,
  sender?: Agent,
  extra?: Partial<Message>,
): Message {
  return {
    ...shared,
    id: content,
    room_id: room.id,
    content,
    sender_type: sender ? "agent" : "user",
    agent_id: sender?.id ?? null,
    source: sender ? "api" : "user",
    status: "done",
    mentioned_ids: [],
    is_all_mention: false,
    reply_to_message_id: null,
    error_message: null,
    model_used: null,
    ...extra,
  };
}

describe("mentions", () => {
  it("recognizes punctuation and duplicate mentions in participant order", () => {
    expect(parseMentions("@뮤즈! (@닷) @제미니, @닷", agents)).toEqual({
      mentionedIds: ["a", "b", "c"],
      isAllMention: false,
    });
  });
  it("expands @전체 exactly once", () => {
    expect(parseMentions("@전체 @전체 @닷", agents)).toEqual({
      mentionedIds: ["a", "b", "c"],
      isAllMention: true,
    });
  });
  it("ignores emails, URL handles, escapes, code spans and blocks", () => {
    const text = [
      "user+work@닷.co.kr https://example.test/@뮤즈 \\@전체 `@뮤즈`",
      "```ts",
      "const a = `@전체`;",
      "```",
      "~~~",
      "@닷",
      "~~~",
      "@제미니",
      "```",
      "@뮤즈",
    ].join("\n");
    expect(parseMentions(text, agents)).toEqual({
      mentionedIds: ["b"],
      isAllMention: false,
    });
  });
  it("normalizes Korean composition and matches complete custom handles", () => {
    const text = "@닷봇 @닷_2 @dev-1 @뮤즈".normalize("NFD");
    expect(
      parseMentions(text, [...agents, agent("d", "dev-1")]).mentionedIds,
    ).toEqual(["c", "d"]);
  });
  it("accepts Korean particles without matching longer names", () => {
    const ids = (text: string) => parseMentions(text, agents).mentionedIds;
    expect(ids("@닷아 안녕")).toEqual(["a"]);
    expect(ids("@닷이랑 @제미니한테 물어봐")).toEqual(["a", "b"]);
    expect(ids("@뮤즈님은 어때?")).toEqual(["c"]);
    expect(ids("@닷봇 @뮤즈팀 @제미나이")).toEqual([]);
    expect(parseMentions("@전체에게", agents).isAllMention).toBe(true);
    // An exact custom handle always wins over a shorter one with a particle.
    expect(
      parseMentions("@닷이", [...agents, agent("d", "닷이")]).mentionedIds,
    ).toEqual(["d"]);
  });
  it("allows a literal unmatched backtick before an explicit mention", () => {
    expect(
      parseMentions("기호 ` 의 용도를 알려줘 @닷", agents).mentionedIds,
    ).toEqual(["a"]);
  });
});

describe("routing", () => {
  it("honors participant order and room membership for relay and broadcasts", () => {
    expect(routeAgents("@닷 @제미니 @뮤즈", agents, room)).toEqual([
      gemini,
      dot,
    ]);
    expect(routeAgents("@전체", agents, room)).toEqual([gemini, dot]);
    expect(routeAgents("@닷", agents, room)).toEqual([dot]);
  });
  it("never broadens an unknown mention to the whole room", () => {
    expect(routeAgents("@뮤즈 @옛이름", agents, room)).toEqual([]);
    expect(routeAgents("@옛이름 @닷", agents, room)).toEqual([dot]);
  });
  it("applies unmentioned policies and falls back when the last responder left", () => {
    expect(routeAgents("안녕", agents, room)).toEqual([gemini, dot]);
    expect(
      routeAgents("안녕", agents, { ...room, unmentioned_policy: "first" }),
    ).toEqual([gemini]);
    const last = { ...room, unmentioned_policy: "last-responder" as const };
    expect(routeAgents("안녕", agents, last)).toEqual([dot]);
    expect(
      routeAgents("안녕", agents, { ...last, last_responder_id: "c" }),
    ).toEqual([gemini]);
    expect(
      routeAgents("안녕", agents, { ...last, participant_ids: [] }),
    ).toEqual([]);
  });
});

describe("cross-agent context", () => {
  it("starts with user input, merges adjacent roles and preserves the latest relay turn", () => {
    const context = buildContext(
      dot,
      agents,
      [
        turn("직전 답변", dot),
        turn("질문"),
        turn("보충"),
        turn("내 답", dot),
        turn("추가", dot),
        turn("비교해 줘"),
        turn("제안", gemini),
      ],
      20,
    );
    expect(context.system).toContain("닷 (@닷)");
    expect(context.system).toContain("제미니(@제미니)");
    expect(context.system).toContain(dot.system_prompt);
    expect(context.system).not.toContain(gemini.system_prompt);
    expect(context.messages).toEqual([
      { role: "user", content: "질문\n\n---\n\n보충" },
      { role: "assistant", content: "내 답\n\n---\n\n추가" },
      {
        role: "user",
        content:
          "비교해 줘\n\n---\n\n[다른 에이전트 - 제미니(@제미니)의 발언]\n제안",
      },
    ]);
  });
  it("limits completed turns only and marks MCP reports as external even for the same handle", () => {
    const { messages } = buildContext(
      dot,
      agents,
      [
        turn("오래된 질문"),
        turn("요청"),
        turn("보고", dot, { source: "mcp" }),
        turn("대기", muse, { status: "queued_mcp" }),
        turn("미완", dot, { status: "aborted" }),
        turn("진행", dot, { status: "streaming" }),
        turn("실패", dot, { status: "error" }),
        turn("안내", undefined, { sender_type: "system" }),
      ],
      2,
    );
    expect(messages).toEqual([
      {
        role: "user",
        content: "요청\n\n---\n\n[다른 에이전트 - 닷(@닷)의 발언]\n보고",
      },
    ]);
  });
});
