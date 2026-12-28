import {
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { Check, Link2, LoaderCircle, ShieldCheck } from "lucide-react";
import { Friends } from "@/components/Art";

const invalidUrl =
  "https://로 시작하는 서버 주소만 입력해 주세요. 경로, 계정 정보, 쿼리, #은 넣을 수 없어요.";
const ownerKey = /^[a-f0-9]{64}$/i;
const phoneCode =
  /^(?:[2-9a-hj-np-z]{12}|[2-9a-hj-np-z]{4}-[2-9a-hj-np-z]{4}-[2-9a-hj-np-z]{4})$/i;

// Check the raw authority first. URL alone normalizes paths and abbreviated IPs.
export function serverOrigin(value: string): string {
  const match = /^https:\/\/([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?\/?$/i.exec(
    value.trim(),
  );
  if (!match || Number(match[2]) > 65535) return "";
  const host = match[1].toLowerCase();
  const labels = host.split(".");
  if (host.length > 253 || host === "appassets.androidplatform.net") return "";
  const ip =
    labels.length === 4 &&
    labels.every(
      (n) =>
        /^[0-9]{1,3}$/.test(n) && Number(n) <= 255 && String(Number(n)) === n,
    );
  const domain =
    labels.length >= 2 &&
    labels.every((s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) &&
    /^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!);
  if (!domain && !ip && host !== "localhost") return "";
  try {
    const parsed = new URL(match[0]);
    return parsed.hostname === host ? parsed.origin : "";
  } catch {
    return "";
  }
}

function joinError(error: unknown, phone: boolean) {
  // Only display local messages. A relay or host error could echo input.
  const message = error instanceof Error ? error.message : "";
  if (/429|요청이 많/.test(message))
    return "연결 요청이 많아요. 잠시 후 다시 시도해 주세요.";
  if (/시간이 초과|응답이 늦|인터넷|네트워크|연결할 수 없/.test(message))
    return "서버에 연결할 수 없어요. 인터넷 연결과 서버 주소를 확인해 주세요.";
  if (/403|차단|거부/.test(message))
    return "서버에서 연결을 거부했어요. 이 기기의 접근 권한을 확인해 주세요.";
  if (/서버의 응답|서버 응답|프로토콜/.test(message))
    return "AgentRoom Community 서버인지 확인해 주세요. 주소와 서버 버전도 확인해 주세요.";
  if (/인증서/.test(message))
    return "서버 주소와 HTTPS 인증서를 확인해 주세요.";
  if (!phone && /소유자 키가 일치/.test(message))
    return "서버 주소와 소유자 키가 일치하지 않아요. 이 서버의 키를 다시 입력해 주세요.";
  return phone
    ? "연결하지 못했어요. 주소를 확인하고, 코드가 만료됐다면 PC에서 새로 발급해 주세요."
    : "연결하지 못했어요. 서버 주소를 확인하고 해당 서버의 소유자 키를 다시 입력해 주세요.";
}

type SetupError = { field?: "url" | "code"; message: string };

export function ServerSetup({
  phone,
  busy,
  issue,
  onJoin,
  apiMode,
}: {
  phone: boolean;
  busy: boolean;
  issue: string;
  onJoin: (url: string, code: string) => Promise<void>;
  apiMode: ReactNode;
}) {
  const address = useRef<HTMLInputElement>(null);
  const credential = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [pasted, setPasted] = useState(false);
  const [error, setError] = useState<SetupError | undefined>(
    issue ? { message: issue } : undefined,
  );
  function invalid(field: "url" | "code", message: string) {
    setError({ field, message });
    (field === "url" ? address : credential).current?.focus();
  }
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    if (busy) return;
    const text = e.clipboardData.getData("text/plain").trim();
    if (!text) return;
    if (
      (phone || e.currentTarget === address.current) &&
      /[a-f0-9]{64}/i.test(text)
    ) {
      e.preventDefault();
      if (e.currentTarget === address.current) invalid("url", invalidUrl);
      else invalid("code", "PC에서 발급한 휴대폰 연결 코드만 붙여넣으세요.");
      return;
    }
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    const lines = text.split(/\r\n?|\n/).map((line) => line.trim());
    const origin = serverOrigin(lines[0]);
    if (!phone || lines.length !== 2 || !origin || !phoneCode.test(lines[1])) {
      invalid(
        "url",
        phone
          ? "PC에서 복사한 두 줄을 그대로 붙여넣거나 서버 주소와 코드를 따로 입력해 주세요."
          : "서버 주소와 소유자 키를 각각 입력해 주세요.",
      );
      return;
    }
    // A pasted invitation may change the destination. Always require explicit submit.
    setUrl(origin);
    credential.current!.value = lines[1].toUpperCase();
    setPasted(true);
    setError(undefined);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const origin = serverOrigin(url);
    if (!origin) return invalid("url", invalidUrl);
    setUrl(origin);
    const input = credential.current!;
    const raw = input.value.trim();
    if (phone ? !phoneCode.test(raw) : !ownerKey.test(raw)) {
      return invalid(
        "code",
        phone
          ? "휴대폰용 코드에 표시된 영문과 숫자 12자리를 확인해 주세요."
          : "소유자 키는 숫자와 A부터 F까지의 영문자로 구성된 64자리 값이에요.",
      );
    }
    setError(undefined);
    if (!phone) input.value = "";
    try {
      await onJoin(origin, phone ? raw.replaceAll("-", "").toUpperCase() : raw);
    } catch (reason) {
      setError({ message: joinError(reason, phone) });
    }
  }
  return (
    <main className="pr-center pr-setup">
      <div className="pr-setupIn">
        <Friends />
        <h1>{phone ? "내 단톡방에 들어가기" : "내 서버에 연결하기"}</h1>
        <p>
          {phone ? (
            <>
              PC의 <b>휴대폰 연결</b>에서 복사한 주소와 코드를 아래 칸에
              붙여넣거나 서버에서 발급한 코드를 입력하세요.
            </>
          ) : (
            <>
              AgentRoom 서버를 만들 때 설정한 주소와 소유자 키를 입력하세요.
              연결하면 이 PC에서 AI와 휴대폰을 초대할 수 있어요.
            </>
          )}
        </p>
        <form
          className="pr-join"
          autoComplete="off"
          noValidate
          onSubmit={submit}
          aria-busy={busy}
        >
          <div className="pr-setupField">
            <label htmlFor="serverUrl">서버 주소</label>
            <input
              ref={address}
              id="serverUrl"
              name="serverUrl"
              type="url"
              inputMode="url"
              dir="ltr"
              enterKeyHint="next"
              placeholder="https://room.example.com"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={url}
              readOnly={busy}
              required
              aria-invalid={error?.field === "url"}
              aria-describedby={
                error?.field === "url" ? "setupError" : undefined
              }
              onPaste={paste}
              onChange={(e) => {
                const value = e.target.value;
                if (pasted && serverOrigin(value) !== serverOrigin(url)) {
                  credential.current!.value = "";
                  setPasted(false);
                }
                if (/[a-f0-9]{64}/i.test(value)) {
                  setUrl("");
                  return invalid("url", invalidUrl);
                }
                setUrl(value);
                setError(undefined);
              }}
            />
          </div>
          <div className="pr-setupField">
            <label htmlFor="serverCode">
              {phone ? "휴대폰 연결 코드" : "소유자 키"}
            </label>
            <input
              ref={credential}
              id="serverCode"
              name={phone ? "phoneCode" : "ownerKey"}
              type={phone ? "text" : "password"}
              placeholder={phone ? "XXXX-XXXX-XXXX" : "64자리 소유자 키"}
              dir="ltr"
              autoCapitalize={phone ? "characters" : "none"}
              enterKeyHint="go"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              readOnly={busy}
              required
              aria-invalid={error?.field === "code"}
              aria-describedby={
                error?.field === "code" ? "setupError" : "setupSafety"
              }
              onPaste={paste}
              onChange={() => setError(undefined)}
            />
          </div>
          {pasted && (
            <div className="pr-pasteNotice" role="status">
              <Check size={17} aria-hidden />
              <div>
                초대받은 서버를 확인해 주세요.
                <bdi dir="ltr" className="pr-origin">
                  {url}
                </bdi>
              </div>
            </div>
          )}
          {error && (
            <p id="setupError" role="alert">
              {error.message}
            </p>
          )}
          <button type="submit" className="primary" disabled={busy}>
            {busy ? (
              <LoaderCircle size={18} className="spin" />
            ) : (
              <Link2 size={18} />
            )}
            {busy ? "연결 중…" : "단톡방 연결"}
          </button>
        </form>
        <p id="setupSafety">
          <ShieldCheck size={17} aria-hidden />
          {phone
            ? "초대받은 서버 주소를 확인하세요. 코드는 10분 동안 한 번만 쓸 수 있어요."
            : "본인이 관리하는 서버에만 연결하세요. 소유자 키는 다른 사람이나 AI에게 보내지 마세요."}
        </p>
        {apiMode}
      </div>
    </main>
  );
}
