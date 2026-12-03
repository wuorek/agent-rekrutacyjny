"use client";

import { useRef, useState } from "react";
import { useLanguage } from "./frame";

const messages = {
  INVALID_SLOT: ["Ten termin nie jest już dostępny. Wybierz inny.", "That time is no longer available. Choose another."],
  MEETING_LIMIT: ["Osiągnięto limit próśb o spotkanie dla tego dostępu.", "The meeting request limit for this access was reached."],
  NOT_FOUND: ["Nie znaleziono zgłoszenia.", "The request was not found."],
  CONFLICT: ["To zgłoszenie zostało już rozpatrzone. Odśwież dane.", "This request was already decided. Refresh the data."],
  UNAUTHORIZED: ["Dane dostępu wygasły lub są nieprawidłowe.", "The credentials are invalid or expired."],
  FORBIDDEN: ["Odśwież stronę i spróbuj ponownie.", "Reload the page and try again."],
  INVALID_REQUEST: ["Sprawdź dane w formularzu.", "Check the form fields."],
  INPUT_TOO_LONG: ["Skróć treść i spróbuj ponownie.", "Shorten the input and try again."],
  RATE_LIMITED: ["Osiągnięto limit prób. Spróbuj później.", "The request limit was reached. Try again later."],
  BUDGET_EXCEEDED: ["Dzienny budżet został wykorzystany. Wracamy po północy UTC.", "The daily budget is spent. Try after midnight UTC."],
  LLM_PAUSED: ["Administrator wstrzymał odpowiedzi agenta.", "The administrator has paused the assistant."],
  LLM_UNAVAILABLE: ["Model jest chwilowo niedostępny. Spróbuj za minutę.", "The model is unavailable. Try again in a minute."],
  UPSTREAM_ERROR: ["Nie udało się uzyskać odpowiedzi modelu. Spróbuj ponownie.", "The model request failed. Please try again."],
} as const;

export async function api<T>(url: string, payload?: unknown): Promise<T> {
  const response = await fetch(url, payload === undefined ? { cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error?.code ?? "INTERNAL");
  }
  return result as T;
}

export function useAction() {
  const { t } = useLanguage();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const message = messages[code as keyof typeof messages];

  async function run(work: () => Promise<void>) {
    if (locked.current) {
      return;
    }
    locked.current = true;
    setBusy(true);
    setCode("");
    try {
      await work();
    } catch (error) {
      setCode(error instanceof Error ? error.message : "INTERNAL");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const error = !code ? "" : message ? t(message[0], message[1]) :
    t("Operacja nie powiodła się. Spróbuj ponownie.", "The operation failed. Please try again.");
  return { run, busy, error, code };
}
