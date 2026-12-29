import { useLayoutEffect, useEffect, useState, useRef } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  ArrowUpRight,
  ArrowDown,
  ClipboardCheck,
  Copy,
  Forward,
  Globe2,
  Hourglass,
  Laptop,
  MapPinned,
  RotateCcw,
  Square,
  UsersRound,
  X,
} from "lucide-react";
import { ThinkingLoader } from "./ui/thinking-loader-clean";
import { Avatar, Friends } from "./Art";
import {
  useChat,
  ui,
  request,
  merge,
  members,
  err,
} from "@/store/useChatStore";
import { SetupBoard } from "./Connections";
import { copyText } from "@/lib/device";
import { prompts } from "@/constants/defaults";
import type {
  Agent,
  Room,
  Bootstrap,
  Message,
  KeyProvider,
} from "@/types/chat";

function focusInput() {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLTextAreaElement>("#message");
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  });
}
function Welcome({ room, agents }: { room: Room; agents: Agent[] }) {
  const { send, busy } = useChat();
  const relay = room.response_mode === "sequential";
  const samples = [
    {
      icon: MapPinned,
      label: "주말 여행 추천",
      text: "서울 근교 당일치기 코스 추천해 줘",
      tone: "green",
    },
    {
      icon: Laptop,
      label: "노트북 비교",
      text: "노트북 구매 기준을 비교해 줘",
      tone: "sky",
    },
    {
      icon: ClipboardCheck,
      label: "오늘의 할 일",
      text: "오늘 할 일의 순서를 정해 줘",
      tone: "purple",
    },
  ];
  return (
    <div className="welcome">
      <Friends />
      <h2>{relay ? "어떤 주제로 토론할까요?" : "무엇을 함께 이야기할까요?"}</h2>
      <p>
        {relay ? (
          "참여 순서대로 앞선 답변을 읽고 의견을 더해요."
        ) : (
          <>
            {" "}
            <span>
              <b>@</b>로 원하는 에이전트를 부르거나
            </span>{" "}
            <span>
              <b>@전체</b>로 모두에게 물어보세요.
            </span>
          </>
        )}
      </p>
      <div className="samples">
        {samples.map(({ icon: Icon, label, text, tone }, i) => {
          const prompt = prompts[i];
          const valid = prompt
            .match(/@[가-힣]+/g)
            ?.every(
              (h) => h === "@전체" || agents.some((a) => "@" + a.handle === h),
            );
          const value = valid
            ? prompt
            : prompt.replace(/^(?:@\S+\s+)+/, "@전체 ");
          return (
            <button
              className="sample"
              key={label}
              title={value}
              disabled={busy}
              onClick={() => void send(value)}
            >
              <span className={"sampleIcon " + tone}>
                <Icon size={21} />
              </span>
              <span className="sampleWords">
                <strong>{label}</strong>
                <span>{text}</span>
              </span>
              <ArrowUpRight size={17} className="go" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

const fmt = new Intl.DateTimeFormat("ko-KR", {
  hour: "numeric",
  minute: "2-digit",
});
function Bubble({
  message: m,
  agents,
  people,
}: {
  message: Message;
  agents: Agent[];
  people: Agent[];
}) {
  const { open, send, busy, toast } = useChat();
  const [forward, setForward] = useState(false);
  const user = m.sender_type === "user";
  const a = agents.find((a) => a.id === m.agent_id);
  const others = people.filter((p) => p.id !== m.agent_id);
  const time = (
    <time
      dateTime={m.created_at}
      title={new Date(m.created_at).toLocaleString("ko-KR")}
    >
      {fmt.format(new Date(m.created_at))}
    </time>
  );
  if (user)
    return (
      <article className="mine">
        {time}
        <div>{m.content}</div>
      </article>
    );
  return (
    <article className="bubble" data-source={m.source} data-status={m.status}>
      {a ? (
        <Avatar agent={a} size={39} />
      ) : (
        <span className="customAvatar">?</span>
      )}
      <div className="msgBody">
        <div className="metadata">
          <strong className={a?.accent_color}>
            {a?.name || "이전 에이전트"}
          </strong>
          {m.source === "demo" ? (
            <button
              className="badge"
              disabled={!a}
              title="API 키 설정"
              onClick={() =>
                open("keys", undefined, a?.provider_type as KeyProvider)
              }
            >
              데모 응답
            </button>
          ) : (
            <span className="badge">
              {m.source === "mcp" ? "외부 에이전트 (MCP)" : m.model_used}
            </span>
          )}
          {time}
        </div>
        {!m.content && m.status === "streaming" && (
          <ThinkingLoader variant="plain" size="sm" phases={["답변 준비 중"]} />
        )}
        {m.content && (
          <div className={"md " + (m.status === "streaming" ? "writing" : "")}>
            <Markdown
              remarkPlugins={[remarkGfm]}
              components={{
                a: (props) => (
                  <a
                    href={props.href}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {props.children}
                  </a>
                ),
                img: (props) => <span>{props.alt}</span>,
              }}
            >
              {m.content}
            </Markdown>
          </div>
        )}
        {m.status === "queued_mcp" && (
          <div className="line">
            <Hourglass size={15} />
            외부 에이전트의 답변을 기다리고 있어요.
          </div>
        )}
        {m.status === "error" && <p className="danger">{m.error_message}</p>}
        {m.status === "aborted" && <p className="line">생성 중지됨</p>}
        {m.status === "done" && m.error_message && (
          <p className="line">{m.error_message}</p>
        )}
        {m.status !== "streaming" && m.status !== "queued_mcp" && (
          <div className="tools">
            {m.content && (
              <button
                title="답변 복사"
                onClick={() =>
                  copyText(m.content)
                    .then(() => toast("답변을 복사했어요."))
                    .catch(() => toast("클립보드 권한을 확인하세요."))
                }
              >
                <Copy />
                복사
              </button>
            )}
            {m.source !== "mcp" && people.some((p) => p.id === m.agent_id) && (
              <button disabled={busy} onClick={() => void send("", m.id)}>
                <RotateCcw />
                {m.status === "error" ? "재시도" : "재생성"}
              </button>
            )}
            {!!others.length && m.status === "done" && (
              <button
                disabled={busy}
                aria-expanded={forward}
                onClick={() => setForward(!forward)}
              >
                <Forward />
                다른 에이전트에게 전달
              </button>
            )}
          </div>
        )}
        {forward && (
          <div className="quick">
            {others.map((p) => (
              <button
                className="pill"
                key={p.id}
                onClick={() => {
                  ui({
                    reply: m,
                    draft:
                      "@" +
                      p.handle +
                      " 방금 " +
                      (a?.name || "다른 에이전트") +
                      "의 답변을 바탕으로 실행 계획을 짜줘",
                  });
                  setForward(false);
                  focusInput();
                }}
              >
                <Avatar agent={p} size={20} />
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

export function Thread({ room, data }: { room: Room; data: Bootstrap }) {
  const ref = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const [show, setShow] = useState(false);
  const [older, setOlder] = useState(true);
  const [loading, setLoading] = useState(false);
  const { setRows, toast, busy } = useChat();
  const rows = data.initialMessagesByRoom[room.id] || [];
  const people = members(room, data.agents);
  const needsSetup =
    !data.user.demo &&
    !people.some(
      (a) =>
        a.provider_type === "mcp-external" ||
        data.credentialsSummary.some(
          (c) => c.provider === a.provider_type && (c.hasEnvKey || c.hasDbKey),
        ),
    );
  useLayoutEffect(() => {
    if (ref.current && bottom.current)
      ref.current.scrollTop = ref.current.scrollHeight;
  }, [rows]);
  async function more() {
    if (!ref.current || loading) return;
    setLoading(true);
    try {
      const prev = await request<Message[]>(
        "rooms/" +
          room.id +
          "/messages?before=" +
          encodeURIComponent(rows[0].created_at),
      );
      if (prev.length < 50) setOlder(false);
      if (!ref.current) return;
      const offset = ref.current.scrollHeight - ref.current.scrollTop;
      bottom.current = false;
      setRows(room.id, merge(prev, rows));
      requestAnimationFrame(() => {
        if (ref.current)
          ref.current.scrollTop = ref.current.scrollHeight - offset;
      });
    } catch (e) {
      toast(err(e));
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="threadWrap">
      <div
        className="thread"
        ref={ref}
        onScroll={(e) => {
          const t = e.currentTarget;
          bottom.current = t.scrollHeight - t.scrollTop - t.clientHeight < 90;
          setShow(!bottom.current);
        }}
      >
        {!rows.length ? (
          needsSetup ? (
            <SetupBoard agents={people} />
          ) : (
            <Welcome room={room} agents={people} />
          )
        ) : (
          <div className="transcript">
            {older && rows.length >= 50 && (
              <button
                className="tinyBtn older"
                disabled={loading || busy}
                onClick={() => void more()}
              >
                이전 대화 보기
              </button>
            )}
            {rows.map((m) => (
              <Bubble
                message={m}
                agents={data.agents}
                people={people}
                key={m.id}
              />
            ))}
          </div>
        )}
      </div>
      {show && !!rows.length && (
        <button
          aria-label="맨 아래로"
          className="toBottom"
          onClick={() => {
            bottom.current = true;
            if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
          }}
        >
          <ArrowDown size={18} />
        </button>
      )}
    </div>
  );
}

export function Composer({ room, data }: { room: Room; data: Bootstrap }) {
  const { draft, reply, send, busy, stop, open } = useChat();
  const [at, setAt] = useState<number | null>(null);
  const [cursor, setCursor] = useState(0);
  const [index, setIndex] = useState(0);
  const composing = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const people = members(room, data.agents);
  const choices = [
    { handle: "전체", agent: null },
    ...people.map((agent) => ({ handle: agent.handle, agent })),
  ];
  const matches =
    at === null
      ? []
      : choices.filter((c) => c.handle.startsWith(draft.slice(at + 1, cursor)));
  const web = people.filter((a) =>
    ["openai", "gemini", "meta"].includes(a.provider_type),
  );
  const search = web.some((a) => a.enable_web_search);
  useEffect(() => {
    if (at !== null)
      document
        .querySelector('.suggest [aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [at, index]);
  function suggest(el: HTMLTextAreaElement) {
    const end = el.selectionStart;
    const match = /(?:^|\s)@([\p{L}\p{M}\p{N}_-]*)$/u.exec(
      el.value.slice(0, end),
    );
    setAt(match ? end - match[1].length - 1 : null);
    setCursor(end);
    setIndex(0);
  }
  function insert(handle: string) {
    const end =
      at === null ? (input.current?.selectionEnd ?? draft.length) : cursor;
    const start = at ?? input.current?.selectionStart ?? end;
    const prefix = draft.slice(0, start);
    const next =
      prefix + (prefix && !/\s$/.test(prefix) ? " " : "") + "@" + handle + " ";
    ui({ draft: next + draft.slice(end).trimStart() });
    setAt(null);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
    });
  }
  useLayoutEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 144) + "px";
    }
    if (!draft) setAt(null);
  }, [draft]);
  function submit() {
    if (!composing.current && draft.trim() && !busy) {
      setAt(null);
      void send(draft);
    }
  }
  return (
    <footer className="compose">
      <div className="composeBox">
        {reply && (
          <div className="reply">
            <Forward size={15} />
            <span className="truncate">{reply.content}</span>
            <button
              className="icon"
              onClick={() => ui({ reply: undefined })}
              aria-label="전달 취소"
            >
              <X />
            </button>
          </div>
        )}
        <div className="quick">
          {choices.map(({ handle, agent }) => (
            <button
              className={"pill " + (agent?.accent_color || "all")}
              key={handle}
              disabled={busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(handle)}
            >
              {agent ? (
                <Avatar agent={agent} size={21} />
              ) : (
                <UsersRound size={15} />
              )}
              @{handle}
            </button>
          ))}
        </div>
        <div className="inputRow">
          {!!matches.length && (
            <div
              className="pop suggest"
              role="listbox"
              aria-label="에이전트 멘션"
            >
              {matches.map(({ handle, agent }, i) => (
                <button
                  role="option"
                  aria-selected={index === i}
                  className={index === i ? "highlight" : ""}
                  key={handle}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(handle)}
                >
                  {agent ? <Avatar agent={agent} /> : <UsersRound size={22} />}@
                  {handle}
                  <small>{agent?.role || "모든 참여자"}</small>
                </button>
              ))}
            </div>
          )}
          <textarea
            id="message"
            ref={input}
            rows={1}
            value={draft}
            maxLength={16000}
            readOnly={busy}
            aria-label="메시지"
            placeholder={
              busy ? "답변을 생성하고 있어요…" : "메시지 입력 또는 @로 멘션"
            }
            onCompositionStart={() => {
              composing.current = true;
              setAt(null);
            }}
            onCompositionEnd={(e) => {
              composing.current = false;
              suggest(e.currentTarget);
            }}
            onChange={(e) => {
              ui({ draft: e.target.value });
              if (!composing.current) suggest(e.target);
            }}
            onClick={(e) => suggest(e.currentTarget)}
            onBlur={() => setTimeout(() => setAt(null), 130)}
            onKeyDown={(e) => {
              if (
                composing.current ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              )
                return;
              if (
                e.key === "Escape" ||
                e.key === "ArrowLeft" ||
                e.key === "ArrowRight"
              ) {
                setAt(null);
                return;
              }
              if (matches.length && ["ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                setIndex(
                  (index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
                    matches.length,
                );
                return;
              }
              if (
                (e.key === "Enter" && !e.shiftKey) ||
                (e.key === "Tab" && matches.length)
              ) {
                e.preventDefault();
                if (matches[index]) insert(matches[index].handle);
                else if (!e.repeat) submit();
              }
            }}
          />
          {web.length > 0 && (
            <button
              title="에이전트별 웹 검색 설정"
              aria-label="웹 검색 설정"
              disabled={busy}
              className={"icon search " + (search ? "active" : "")}
              onClick={() => open("search")}
            >
              <Globe2 />
            </button>
          )}
          {busy ? (
            <button className="send stop" aria-label="생성 중지" onClick={stop}>
              <Square size={15} fill="currentColor" />
            </button>
          ) : (
            <button
              className="send"
              disabled={!draft.trim()}
              aria-label="메시지 전송"
              onClick={submit}
            >
              <ArrowUp size={23} strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>
      <div className="footnote">
        <span>Enter 전송</span>
        <i />
        Shift + Enter 줄바꿈
      </div>
    </footer>
  );
}
