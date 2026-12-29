import { useEffect, useId, useRef, useState } from "react";
import type { NativeMessage } from "@agent-wechat/shared";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Spinner } from "../primitives/spinner.tsx";
import { type AyamiAnswer, type AyamiRequest, askAyami, ayamiHistory, latestReadable, onAyamiRequest } from "./ayami-state.ts";
import { ayamiText } from "./ayami-text.ts";
import "./ayami-panel.css";

/**
 * Reads the other person's message in Thai and drafts Chinese for the composer.
 * It only fills the composer: sending stays with the person. Mount it with a key per chat,
 * so an answer that arrives after switching chats is dropped.
 */
export function AyamiPanel({
  account,
  threadId,
  name,
  messages,
  hasDraft,
  enabled,
  insert,
}: {
  account: string;
  threadId: string;
  name: string;
  messages: NativeMessage[];
  hasDraft: boolean;
  enabled: boolean;
  insert: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [want, setWant] = useState("");
  const [working, setWorking] = useState(false);
  const [answer, setAnswer] = useState<AyamiAnswer | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const bodyId = useId();
  const latest = latestReadable(messages);

  async function ask(request: AyamiRequest) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setOpen(true);
    setWorking(true);
    setAnswer(null);
    setError("");
    try {
      const result = await askAyami(request, controller.signal);
      if (pending.current === controller) setAnswer(result);
    } catch {
      if (pending.current === controller) setError(ayamiText.failed);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setWorking(false);
      }
    }
  }
  function read(message: NativeMessage) {
    void ask({ kind: "read", name, text: message.body ?? "", history: ayamiHistory(messages, message) });
  }
  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setWorking(false);
  }

  const readNow = useRef(read);
  useEffect(() => {
    readNow.current = read;
  });
  useEffect(
    () =>
      onAyamiRequest((message) => {
        if (message.accountId === account && message.threadId === threadId) readNow.current(message);
      }),
    [account, threadId],
  );
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [],
  );

  return (
    <section className="ayami-panel" aria-label={ayamiText.title} lang="th">
      <button type="button" className="ayami-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <strong>{ayamiText.title}</strong>
        <span>{ayamiText.hint}</span>
        {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
      </button>
      <div id={bodyId} className="ayami-body" hidden={!open}>
        <form
          className="ayami-ask"
          onSubmit={(event) => {
            event.preventDefault();
            if (want.trim() && !working) void ask({ kind: "draft", name, text: want.trim(), history: ayamiHistory(messages) });
          }}
        >
          <label>
            {ayamiText.wantLabel}
            <input value={want} maxLength={2000} placeholder={ayamiText.wantPlaceholder} onChange={(event) => setWant(event.target.value)} />
          </label>
          <button type="submit" className="secondary" disabled={working || !want.trim()}>
            {ayamiText.draft}
          </button>
          <button type="button" className="secondary" disabled={working || !latest} onClick={() => latest && read(latest)}>
            {ayamiText.readLatest}
          </button>
        </form>
        <div aria-live="polite">
          {working && (
            <p className="ayami-working">
              <Spinner /> {ayamiText.working}
              <button type="button" className="secondary" onClick={cancel}>
                {ayamiText.cancel}
              </button>
            </p>
          )}
          {error && (
            <p className="ayami-warning" role="alert">
              {error}
            </p>
          )}
          {answer && (
            <dl className="ayami-answer">
              <Row label={ayamiText.selected} text={answer.source} />
              <Row label={ayamiText.translation} text={answer.translation} />
              <Row label={ayamiText.summary} text={answer.summary} />
              <Row label={ayamiText.warning} text={answer.warning} className="ayami-warning" />
              <Row label={ayamiText.suggestion} text={answer.chinese} className="ayami-chinese" lang="zh-CN" />
              <Row label={ayamiText.meaning} text={answer.meaning} />
            </dl>
          )}
        </div>
        {answer?.chinese && (
          <button type="button" className="primary ayami-insert" disabled={!enabled} onClick={() => insert(answer.chinese)}>
            {hasDraft ? ayamiText.replace : ayamiText.insert}
          </button>
        )}
      </div>
    </section>
  );
}

function Row({ label, text, className, lang }: { label: string; text?: string; className?: string; lang?: string }) {
  if (!text?.trim()) return null;
  return (
    <div className={className}>
      <dt>{label}</dt>
      <dd lang={lang}>{text}</dd>
    </div>
  );
}
