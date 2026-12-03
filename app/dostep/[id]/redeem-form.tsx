"use client";

import Link from "next/link";
import { useState } from "react";
import type { Scope } from "@/lib/auth/tokens";
import { useLanguage } from "@/app/ui/frame";
import { api, useAction } from "@/app/ui/request";

interface Credential {
  token: string;
  scopes: Scope[];
  chat?: boolean;
}

export function RedeemForm({ id, baseUrl }: { id: string; baseUrl: string }) {
  const { t } = useLanguage();
  const { busy, run, error, code: failed } = useAction();
  const [credential, setCredential] = useState<Credential>();
  const [copied, setCopied] = useState(false);

  return (
    <main className="shell narrow">
      <h1>{t("Zaproszenie", "Invitation")}</h1>
      {credential?.chat && (
        <section className="panel">
          <h2>{t("Gotowe — jesteś zalogowany do czatu", "Done — you are signed in to the chat")}</h2>
          <p><Link className="button" href="/chat">{t("Przejdź do czatu", "Go to the chat")}</Link></p>
        </section>
      )}
      {credential ? (
        <section className="panel">
          <h2>{credential.chat ? t("Kod do API, MCP i A2A (opcjonalnie)", "Code for API, MCP and A2A (optional)") : t("Twój kod dostępu", "Your access code")}</h2>
          <p>{t("Zapisz kod, jeśli chcesz łączyć się programowo albo z innej przeglądarki. Link był jednorazowy.", "Save the code to connect programmatically or from another browser. The link was single-use.")}</p>
          <code className="credential">{credential.token}</code>
          <button onClick={() => void run(async () => {
            await navigator.clipboard.writeText(credential.token);
            setCopied(true);
          })}>{copied ? t("Skopiowano", "Copied") : t("Kopiuj kod", "Copy code")}</button>
          {credential.scopes.includes("chat") && !credential.chat && <p><Link href="/">{t("Wklej kod na stronie logowania do czatu", "Paste the code on the chat sign-in page")}</Link></p>}
          {credential.scopes.includes("api") && (
            <>
              <p>{t("W terminalu ustaw zmienną TOKEN na skopiowany kod.", "In your terminal, set TOKEN to the copied code.")}</p>
              <pre>{`curl -H "Authorization: Bearer $TOKEN" "${baseUrl}/api/v1/profile"`}</pre>
            </>
          )}
        </section>
      ) : (
        <form className="panel" onSubmit={event => {
          event.preventDefault();
          const password = new FormData(event.currentTarget).get("password");
          void run(async () => setCredential(await api<Credential>("/api/auth/invite", { id, password })));
        }}>
          <label htmlFor="invite-password">{t("Hasło otrzymane SMS-em", "Password from your text message")}</label>
          <input required id="invite-password" name="password" type="password" autoComplete="one-time-code" />
          <button disabled={busy}>{t("Odbierz jednorazowy kod", "Redeem access code")}</button>
        </form>
      )}
      {error && <p role="alert">{failed === "UNAUTHORIZED" ? t(
        "Nieprawidłowe hasło albo link został już użyty lub wygasł. Jeśli masz zapisany kod, wklej go na stronie głównej.",
        "Wrong password, or the link was already used or has expired. If you saved the code, paste it on the home page.",
      ) : error}</p>}
      {failed === "UNAUTHORIZED" && <p><Link href="/">{t("Przejdź do strony głównej", "Go to the home page")}</Link></p>}
    </main>
  );
}
