import type { MessageTranslation, NativeMessage, NativeWeChatClient } from "@agent-wechat/shared";
import { messagePresentation } from "../message-presentation.ts";
import { ayamiText } from "./ayami-text.ts";

const HISTORY = 14;
const READABLE = ["text", "reply"];

export type AyamiRequest = {
  kind: "read" | "draft";
  name: string;
  text: string;
  history: { own: boolean; text: string }[];
};

/** What the panel shows, whichever question was asked. */
export type AyamiAnswer = {
  source?: string;
  translation?: string;
  summary?: string;
  chinese: string;
  meaning: string;
  warning: string;
};

function hasReadableText(message: NativeMessage): boolean {
  return READABLE.includes(messagePresentation(message)) && !message.recall && !!message.body?.trim();
}

/** Only the other person's text can be read; the owner's own messages need no translation. */
export function canAskAyami(message: NativeMessage): boolean {
  return message.direction === "incoming" && hasReadableText(message);
}

export function latestReadable(messages: NativeMessage[]): NativeMessage | undefined {
  return messages.filter(canAskAyami).at(-1);
}

/** Recent text of this chat for context. With `before`, only what came before that message. */
export function ayamiHistory(messages: NativeMessage[], before?: NativeMessage): AyamiRequest["history"] {
  const end = before ? messages.findIndex((message) => message.id === before.id) : messages.length;
  return messages
    .slice(0, Math.max(0, end))
    .filter((message) => (message.direction === "incoming" || message.direction === "outgoing") && hasReadableText(message))
    .slice(-HISTORY)
    .map((message) => ({ own: message.direction === "outgoing", text: message.body! }));
}

export async function askAyami(request: AyamiRequest, signal: AbortSignal, transport: typeof fetch = globalThis.fetch): Promise<AyamiAnswer> {
  const response = await transport("/__dev/ayami", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) throw new Error(ayamiText.failed);
  const value: Record<string, string> = await response.json();
  return request.kind === "read"
    ? {
        source: request.text,
        translation: value.th,
        summary: value.summary_th,
        chinese: value.reply_zh ?? "",
        meaning: value.reply_th ?? "",
        warning: value.note_th ?? "",
      }
    : { chinese: value.zh ?? "", meaning: value.th ?? "", warning: value.note_th ?? "" };
}

type ReadingClient = Pick<NativeWeChatClient, "transcribeMessage" | "translateMessage" | "clearMessageTranslation">;

/**
 * The simulator has no translation service and only labels the original text, so Ayami translates there.
 * The translation is kept by the page, not by the hub.
 */
export function ayamiReadingClient(client: ReadingClient, messages: () => NativeMessage[]): ReadingClient {
  return {
    transcribeMessage: (...args) => client.transcribeMessage(...args),
    clearMessageTranslation: (...args) => client.clearMessageTranslation(...args),
    async translateMessage(account, messageId, to, signal): Promise<MessageTranslation> {
      const message = messages().find((row) => row.accountId === account && row.id === messageId);
      const text = message?.body?.trim();
      if (!message || !text || !hasReadableText(message)) return client.translateMessage(account, messageId, to, signal);
      const response = await globalThis.fetch("/__dev/ayami", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "translate", text, to }),
        signal,
      });
      if (!response.ok) throw new Error(ayamiText.failed);
      const value: { text: string } = await response.json();
      return { provider: "Ayami", text: value.text, to };
    },
  };
}

type Listener = (message: NativeMessage) => void;
const listeners = new Set<Listener>();

/** Ask from a message's menu. The open chat's panel answers. */
export function requestAyami(message: NativeMessage): void {
  for (const listener of listeners) listener(message);
}

export function onAyamiRequest(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
