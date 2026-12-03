"use client";

import { useState } from "react";
import type { AgentAnswer } from "@/lib/agent/validate";
import type { Fact } from "@/lib/facts";
import { useLanguage } from "@/app/ui/frame";
import { api, useAction } from "@/app/ui/request";
import { MeetingPanel } from "./meeting-panel";

interface Exchange {
  question: string;
  reply: AgentAnswer;
}

function historyFor(exchanges: Exchange[]) {
  const turns = exchanges.slice(-6).map(({ question, reply }) => [
    { role: "user", content: question },
    { role: "assistant", content: reply.answer },
  ]);
  while (turns.flat().reduce((sum, turn) => sum + turn.content.length, 0) > 6000) {
    turns.shift();
  }
  return turns.flat();
}

type Source = Pick<Fact, "id" | "pl" | "en">;

function Reply({ reply, sources }: { reply: AgentAnswer; sources: Source[] }) {
  const { lang, t } = useLanguage();
  const statuses = { answered: t("Odpowiedź", "Answer"), unknown: t("Brak informacji", "Unknown"), refused: t("Odmowa", "Refused") };
  const confidence = { high: t("wysoka", "high"), medium: t("średnia", "medium"), low: t("niska", "low") };
  return (
    <div className="reply" data-status={reply.status}>
      <div className="reply-meta">
        <strong>{statuses[reply.status]}</strong>
        <span>{t("Pewność", "Confidence")} · {confidence[reply.confidence]}</span>
      </div>
      <p className="answer-text">{reply.answer}</p>
      <div className="sources">
        {reply.sources.map(id => {
          const description = sources.find(fact => fact.id === id)?.[lang] ?? "";
          const excerpt = description.length > 72 ? description.slice(0, 69).trimEnd() + "…" : description;
          return (
            <details key={id}>
              <summary>{id} · {excerpt}</summary>
              <p>{description}</p>
            </details>
          );
        })}
      </div>
    </div>
  );
}

export function ChatView({ initialRemaining, sources }: { initialRemaining: number; sources: Source[] }) {
  const { lang, t } = useLanguage();
  const { run, busy, error } = useAction();
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [question, setQuestion] = useState("");
  const [remaining, setRemaining] = useState(initialRemaining);
  const answered = exchanges.filter(({ reply }) => reply.status === "answered").length;
  const showMeeting = answered >= 3 || exchanges.some(({ reply }) => reply.suggest_meeting);
  const examples = [
    t("Jakie projekty wdrożył Bartosz?", "Which projects has Bartosz delivered?"),
    t("Z jakimi modelami LLM pracował?", "Which LLMs has he worked with?"),
    t("Kiedy może zacząć pracę?", "When could he start?"),
  ];

  async function ask() {
    try {
      const reply = await api<AgentAnswer & { remaining: number }>("/api/chat/ask", {
        question, lang, history: historyFor(exchanges),
      });
      setExchanges(previous => [...previous, { question, reply }]);
      setRemaining(reply.remaining);
      setQuestion("");
    } catch (error) {
      const usage = await api<{ remaining: number }>("/api/chat/usage").catch(() => null);
      if (usage) {
        setRemaining(usage.remaining);
      }
      throw error;
    }
  }

  return (
    <main className="shell narrow">
      <div className="toolbar">
        <span>{t("Pozostałe pytania dziś", "Questions left today")} <strong>{remaining}</strong></span>
        <button className="quiet" disabled={busy} onClick={() => void run(async () => {
          await api("/api/chat/logout", {});
          window.location.replace("/");
        })}>{t("Wyloguj się", "Sign out")}</button>
      </div>
      <h1>{t("Rozmowa", "Conversation")}</h1>
      {!exchanges.length && (
        <section className="examples">
          <h2>{t("O co chcesz zapytać?", "What would you like to know?")}</h2>
          {examples.map(example => <button className="quiet" key={example} disabled={busy} onClick={() => setQuestion(example)}>{example}</button>)}
        </section>
      )}
      <div aria-live="polite">
        {exchanges.map(({ question, reply }, index) => (
          <article className="exchange" key={index}>
            <h2>{question}</h2>
            <Reply reply={reply} sources={sources} />
          </article>
        ))}
      </div>
      {showMeeting && <MeetingPanel />}
      <form className="panel" onSubmit={event => {
        event.preventDefault();
        void run(ask);
      }}>
        <label htmlFor="question">{t("Twoje pytanie", "Your question")}</label>
        <textarea required id="question" maxLength={1500} rows={3} value={question} disabled={busy}
          onChange={event => setQuestion(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button disabled={busy || !question.trim() || remaining === 0}>
          {busy ? t("Chwileczkę…", "Please wait…") : t("Wyślij pytanie", "Send question")}
        </button>
        {remaining === 0 && <p>{t("Limit odnowi się o północy UTC.", "Your limit resets at midnight UTC.")}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  );
}
