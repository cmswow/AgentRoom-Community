import { useState, useRef } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  KeyRound,
  ShieldCheck,
  CheckCircle2,
  LoaderCircle,
} from "lucide-react";
import { models, providers, presets } from "@/constants/defaults";
import { useChat, request, err } from "@/store/useChatStore";
import type { Agent, Bootstrap, KeyProvider } from "@/types/chat";
import { Avatar, Friends } from "./Art";
import { getDevice } from "@/lib/device";
const portals = {
  openai: {
    title: "OpenAI",
    url: "https://platform.openai.com/api-keys",
    step: "OpenAI에 로그인하고 프로젝트를 선택한 뒤 ‘Create new secret key’로 키를 만들어요. 전체 키가 표시될 때 복사하세요.",
    help: "ChatGPT 구독과 API 결제는 별개예요. 잔액과 프로젝트의 모델 권한을 확인하세요.",
  },
  gemini: {
    title: "Google AI Studio",
    url: "https://aistudio.google.com/apikey",
    step: "Google 계정으로 로그인하고 ‘API 키 만들기’를 눌러 프로젝트를 선택하세요. 키가 이미 있다면 사용할 프로젝트의 키를 복사해도 돼요.",
    help: "프로젝트가 보이지 않으면 AI Studio의 프로젝트 메뉴에서 만들거나 가져오세요.",
  },
  meta: {
    title: "Meta 개발자 콘솔",
    url: "https://dev.meta.ai/api-keys",
    step: "Meta 개발자 콘솔에 로그인한 뒤 Model API 접근 권한을 확인하고 API Keys에서 새 키를 만들어 복사하세요.",
    help: "계정과 지역에 따라 접근 신청이나 결제 수단 등록이 필요할 수 있어요.",
  },
  anthropic: {
    title: "Claude Console",
    url: "https://platform.claude.com/settings/keys",
    step: "콘솔에 로그인하고 워크스페이스에서 API 키를 만들어 복사하세요.",
    help: "사용 가능한 크레딧과 모델 ID를 확인하세요.",
  },
};
export function SetupBoard({ agents }: { agents: Agent[] }) {
  const { open } = useChat();
  return (
    <div className="welcome connectBoard">
      <Friends />
      <h2>누구와 먼저 대화할까요?</h2>
      <p>
        에이전트를 골라 API 키를 연결하세요.
        <br />한 명만 연결해도 바로 대화할 수 있어요.
      </p>
      <div className="connectList">
        {agents.map((a) => (
          <button
            className="connectCard"
            key={a.id}
            onClick={() =>
              open("keys", undefined, a.provider_type as KeyProvider)
            }
          >
            <Avatar agent={a} size={46} />
            <span className="connectWho">
              <strong>{a.name}</strong>
              <small>{providers[a.provider_type]}</small>
            </span>
            <span className="connectMore">
              연결하기
              <ChevronRight size={16} />
            </span>
          </button>
        ))}
      </div>
      <span className="hint">
        <ShieldCheck size={16} />
        공식 발급 페이지와 연결 방법을 안내해요.
      </span>
    </div>
  );
}
export function Credentials({ data }: { data: Bootstrap }) {
  const { provider, open, load, toast } = useChat();
  const [key, setKey] = useState<KeyProvider>(
    provider ??
      data.credentialsSummary.find((k) => !k.hasDbKey && !k.hasEnvKey)
        ?.provider ??
      "openai",
  );
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const info = key === "openai-compatible" ? null : portals[key];
  const state = data.credentialsSummary.find((c) => c.provider === key)!;
  const hasKey = state.hasDbKey || state.hasEnvKey;
  const a = data.agents.find((a) => a.provider_type === key);
  const target = a?.name || providers[key];
  const choices = data.credentialsSummary;
  async function connect(fd: FormData) {
    if (pending) return;
    const apiKey = String(fd.get("apiKey") || "").trim() || undefined;
    const model = String(fd.get("model") || "").trim();
    const customBaseUrl =
      key === "openai-compatible"
        ? String(fd.get("customBaseUrl") || "").trim()
        : undefined;
    setSuccess(false);
    setMessage("");
    if (!apiKey && !hasKey) {
      field.current?.focus();
      setMessage("발급받은 API 키를 입력하세요.");
      return;
    }
    if (
      apiKey &&
      (!/^[!-~]{8,4096}$/.test(apiKey) || /^Bearer /i.test(apiKey))
    ) {
      setMessage("공백 없이 API 키만 붙여넣으세요.");
      return;
    }
    setPending(true);
    try {
      const test = await request<{
        ok: boolean;
        latencyMs: number;
        message: string;
      }>("settings/test", "POST", {
        provider: key,
        apiKey,
        customBaseUrl,
        model,
      });
      if (!test.ok) {
        setMessage(test.message);
        return;
      }
      if (apiKey) {
        await request("settings/credentials", "PUT", {
          provider: key,
          apiKey,
          customBaseUrl,
        });
        if (field.current) field.current.value = "";
      }
      if (a && a.model !== model)
        await request("agents/" + a.id, "PATCH", { model });
      await load();
      setMessage(target + " 연결 확인 · " + test.latencyMs + " ms");
      setSuccess(true);
    } catch (e) {
      setMessage(err(e));
    } finally {
      setPending(false);
    }
  }
  async function remove() {
    if (!confirm("이곳에 저장한 키를 삭제할까요? 발급처의 키는 유지돼요."))
      return;
    setPending(true);
    try {
      await request("settings/credentials", "DELETE", { provider: key });
      await load();
      open();
      toast("등록된 키를 삭제했어요.");
    } catch (e) {
      setSuccess(false);
      setMessage(err(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void connect(new FormData(e.currentTarget));
      }}
    >
      <fieldset className="stack connectForm" disabled={pending}>
        <label>
          에이전트 및 제공사
          <select
            value={key}
            onChange={(e) => {
              setKey(e.target.value as KeyProvider);
              setMessage("");
              setSuccess(false);
            }}
          >
            {choices.map((c) => {
              const name = presets.find((p) => p[1] === c.provider)?.[0];
              return (
                <option value={c.provider} key={c.provider}>
                  {name ? name + " · " : ""}
                  {providers[c.provider]}
                  {c.hasDbKey || c.hasEnvKey ? " (등록됨)" : ""}
                </option>
              );
            })}
          </select>
        </label>
        <div key={key} className="stack">
          {info && (
            <details className="issue" open={!hasKey}>
              <summary>
                <KeyRound size={16} />
                {info.title} 키 발급 방법
              </summary>
              <p>{info.step}</p>
              <p>{info.help}</p>
              <a href={info.url} target="_blank" rel="noreferrer noopener">
                {info.title}에서 발급받기
                <ArrowUpRight size={16} />
              </a>
            </details>
          )}
          {key === "openai-compatible" && (
            <label>
              서버에서 허용한 기본 URL
              <input
                name="customBaseUrl"
                required
                type="url"
                defaultValue={state.customBaseUrl || ""}
                placeholder="https://host.example/v1"
              />
            </label>
          )}
          <label>
            API 키{" "}
            {state.hasDbKey
              ? "· 등록됨 ••••" + state.apiKeyLast4
              : state.hasEnvKey
                ? "· 서버에 등록됨"
                : ""}
            <input
              ref={field}
              name="apiKey"
              autoComplete="off"
              spellCheck={false}
              type="password"
              autoCapitalize="none"
              maxLength={4096}
              placeholder={
                hasKey
                  ? "기존 키 사용 또는 새 키 붙여넣기"
                  : "발급받은 키를 여기에 붙여넣기"
              }
              onChange={() => {
                setSuccess(false);
                setMessage("");
              }}
            />
          </label>
          <label>
            대화 모델
            <input
              name="model"
              required
              maxLength={140}
              defaultValue={a?.model || models[key]}
              onChange={() => {
                setSuccess(false);
                setMessage("");
              }}
            />
          </label>
          <p className="note">
            <ShieldCheck size={18} />
            {getDevice()
              ? "키는 이 기기에 암호화해 저장해요. 선택한 API 제공사에는 같은 방에서 다른 AI와 나눈 최근 대화도 함께 전송될 수 있어요."
              : "키는 서버에서 암호화해 저장해요."}{" "}
            연결 확인은 짧은 요청 1건을 보내며, 확인과 대화에 API 비용이 발생할
            수 있어요.
          </p>
        </div>
        {message && (
          <p role="status" className={success ? "ok" : "danger"}>
            {message}
          </p>
        )}
        <div className="endActions">
          {state.hasDbKey && (
            <button
              className="danger"
              type="button"
              onClick={() => void remove()}
            >
              키 삭제
            </button>
          )}
          {success ? (
            <button type="button" className="primary" onClick={() => open()}>
              <CheckCircle2 size={17} />
              대화로 돌아가기
            </button>
          ) : (
            <button className="primary" type="submit">
              {pending ? (
                <>
                  <LoaderCircle size={16} className="spin" />
                  연결 확인 중
                </>
              ) : hasKey ? (
                "연결 확인"
              ) : (
                "확인하고 연결"
              )}
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
