import type { Agent, Provider, KeyProvider } from "@/types/chat";
export const providers: Record<Provider, string> = {
  openai: "OpenAI",
  gemini: "Google Gemini",
  meta: "Meta",
  anthropic: "Anthropic",
  "openai-compatible": "OpenAI 호환",
  "mcp-external": "외부 MCP",
};
export const models: Record<KeyProvider, string> = {
  openai: "gpt-6-luna",
  gemini: "gemini-3.5-flash-lite",
  meta: "muse-ember-1.1",
  anthropic: "claude-sonnet-4-6",
  "openai-compatible": "",
};
export const presets = [
  [
    "닷",
    "openai",
    "실행과 분석",
    "emerald",
    "구조적으로 분석하고 결론과 실행 가능한 절차를 명확하게 제시하세요. 코드와 업무 자동화에 강점을 발휘하세요.",
  ],
  [
    "제미니",
    "gemini",
    "리서치와 비교",
    "blue",
    "근거와 불확실성을 구분하고, 다양한 정보와 문서를 비교해 정리하세요. 실제로 검색한 경우에만 출처를 제시하세요.",
  ],
  [
    "뮤즈",
    "meta",
    "기획과 아이디어",
    "violet",
    "창의적이고 실용적인 대안과 생활 속 아이디어를 제안하고, 단계별 계획을 세우세요.",
  ],
] as const;
export function builtIn(i: number, user_id: string): Agent {
  const [name, provider_type, role, accent_color, system_prompt] = presets[i];
  const created_at = new Date(Date.now() + i).toISOString();
  return {
    name,
    handle: name,
    provider_type,
    role,
    accent_color,
    system_prompt,
    id: crypto.randomUUID(),
    user_id,
    model: models[provider_type],
    description: role,
    avatar_emoji: "",
    enable_web_search: false,
    temperature: 0.7,
    is_built_in: true,
    created_at,
    updated_at: created_at,
  };
}
export const prompts = [
  "@전체 이번 주말 서울 근교 당일치기 코스 각자 스타일대로 1개씩 추천해줘",
  "@닷 @제미니 노트북 구매 기준 비교해주고 최종 추천 정리해줘",
  "@뮤즈 오늘 해야 할 일 우선순위 정리하고 실행 체크리스트 만들어줘",
];
