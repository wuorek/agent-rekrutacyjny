"use client";

import { useState } from "react";
import type { AdminOverview } from "@/lib/admin";
import { useLanguage } from "@/app/ui/frame";
import { api, useAction } from "@/app/ui/request";
import { meetingZone } from "@/lib/zone";
import { InviteForm } from "./invite-form";

type FormatDate = (time: number) => string;

function TokenTable({ tokens, busy, revoke, date }: {
  tokens: AdminOverview["tokens"];
  busy: boolean;
  revoke: (id: string) => void;
  date: FormatDate;
}) {
  const { t } = useLanguage();
  return (
    <section className="panel">
      <h2>{t("Tokeny i użycie", "Tokens and usage")}</h2>
      {!tokens.length ? <p>{t("Brak wydanych tokenów.", "No tokens issued yet.")}</p> : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t("Etykieta", "Label")}</th>
                <th>{t("Zakresy", "Scopes")}</th>
                <th>{t("Wygasa (UTC)", "Expires (UTC)")}</th>
                <th>{t("Dziś / limit", "Today / limit")}</th>
                <th>{t("Dostęp", "Access")}</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map(token => (
                <tr key={token.id}>
                  <th scope="row">{token.label}</th>
                  <td>{token.scopes.join(", ")}</td>
                  <td>{token.expires_at ? date(token.expires_at) : "—"}</td>
                  <td>{token.requests} / {token.daily_request_limit}</td>
                  <td>{token.revoked_at ? t("Unieważniony", "Revoked") : (
                    <button className="quiet" disabled={busy} onClick={() => revoke(token.id)}>
                      {t("Unieważnij", "Revoke")}
                    </button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Meetings({ meetings, busy, decide, date }: {
  meetings: AdminOverview["meetings"];
  busy: boolean;
  decide: (id: string, action: "confirm" | "reject") => void;
  date: FormatDate;
}) {
  const { lang, t } = useLanguage();
  const slot = (time: number) => new Date(time).toLocaleString(lang, {
    timeZone: meetingZone, dateStyle: "full", timeStyle: "short",
  });
  const statuses = {
    pending: t("Oczekuje", "Pending"),
    confirmed: t("Potwierdzone", "Confirmed"),
    rejected: t("Odrzucone", "Rejected"),
  };
  return (
    <section className="panel">
      <h2>{t("Prośby o spotkanie", "Meeting requests")}</h2>
      {!meetings.length && <p>{t("Brak próśb o spotkanie.", "No meeting requests yet.")}</p>}
      {meetings.map(meeting => (
        <article className="log-row" key={meeting.id}>
          <h3>{meeting.name} · {meeting.company}</h3>
          <p>{statuses[meeting.status]} · {slot(meeting.slot_start)} ({meetingZone})</p>
          <p>{meeting.email} · {t("zgłoszono", "requested")} {date(meeting.created_at)} UTC</p>
          {meeting.note && <pre>{meeting.note}</pre>}
          {meeting.status === "pending" && (
            <div className="toolbar">
              <button disabled={busy} onClick={() => decide(meeting.id, "confirm")}>{t("Potwierdź", "Confirm")}</button>
              <button className="quiet" disabled={busy} onClick={() => decide(meeting.id, "reject")}>{t("Odrzuć", "Reject")}</button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}

function Activity({ events, messages, date }: Pick<AdminOverview, "events" | "messages"> & { date: FormatDate }) {
  const { t } = useLanguage();
  return (
    <>
      <section className="panel">
        <h2>{t("Zdarzenia bezpieczeństwa", "Security events")}</h2>
        {!events.length && <p>{t("Brak zdarzeń.", "No events recorded.")}</p>}
        {events.map(event => (
          <details className="log-row" key={event.id}>
            <summary>{date(event.ts)} UTC · {event.type}</summary>
            <p>{event.details} · IP hash <code>{event.ip_hash}</code></p>
          </details>
        ))}
      </section>
      <section className="panel">
        <h2>{t("Dziennik rozmów", "Conversation log")}</h2>
        {!messages.length && <p>{t("Brak zapisanych odpowiedzi.", "No answers recorded.")}</p>}
        {messages.map(message => (
          <details className="log-row" key={message.id}>
            <summary>{date(message.ts)} UTC · {message.channel} · {message.flagged ? "⚑ " : ""}{message.question}</summary>
            {Boolean(message.flagged) && <p>{t("Flagi", "Flags")} · {message.flags}</p>}
            <pre>{message.answer}</pre>
          </details>
        ))}
      </section>
    </>
  );
}

export function Dashboard({ initial }: { initial: AdminOverview }) {
  const [data, setData] = useState(initial);
  const { lang, t } = useLanguage();
  const { busy, error, run } = useAction();
  const date = (timestamp: number) => new Date(timestamp).toLocaleString(lang, { timeZone: "UTC" });
  const usd = new Intl.NumberFormat(lang, { style: "currency", currency: "USD", maximumFractionDigits: 5 });

  async function refresh() {
    setData(await api<AdminOverview>("/api/admin/status"));
  }

  function change(path: string, input: unknown) {
    void run(async () => {
      await api(path, input);
      await refresh();
    });
  }

  async function logout() {
    await api("/api/admin/logout", {});
    window.location.replace("/");
  }

  return (
    <main className="shell">
      <div className="toolbar">
        <button className="quiet" disabled={busy} onClick={() => void run(refresh)}>{t("Odśwież dane", "Refresh data")}</button>
        <button className="quiet" disabled={busy} onClick={() => void run(logout)}>{t("Wyloguj się", "Sign out")}</button>
      </div>
      <h1>{t("Panel agenta", "Agent dashboard")}</h1>
      {error && <p role="alert">{error}</p>}
      <section className="panel">
        <h2>{t("Budżet dzienny", "Daily budget")} · UTC</h2>
        <p className="lead">{usd.format(data.costUsd)} / {usd.format(data.budgetUsd)}</p>
        <p>{data.paused
          ? t("Wywołania LLM wstrzymane.", "Model calls are paused.")
          : t("Wywołania LLM aktywne.", "Model calls are enabled.")}</p>
        <button disabled={busy} onClick={() => change("/api/admin/pause", { paused: !data.paused })}>
          {data.paused ? t("Wznów LLM", "Resume LLM") : t("Wstrzymaj LLM", "Pause LLM")}
        </button>
      </section>
      <InviteForm />
      <Meetings
        meetings={data.meetings}
        busy={busy}
        decide={(id, action) => change(`/api/admin/meetings/${id}`, { action })}
        date={date}
      />
      <TokenTable tokens={data.tokens} busy={busy} revoke={id => change("/api/admin/revoke", { id })} date={date} />
      <Activity events={data.events} messages={data.messages} date={date} />
    </main>
  );
}
