"use client";

import Link from "next/link";
import { useLanguage } from "./frame";
import { api, useAction } from "./request";

export function AccessForm({ admin }: { admin: boolean }) {
  const { t } = useLanguage();
  const { run, busy, error } = useAction();
  const heading = admin ? t("Panel administratora", "Administrator sign-in") : t("Agent rekrutacyjny", "Recruitment assistant");

  return (
    <main className="shell">
      <div className="entry-grid">
        <section>
          <h1>{heading}</h1>
          <p className="lead">{admin
            ? t("Zaloguj się, aby zarządzać dostępem i pracą agenta.", "Sign in to manage access and the assistant.")
            : t("Zapytaj o doświadczenie, projekty i kompetencje Bartosza. Asystent AI wskazuje źródła odpowiedzi i mówi, kiedy w bazie brakuje informacji.",
              "Ask about Bartosz’s experience, projects and skills. His AI assistant cites its sources and tells you when the facts don’t cover a question.")}</p>
        </section>
        <form className="entry-form" onSubmit={event => {
          event.preventDefault();
          const credential = new FormData(event.currentTarget).get("credential");
          void run(async () => {
            await api(admin ? "/api/auth/admin/login" : "/api/auth/access", admin ? { password: credential } : { token: credential });
            window.location.assign(admin ? "/admin" : "/chat");
          });
        }}>
          <label htmlFor="credential">{admin ? t("Hasło administratora", "Admin password") : t("Kod dostępu", "Access code")}</label>
          <input required id="credential" name="credential" type="password" autoComplete={admin ? "current-password" : "off"} />
          <button disabled={busy}>{admin ? t("Zaloguj się", "Sign in") : t("Rozpocznij rozmowę", "Start a conversation")} <span aria-hidden="true">→</span></button>
          {error && <p role="alert">{error}</p>}
        </form>
      </div>
      <nav className="footlinks" aria-label={t("Więcej informacji", "More information")}>
        <Link href="/docs">{t("Dokumentacja API", "API documentation")}</Link>
        <Link href="/jak-to-dziala">{t("Jak to działa", "How it works")}</Link>
        {admin && <Link href="/">{t("Dostęp do czatu", "Chat access")}</Link>}
      </nav>
    </main>
  );
}
