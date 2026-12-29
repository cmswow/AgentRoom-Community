import { z } from "zod";
import type { Database } from "@/lib/database";
import { fail, requireValue } from "@/lib/errors";
import type { StreamData, Agent, Message } from "@/types/chat";
import { buildContext } from "./contextBuilder";
import { routeAgents } from "./autoRouter";
import { parseMentions } from "./mentionParser";
import type { AgentProviderAdapter } from "./providers/types";
import {
  demoAllowed,
  resolveAdapter,
  ProviderError,
} from "../../native/web/adapter";

const send = z.strictObject({
  roomId: z.uuid(),
  content: z.string().trim().min(1).max(16000),
  replyToMessageId: z.uuid().optional(),
});
const retry = z.strictObject({ messageId: z.uuid() });
type Destination = { agent: Agent; adapter: AgentProviderAdapter | null };
export function message(
  db: Database,
  room_id: string,
  fields: Partial<Message>,
): Message {
  return {
    id: crypto.randomUUID(),
    user_id: db.uid,
    room_id,
    created_at: new Date().toISOString(),
    sender_type: "user",
    source: "user",
    agent_id: null,
    content: "",
    mentioned_ids: [],
    is_all_mention: false,
    reply_to_message_id: null,
    status: "done",
    error_message: null,
    model_used: null,
    ...fields,
  };
}
export async function chat(
  db: Database,
  raw: unknown,
  regenerate: boolean,
  signal: AbortSignal,
  keepAlive?: (task: Promise<void>) => void,
) {
  const original = regenerate
    ? requireValue(
        await db.one("messages", {
          id: retry.parse(raw).messageId,
          sender_type: "agent",
        }),
      )
    : null;
  // The store may hand out live rows, so keep the finished answer separately.
  const previous = original?.status === "done" ? { ...original } : null;
  const input = regenerate ? null : send.parse(raw);
  const roomId = original?.room_id ?? input!.roomId;
  const [rooms, all, keys, config] = await Promise.all([
    db.rooms(),
    db.list("agents"),
    db.list("provider_credentials"),
    db.one("owner_settings"),
  ]);
  const limit = requireValue(config).max_context_messages;
  const room = requireValue(rooms.find((r) => r.id === roomId));
  const agents = room.participant_ids
    .map((id) => all.find((a) => a.id === id))
    .filter((a): a is Agent => !!a);
  const getKey = (a: Agent) => keys.find((k) => k.provider === a.provider_type);
  let history: Message[],
    targets: Agent[],
    user: Message | null = null;
  if (original) {
    if (
      original.source === "mcp" ||
      !original.reply_to_message_id ||
      original.status === "streaming"
    )
      fail(409, "이 메시지는 재생성할 수 없어요.");
    targets = [requireValue(agents.find((a) => a.id === original.agent_id))];
    const question = requireValue(
      await db.one("messages", {
        id: original.reply_to_message_id,
        room_id: roomId,
        sender_type: "user",
      }),
    );
    history = await db.recent(
      roomId,
      limit,
      room.response_mode === "sequential"
        ? original.created_at
        : question.created_at,
      true,
    );
    if (room.response_mode === "parallel") history.push(question);
    if (question.reply_to_message_id) {
      // The first answer saw the quoted message right before the question.
      const parent = await db.one("messages", {
        room_id: roomId,
        id: question.reply_to_message_id,
        status: "done",
      });
      if (parent) {
        history = history.filter((m) => m.id !== parent.id);
        const at = history.findIndex((m) => m.id === question.id);
        history.splice(Math.max(0, at), 0, parent);
      }
    }
  } else {
    const { content, replyToMessageId } = input!;
    const { mentionedIds, isAllMention } = parseMentions(content, agents);
    targets = routeAgents(content, agents, room);
    if (!targets.length)
      fail(400, "이 방에 참여 중인 에이전트를 멘션해 주세요.");
    const parent = replyToMessageId
      ? requireValue(
          await db.one("messages", {
            room_id: roomId,
            id: replyToMessageId,
            status: "done",
          }),
        )
      : null;
    history = await db.recent(roomId, limit, undefined, true);
    if (parent) {
      // Preserve the selected source even when forwarding an older answer.
      history = history.filter((m) => m.id !== parent.id);
      history.push(parent);
    }
    user = message(db, roomId, {
      content,
      mentioned_ids: mentionedIds,
      is_all_mention: isAllMention,
      reply_to_message_id: replyToMessageId || null,
    });
    history.push(user);
  }
  // Resolve before persisting a turn or replacing the original answer.
  const destinations: Destination[] = [];
  const skippedHandles: string[] = [];
  for (const agent of targets) {
    if (agent.provider_type === "mcp-external") {
      if (original) fail(409, "외부 에이전트의 응답은 재생성할 수 없어요.");
      destinations.push({ agent, adapter: null });
      continue;
    }
    try {
      const adapter = resolveAdapter(agent, getKey(agent));
      if (original?.source === "api" && adapter.source === "demo")
        fail(409, "답변을 재생성하려면 API 키를 다시 연결해 주세요.");
      destinations.push({ agent, adapter });
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      if (targets.length === 1)
        fail(409, `@${agent.handle} · ${error.message}`);
      skippedHandles.push(agent.handle);
    }
  }
  if (!destinations.length)
    fail(409, "설정에서 대화할 에이전트의 API 키를 먼저 연결해 주세요.");
  if (!demoAllowed()) history = history.filter((m) => m.source !== "demo");
  const time = Date.now();
  const replies = destinations.map(({ agent: a, adapter }, i) => {
    const source = adapter?.source ?? "mcp";
    return message(db, roomId, {
      id: original?.id ?? crypto.randomUUID(),
      created_at: original?.created_at ?? new Date(time + i + 1).toISOString(),
      sender_type: "agent",
      agent_id: a.id,
      reply_to_message_id: original?.reply_to_message_id ?? user!.id,
      source,
      status: source === "mcp" ? "queued_mcp" : "streaming",
      model_used: source === "api" ? a.model : null,
    });
  });
  signal.throwIfAborted();
  if (original)
    await db.update(
      "messages",
      { id: original.id, status: original.status },
      replies[0],
    );
  else await db.insert("messages", [user!, ...replies]);
  const controller = new AbortController();
  const deadline = AbortSignal.timeout(240000);
  const stop = AbortSignal.any([signal, controller.signal, deadline]);
  const enc = new TextEncoder();
  // Keep the final DB writes alive when a Vercel client disconnects.
  const persisted = Promise.withResolvers<void>();
  keepAlive?.(persisted.promise);
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      controller.abort();
    },
    async start(stream) {
      function event<K extends keyof StreamData>(type: K, data: StreamData[K]) {
        if (controller.signal.aborted || signal.aborted) return;
        try {
          stream.enqueue(
            enc.encode(
              "event: " + type + "\ndata: " + JSON.stringify(data) + "\n\n",
            ),
          );
        } catch {
          controller.abort();
        }
      }
      event("init", {
        userMessage: user,
        agentMessages: replies,
        skippedHandles,
      });
      const relay = room.response_mode === "sequential";
      let last = room.last_responder_id;
      let kept = "";
      async function run({ agent: a, adapter }: Destination, i: number) {
        const reply = replies[i];
        if (!adapter) {
          event("assistant_queued", { message: reply });
          return;
        }
        let content = "",
          status: Message["status"] = "done",
          error_message: string | null = null;
        try {
          stop.throwIfAborted();
          const context = buildContext(a, agents, history, limit);
          const chunks = adapter.stream(context, stop, () => {
            // The answer is usable, so keep it as done and only add a note.
            error_message =
              "길이 제한으로 답변이 여기서 끊겼어요. “이어서 써 줘”라고 보내면 계속 받을 수 있어요.";
          });
          for await (const delta of chunks) {
            stop.throwIfAborted();
            content += delta;
            event("delta", { messageId: reply.id, delta });
          }
          if (!content.trim()) throw new ProviderError("빈 응답을 받았어요.");
        } catch (e) {
          if (stop.aborted && !deadline.aborted) status = "aborted";
          else {
            status = "error";
            error_message = deadline.aborted
              ? "응답 시간이 초과됐어요."
              : e instanceof ProviderError
                ? e.message
                : "응답을 가져오지 못했어요.";
          }
        }
        const saved = await db.update(
          "messages",
          { id: reply.id, status: "streaming" },
          // A failed or stopped regeneration must not destroy the old answer.
          previous && status !== "done"
            ? previous
            : { content, status, error_message },
        );
        if (previous && status === "error") kept = error_message ?? "";
        if (status === "done") {
          if (relay) history.push(saved);
          last = a.id;
        }
        event(saved.status === "error" ? "assistant_error" : "assistant_done", {
          message: saved,
        });
      }
      try {
        let failed = false;
        if (relay) {
          for (const [i, destination] of destinations.entries())
            await run(destination, i).catch(() => {
              failed = true;
            });
        } else
          failed = (await Promise.allSettled(destinations.map(run))).some(
            (r) => r.status === "rejected",
          );
        await db.update(
          "chat_rooms",
          { id: roomId },
          { updated_at: new Date().toISOString(), last_responder_id: last },
        );
        if (failed) throw new Error();
        if (kept)
          event("error", { message: "기존 답변을 유지했어요. " + kept });
        else event("done", { roomId });
      } catch {
        event("error", {
          message: "응답을 저장하지 못했어요. 방을 다시 확인하세요.",
        });
      } finally {
        persisted.resolve();
        try {
          stream.close();
        } catch {
          /* disconnected */
        }
      }
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
