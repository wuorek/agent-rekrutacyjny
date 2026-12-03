"use client";

import { useState } from "react";
import { useLanguage } from "@/app/ui/frame";
import { api, useAction } from "@/app/ui/request";

interface Invite {
  url: string;
  password: string;
}

export function InviteForm() {
  const { t } = useLanguage();
  const { busy, run, error } = useAction();
  const [invite, setInvite] = useState<Invite>();
  return (
    <section className="panel">
      <h2>{t("Nowe zaproszenie", "New invitation")}</h2>
      <form onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        void run(async () => {
          const result = await api<Invite>("/api/admin/invites", {
            label: fields.get("label"),
            tokenTtlDays: Number(fields.get("ttl")),
            scopes: fields.getAll("scope"),
            dailyRequestLimit: Number(fields.get("dailyLimit")),
            budgetUsd: fields.get("budget") ? Number(fields.get("budget")) : null,
          });
          setInvite(result);
          form.reset();
        });
      }}>
        <div className="form-grid">
          <label>{t("Etykieta tokenu", "Token label")}<input name="label" required maxLength={100} /></label>
          <label>{t("Ważność tokenu (dni)", "Token lifetime (days)")}
            <input name="ttl" type="number" min={1} max={365} defaultValue={30} required />
          </label>
          <label>{t("Pytania dziennie", "Daily question limit")}
            <input name="dailyLimit" type="number" min={1} max={10000} defaultValue={100} required />
          </label>
          <label>{t("Budżet dzienny tokenu w USD (opcjonalny)", "Daily token budget in USD (optional)")}
            <input name="budget" type="number" min="0.000001" step="any" />
          </label>
        </div>
        <fieldset>
          <legend>{t("Zakresy dostępu", "Access scopes")}</legend>
          {["chat", "api", "mcp", "a2a"].map(scope => (
            <label key={scope} className="check"><input name="scope" value={scope} type="checkbox"
              defaultChecked={scope === "chat" || scope === "api"} />{scope}</label>
          ))}
        </fieldset>
        <button disabled={busy}>{t("Utwórz zaproszenie", "Create invitation")}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {invite && (
        <div className="receipt" role="status">
          <h3>{t("Wyślij link i hasło osobno", "Send the link and password separately")}</h3>
          <p>{t("Link jest ważny 7 dni. Hasło jest widoczne tylko tutaj.", "The link expires in 7 days. The password is shown only here.")}</p>
          <code className="credential">{invite.url}</code>
          <code className="credential">{invite.password}</code>
          <button className="quiet" onClick={() => setInvite(undefined)}>{t("Ukryj dane", "Dismiss credentials")}</button>
        </div>
      )}
    </section>
  );
}
