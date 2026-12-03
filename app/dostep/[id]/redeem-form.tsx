"use client";

import Link from "next/link";
import { useState } from "react";
import type { Scope } from "@/lib/auth/tokens";
import { useLanguage } from "@/app/ui/frame";
import { api, useAction } from "@/app/ui/request";

interface Credential {
  token: string;
  scopes: Scope[];
}

export function RedeemForm({ id, baseUrl }: { id: string; baseUrl: string }) {
  const { t } = useLanguage();
  const { busy, run, error } = useAction();
  const [credential, setCredential] = useState<Credential>();
  const [copied, setCopied] = useState(false);

  return (
    <main className="shell narrow">
      <h1>{t("Zaproszenie", "Invitation")}</h1>
      {credential ? (
        <section className="panel">
          <h2>{t("Twój kod dostępu", "Your access code")}</h2>
          <p>{t("Zapisz kod przed opuszczeniem strony. Link został wykorzystany.", "Save the code before you leave. This link has been used.")}</p>
          <code className="credential">{credential.token}</code>
          <button onClick={() => void run(async () => {
            await navigator.clipboard.writeText(credential.token);
            setCopied(true);
          })}>{copied ? t("Skopiowano", "Copied") : t("Kopiuj kod", "Copy code")}</button>
          {credential.scopes.includes("chat") && <p><Link href="/">{t("Wklej kod na stronie logowania do czatu", "Paste the code on the chat sign-in page")}</Link></p>}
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
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
