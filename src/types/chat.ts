export const keyProviders = [
  "openai",
  "gemini",
  "meta",
  "anthropic",
  "openai-compatible",
] as const;
export type KeyProvider = (typeof keyProviders)[number];
export type Provider = KeyProvider | "mcp-external";
type Owned = { id: string; user_id: string; created_at: string };
export interface Agent extends Owned {
  handle: string;
  name: string;
  provider_type: Provider;
  model: string;
  role: string;
  description: string;
  avatar_emoji: string;
  accent_color: string;
  system_prompt: string;
  enable_web_search: boolean;
  temperature: number;
  is_built_in: boolean;
  updated_at: string;
}
export interface Room extends Owned {
  name: string;
  type: "direct" | "group";
  response_mode: "parallel" | "sequential";
  unmentioned_policy: "all" | "first" | "last-responder";
  last_responder_id: string | null;
  updated_at: string;
  participant_ids: string[];
}
export interface Message extends Owned {
  room_id: string;
  sender_type: "user" | "agent" | "system";
  agent_id: string | null;
  content: string;
  mentioned_ids: string[];
  is_all_mention: boolean;
  reply_to_message_id: string | null;
  status: "streaming" | "done" | "error" | "aborted" | "queued_mcp";
  source: "user" | "api" | "mcp" | "demo";
  error_message: string | null;
  model_used: string | null;
}
export interface Context {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
}
export interface Credential {
  id: string;
  user_id: string;
  provider: KeyProvider;
  encrypted_api_key: string;
  api_key_iv: string;
  api_key_tag: string;
  api_key_last4: string;
  custom_base_url: string | null;
  updated_at: string;
}
export interface Settings {
  user_id: string;
  theme: "light" | "dark" | "system";
  max_context_messages: number;
  mcp_token_prefix: string | null;
  initialized_at: string | null;
  updated_at: string;
}
export interface Summary {
  provider: KeyProvider;
  hasDbKey: boolean;
  hasEnvKey: boolean;
  apiKeyLast4: string | null;
  customBaseUrl: string | null;
}
export interface Bootstrap {
  user: {
    id: string;
    email: string;
    local: boolean;
    demo?: boolean;
    device?: "Windows" | "Android";
  };
  settings: Settings;
  credentialsSummary: Summary[];
  rooms: Room[];
  agents: Agent[];
  initialMessagesByRoom: Record<string, Message[]>;
}
export type StreamData = {
  init: {
    userMessage: Message | null;
    agentMessages: Message[];
    skippedHandles: string[];
  };
  delta: { messageId: string; delta: string };
  assistant_queued: { message: Message };
  assistant_done: { message: Message };
  assistant_error: { message: Message };
  done: { roomId: string };
  error: { message: string };
};
