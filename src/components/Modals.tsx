import { useState, useEffect, useRef, type ReactNode } from "react";
import { motion } from "motion/react";
import { X, Copy, Globe2, RefreshCw, KeyRound } from "lucide-react";
import type { Agent, Bootstrap, KeyProvider, Provider } from "@/types/chat";
import { Credentials } from "./Connections";
import { providers, models } from "@/constants/defaults";
import { useChat, request, err, type Modal } from "@/store/useChatStore";
import { getDevice } from "@/lib/device";
import { Avatar } from "./Art";

type Props = { data: Bootstrap };
function Form({
  children,
  submit,
  label = "저장",
  remove,
}: {
  children: ReactNode;
  submit: (fields: FormData) => Promise<void>;
  label?: string;
  remove?: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(fn: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await fn();
      useChat.getState().open();
    } catch (e) {
      setError(err(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        void run(() => submit(fd));
      }}
    >
      <fieldset disabled={pending} className="stack">
        {children}
        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
        <div className="endActions">
          {remove && (
            <button
              className="danger"
              type="button"
              onClick={() =>
                confirm("삭제할까요? 되돌릴 수 없어요.") && void run(remove)
              }
            >
              삭제
            </button>
          )}
          <button className="primary">{pending ? "저장 중…" : label}</button>
        </div>
      </fieldset>
    </form>
  );
}
function NewRoom({ data }: Props) {
  const mutate = useChat((s) => s.mutate);
  return (
    <Form
      submit={(fd) =>
        mutate(
          "rooms",
          "POST",
          {
            name: fd.get("name"),
            participant_ids: fd.getAll("agent"),
            response_mode: fd.get("mode"),
          },
          true,
        )
      }
      label="채팅방 만들기"
    >
      <label>
        채팅방 이름
        <input
          name="name"
          required
          maxLength={60}
          placeholder="새 채팅방"
          autoFocus
        />
      </label>
      <label>
        답변 방식
        <select name="mode">
          <option value="parallel">동시 답변</option>
          <option value="sequential">순차 토론</option>
        </select>
      </label>
      <section>
        <h3>참여 에이전트</h3>
        {data.agents.map((a) => (
          <label className="person" key={a.id}>
            <Avatar agent={a} />
            {a.name}
            <input
              name="agent"
              type="checkbox"
              value={a.id}
              defaultChecked={a.is_built_in}
            />
          </label>
        ))}
      </section>
    </Form>
  );
}
function AgentForm({ edit }: { edit?: Agent }) {
  const { mutate, open, busy } = useChat();
  const [provider, setProvider] = useState<Provider>(
    edit?.provider_type || "anthropic",
  );
  const [temperature, setTemperature] = useState(edit?.temperature ?? 0.7);
  const path = "agents" + (edit ? "/" + edit.id : "");
  const external = provider === "mcp-external";
  const keyProvider = provider as KeyProvider;
  return (
    <Form
      submit={async (fd) => {
        if (busy) throw new Error("현재 답변을 마친 다음 변경하세요.");
        const input = {
          ...Object.fromEntries(fd),
          provider_type: provider,
          temperature,
          model: external ? "" : fd.get("model"),
          enable_web_search: fd.has("enable_web_search"),
        };
        await mutate(path, edit ? "PATCH" : "POST", input);
      }}
      remove={
        edit && !edit.is_built_in ? () => mutate(path, "DELETE") : undefined
      }
    >
      <div className="pair">
        <label>
          이름
          <input
            name="name"
            defaultValue={edit?.name}
            required
            maxLength={60}
            placeholder="클로드"
          />
        </label>
        <label>
          핸들 (@ 제외)
          <input
            name="handle"
            defaultValue={edit?.handle}
            maxLength={24}
            readOnly={edit?.is_built_in}
            required
            placeholder="클로드"
          />
        </label>
      </div>
      <label>
        제공사
        <select
          value={provider}
          disabled={edit?.is_built_in}
          onChange={(e) => setProvider(e.target.value as Provider)}
        >
          {Object.entries(providers)
            .filter(
              ([k]) =>
                !getDevice() ||
                !["openai-compatible", "mcp-external"].includes(k),
            )
            .map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
        </select>
      </label>
      {!external ? (
        <>
          <label>
            모델 ID
            <input
              name="model"
              key={provider}
              required
              maxLength={140}
              defaultValue={
                provider === edit?.provider_type
                  ? edit.model
                  : models[keyProvider]
              }
              placeholder="모델 ID"
            />
          </label>
          {["openai", "gemini", "meta"].includes(provider) && (
            <label className="person">
              <Globe2 size={18} />웹 검색 허용
              <input
                type="checkbox"
                name="enable_web_search"
                defaultChecked={edit?.enable_web_search}
              />
            </label>
          )}
          <label>
            응답 다양성 · {temperature.toFixed(1)}
            <input
              type="range"
              min={0}
              max={2}
              step={0.1}
              value={temperature}
              onChange={(e) => setTemperature(Number(e.target.value))}
            />
          </label>
        </>
      ) : (
        <p>
          멘션한 요청은 대기열에 저장돼요. 외부 앱이 MCP로 가져가서 답변을
          게시할 수 있어요.
        </p>
      )}
      <label>
        역할
        <input
          name="role"
          defaultValue={edit?.role}
          required
          maxLength={120}
          placeholder="글쓰기와 교정"
        />
      </label>
      <label>
        설명
        <input
          name="description"
          defaultValue={edit?.description}
          maxLength={500}
        />
      </label>
      <label>
        시스템 지침
        <textarea
          name="system_prompt"
          rows={3}
          defaultValue={edit?.system_prompt}
          maxLength={8000}
          placeholder="에이전트에게 원하는 답변 방식을 적어 주세요."
        />
      </label>
      <div className="pair">
        <label>
          프로필 문자
          <input
            name="avatar_emoji"
            defaultValue={edit?.avatar_emoji}
            maxLength={16}
            placeholder="기본 아바타"
          />
        </label>
        <label>
          색상
          <select
            name="accent_color"
            defaultValue={edit?.accent_color || "orange"}
          >
            {Object.entries({
              emerald: "초록",
              blue: "파랑",
              violet: "보라",
              orange: "주황",
              pink: "분홍",
              slate: "회색",
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!external && edit && (
        <button
          type="button"
          className="outlineBtn"
          onClick={() => open("keys", undefined, keyProvider)}
        >
          <KeyRound size={16} />
          API 키 설정
        </button>
      )}
    </Form>
  );
}
function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <label>
      {label}
      <div className="inline">
        <input readOnly onFocus={(e) => e.target.select()} value={value} />
        <button
          aria-label={label + " 복사"}
          className="outlineBtn"
          onClick={() =>
            navigator.clipboard
              .writeText(value)
              .then(() => setCopied(true))
              .catch(() =>
                useChat.getState().toast("직접 선택해서 복사하세요."),
              )
          }
        >
          {copied ? "복사됨" : <Copy size={16} />}
        </button>
      </div>
    </label>
  );
}
function Mcp({ data }: Props) {
  const { load } = useChat();
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const prefix = data.settings.mcp_token_prefix;
  async function issue(revoke = false) {
    if (prefix && !confirm("기존 토큰이 즉시 만료돼요. 계속할까요?")) return;
    setBusy(true);
    setError("");
    try {
      const res = await request<{ token?: string }>(
        "settings/mcp-token",
        revoke ? "DELETE" : "POST",
        {},
      );
      setToken(res.token || "");
      await load();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <CopyField
        label="MCP Endpoint URL"
        value={location.origin + "/api/mcp"}
      />
      {token ? (
        <>
          <CopyField label="Bearer Token" value={token} />
          <p className="danger">
            지금만 보이는 토큰이에요. 이 방을 포함한 모든 방의 읽기와 게시
            권한을 줘요.
          </p>
        </>
      ) : (
        <p>
          {prefix ? "사용 중인 토큰 · " + prefix + "…" : "아직 토큰이 없어요."}
        </p>
      )}
      <button className="primary" disabled={busy} onClick={() => void issue()}>
        <RefreshCw size={16} />
        MCP 토큰 {prefix ? "재발급" : "발급"}
      </button>
      {prefix && (
        <button
          className="danger"
          disabled={busy}
          onClick={() => void issue(true)}
        >
          토큰 폐기
        </button>
      )}
      {error && <p className="danger">{error}</p>}
      <h3>외부 에이전트 연결</h3>
      <p>
        OpenAI Dots, Meta Muse, Gemini Agent 등에서 사용자 지정 MCP와 Bearer
        인증을 지원하는지 먼저 확인하세요.
      </p>
      <ol className="guide">
        <li>
          커넥터에서 Streamable HTTP를 선택하고 위 URL과 토큰을 등록하세요.
        </li>
        <li>외부 MCP 에이전트를 추가해 방에 초대하고 멘션하세요.</li>
        <li>
          외부 앱에서 get_pending_mentions로 요청을 읽고 post_agent_message로
          답변하도록 지시하세요.
        </li>
      </ol>
      {data.user.local && (
        <p>
          로컬 데모는 이 PC에서만 연결돼요. 원격 연결에는 배포한 HTTPS 주소가
          필요해요.
        </p>
      )}
    </div>
  );
}
function WebSearch({ data }: Props) {
  const { active, load } = useChat();
  const room = data.rooms.find((r) => r.id === active);
  const agents = data.agents.filter(
    (a) =>
      room?.participant_ids.includes(a.id) &&
      ["gemini", "openai", "meta"].includes(a.provider_type),
  );
  return (
    <Form
      submit={async (fd) => {
        for (const a of agents) {
          const enabled = fd.has(a.id);
          if (a.enable_web_search !== enabled)
            await request("agents/" + a.id, "PATCH", {
              enable_web_search: enabled,
            });
        }
        await load();
      }}
    >
      <p>
        검색 도구를 사용할 에이전트를 선택하세요. 모든 방에 적용돼요. 실제
        검색에는 연결된 API 키가 필요하며 비용이 발생할 수 있어요.
      </p>
      <div>
        {agents.map((a) => (
          <label className="person" key={a.id}>
            <Avatar agent={a} />
            <span>
              {a.name}
              <small>{a.model}</small>
            </span>
            <input
              type="checkbox"
              name={a.id}
              defaultChecked={a.enable_web_search}
            />
          </label>
        ))}
      </div>
    </Form>
  );
}
function Preferences({ data }: Props) {
  const { mutate } = useChat();
  return (
    <Form
      submit={(fd) =>
        mutate("settings", "PATCH", {
          theme: fd.get("theme"),
          max_context_messages: Number(fd.get("limit")),
        })
      }
    >
      <label>
        테마
        <select name="theme" defaultValue={data.settings.theme}>
          <option value="system">시스템 설정</option>
          <option value="light">라이트</option>
          <option value="dark">다크</option>
        </select>
      </label>
      <label>
        답변에 참고할 최근 메시지 수 (4–50)
        <input
          name="limit"
          type="number"
          min={4}
          max={50}
          required
          defaultValue={data.settings.max_context_messages}
        />
      </label>
      <p>이 모드의 대화와 API 키는 이 기기에 암호화해 저장해요. 같은 방에서 다른 AI와 나눈 최근 대화도 응답할 API 제공사에 전달될 수 있어요. 분리하려면 다른 방을 사용하세요.</p>
    </Form>
  );
}
export function Modals({ modal, data }: { modal: Modal; data: Bootstrap }) {
  const { edit, open } = useChat();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const label = {
    search: "웹 검색 설정",
    agent: edit ? "에이전트 설정" : "에이전트 추가",
    keys: "API 키 설정",
    new: "새 채팅방",
    mcp: "MCP 커넥터",
    settings: "환경설정",
  }[modal];
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={() => open()}
      onMouseDown={(e) => {
        if (e.target === ref.current) open();
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="modalBody"
      >
        <div className="sectionHead">
          <h2>{label}</h2>
          <button className="icon" aria-label="닫기" onClick={() => open()}>
            <X />
          </button>
        </div>
        {modal === "search" ? (
          <WebSearch data={data} />
        ) : modal === "agent" ? (
          <AgentForm edit={edit} />
        ) : modal === "new" ? (
          <NewRoom data={data} />
        ) : modal === "keys" ? (
          <Credentials data={data} />
        ) : modal === "mcp" ? (
          <Mcp data={data} />
        ) : (
          <Preferences data={data} />
        )}
      </motion.div>
    </dialog>
  );
}
