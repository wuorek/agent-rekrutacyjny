"use client";

import Link from "next/link";
import { useLanguage } from "@/app/ui/frame";

const token = "bp_TWÓJ_TOKEN";

const errors = [
  ["INVALID_REQUEST", "400"], ["INPUT_TOO_LONG", "400"], ["INVALID_SLOT", "400"], ["UNAUTHORIZED", "401"],
  ["BUDGET_EXCEEDED", "402"], ["RATE_LIMITED", "429"], ["MEETING_LIMIT", "429"], ["INTERNAL", "500"],
  ["UPSTREAM_ERROR", "502"], ["LLM_PAUSED", "503"], ["LLM_UNAVAILABLE", "503"],
];

const tools = [
  ["ask_about_bartosz", { pl: "pytanie o Bartosza; odpowiedź ze źródłami", en: "a question about Bartosz; the answer cites sources" }],
  ["get_profile", { pl: "zwięzły profil z zatwierdzonych faktów", en: "a concise profile from approved facts" }],
  ["list_meeting_slots", { pl: "wolne terminy rozmowy", en: "free call slots" }],
  ["request_meeting", { pl: "prośba o rozmowę (Bartosz potwierdza e-mailem)", en: "request a call (Bartosz confirms by e-mail)" }],
] as const;

export function DocsView({ baseUrl }: { baseUrl: string }) {
  const { lang, t } = useLanguage();
  const auth = `-H "Authorization: Bearer ${token}"`;
  const json = `-H "Content-Type: application/json"`;
  const rest = [
    `curl -X POST ${baseUrl}/api/v1/ask ${auth} ${json} \\`,
    `  -d '{"question":"Which projects has Bartosz delivered?","lang":"en"}'`,
    "",
    `curl "${baseUrl}/api/v1/profile?lang=en" ${auth}`,
    "",
    `curl ${baseUrl}/api/v1/usage ${auth}`,
    "",
    `curl ${baseUrl}/api/v1/meeting/slots ${auth}`,
    "",
    `curl -X POST ${baseUrl}/api/v1/meeting/request ${auth} ${json} \\`,
    `  -H "Idempotency-Key: $(uuidgen)" \\`,
    `  -d '{"name":"Anna Nowak","email":"anna@example.com","company":"Example Ltd","slotStart":"2027-01-12T09:00:00.000Z"}'`,
  ].join("\n");
  const mcp = JSON.stringify({
    mcpServers: {
      "bartosz-paszkowski": { url: `${baseUrl}/api/mcp`, headers: { Authorization: `Bearer ${token}` } },
    },
  }, null, 2);
  const a2a = [
    `curl ${baseUrl}/.well-known/agent-card.json`,
    "",
    `curl -X POST ${baseUrl}/api/a2a ${auth} ${json} \\`,
    `  -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"1","parts":[{"kind":"text","text":"When could Bartosz start?"}]}}}'`,
  ].join("\n");

  return (
    <main className="shell narrow">
      <h1>{t("Dokumentacja API", "API documentation")}</h1>
      <p className="lead">
        {t("Agent odpowiada wyłącznie na podstawie zatwierdzonej bazy faktów i podaje identyfikatory źródeł. Gdy faktu brakuje, odpowiada, że nie wie.",
          "The agent answers only from an approved fact base and cites the source IDs. When a fact is missing, it says it does not know.")}
      </p>
      <p><a href="/openapi.json">/openapi.json</a> · <Link href="/jak-to-dziala">{t("Jak to działa", "How it works")}</Link></p>

      <section className="panel">
        <h2>{t("Jak uzyskać dostęp", "Getting access")}</h2>
        <p>{t("Bartosz wysyła jednorazowy link i osobno hasło. Po wpisaniu hasła na stronie linku zobaczysz token (bp_…) tylko raz, a link przestanie działać. Token ma zakresy: chat, api, mcp, a2a oraz własny termin ważności i limity.",
          "Bartosz sends a one-time link and, separately, a password. After you enter the password on the link page, the token (bp_…) is shown once and the link stops working. A token has scopes (chat, api, mcp, a2a), an expiry date and its own limits.")}</p>
        <p>{t("Każde żądanie wymaga nagłówka", "Every request needs the header")} <code>Authorization: Bearer {token}</code>.</p>
      </section>

      <section className="panel">
        <h2>REST</h2>
        <p>{t("Zakres api. Odpowiedzi zawierają nagłówek X-Request-Id. Błędy mają postać", "Scope api. Responses carry an X-Request-Id header. Errors look like")} <code>{`{"error":{"code","message"}}`}</code>.</p>
        <pre>{rest}</pre>
      </section>

      <section className="panel">
        <h2>MCP</h2>
        <p>{t("Streamable HTTP bez sesji, zakres mcp. Adres:", "Stateless Streamable HTTP, scope mcp. URL:")} <code>{baseUrl}/api/mcp</code></p>
        <p>{t("Przykładowa konfiguracja klienta:", "Example client configuration:")}</p>
        <pre>{mcp}</pre>
        <ul>
          {tools.map(([name, description]) => <li key={name}><code>{name}</code> — {description[lang]}</li>)}
        </ul>
      </section>

      <section className="panel">
        <h2>A2A</h2>
        <p>{t("Karta agenta jest publiczna. Metoda message/send wymaga zakresu a2a; inne metody zwracają błąd -32601.",
          "The agent card is public. The message/send method needs the a2a scope; other methods return error -32601.")}</p>
        <pre>{a2a}</pre>
      </section>

      <section className="panel">
        <h2>{t("Limity i kody błędów", "Limits and error codes")}</h2>
        <p>{t("Pytania do agenta: 10 na minutę i dzienny limit tokenu (UTC), a także dzienny budżet całej usługi. Prośby o rozmowę nie wywołują modelu: jedna oczekująca i trzy łącznie na token.",
          "Questions to the agent: 10 per minute and the token's daily limit (UTC), plus a daily budget for the whole service. Call requests do not use the model: one pending and three in total per token.")}</p>
        <div className="table-scroll">
          <table>
            <thead><tr><th>HTTP</th><th>{t("Kod", "Code")}</th></tr></thead>
            <tbody>{errors.map(([code, status]) => <tr key={code}><td>{status}</td><td><code>{code}</code></td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
