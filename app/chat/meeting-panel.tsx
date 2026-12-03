"use client";

import { useState } from "react";
import type { SlotList } from "@/lib/calendar";
import { meetingZone } from "@/lib/zone";
import { useLanguage } from "@/app/ui/frame";
import { api, useAction } from "@/app/ui/request";

export function MeetingPanel() {
  const { lang, t } = useLanguage();
  const { run, busy, error } = useAction();
  const [offer, setOffer] = useState<SlotList>();
  const [slot, setSlot] = useState("");
  const [sent, setSent] = useState(false);
  // One key per form, so a repeated click or retry cannot create a second request.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const label = (start: string) => new Date(start).toLocaleString(lang, {
    timeZone: meetingZone, weekday: "long", day: "numeric", month: "long",
    hour: "2-digit", minute: "2-digit", timeZoneName: "short",
  });

  async function loadSlots() {
    const next = await api<SlotList>("/api/chat/meeting/slots");
    setOffer(next);
    setSlot(current => next.slots.some(item => item.start === current) ? current : "");
  }

  function submit(form: HTMLFormElement) {
    const fields = new FormData(form);
    void run(async () => {
      try {
        await api("/api/chat/meeting/request", {
          name: fields.get("name"),
          email: fields.get("email"),
          company: fields.get("company"),
          note: fields.get("note"),
          slotStart: slot,
          idempotencyKey,
        });
        setSent(true);
      } catch (cause) {
        if (cause instanceof Error && cause.message === "INVALID_SLOT") {
          await loadSlots().catch(() => undefined);
        }
        throw cause;
      }
    });
  }

  return (
    <section className="panel" aria-labelledby="meeting-title">
      <h2 id="meeting-title">
        {t("Podoba Ci się ten agent? Umów rozmowę z Bartoszem", "Like this agent? Book a call with Bartosz")}
      </h2>
      {sent && <p role="status">{t("Prośba wysłana, Bartosz potwierdzi e-mailem", "Request sent, Bartosz will confirm by e-mail")}</p>}
      {!sent && !offer && (
        <button disabled={busy} onClick={() => void run(loadSlots)}>{t("Pokaż terminy", "Show available times")}</button>
      )}
      {!sent && offer && !offer.slots.length && (
        <p>{t("Brak wolnych terminów w najbliższych dniach. Napisz do Bartosza bezpośrednio.",
          "No free times in the coming days. Please write to Bartosz directly.")}</p>
      )}
      {!sent && offer && offer.slots.length > 0 && (
        <form onSubmit={event => {
          event.preventDefault();
          submit(event.currentTarget);
        }}>
          {!offer.verified && (
            <p>{t("Terminy wstępne, Bartosz potwierdzi.", "Provisional times, Bartosz will confirm.")}</p>
          )}
          <fieldset>
            <legend>{t("Wybierz termin", "Choose a time")} ({meetingZone})</legend>
            {offer.slots.map(item => (
              <label className="check" key={item.start}>
                <input type="radio" name="slot" required value={item.start} checked={slot === item.start}
                  onChange={() => setSlot(item.start)} />
                {label(item.start)}
              </label>
            ))}
          </fieldset>
          <label>{t("Imię i nazwisko", "Your name")}<input name="name" required maxLength={80} autoComplete="name" /></label>
          <label>{t("E-mail", "E-mail")}<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
          <label>{t("Firma", "Company")}<input name="company" required maxLength={120} autoComplete="organization" /></label>
          <label>{t("Notatka (opcjonalnie)", "Note (optional)")}<textarea name="note" maxLength={500} rows={3} /></label>
          <button disabled={busy || !slot}>{t("Wyślij prośbę", "Send request")}</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
