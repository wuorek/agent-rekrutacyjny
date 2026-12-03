"use client";

import Link from "next/link";
import { createContext, useContext, useState } from "react";
import type { Language } from "@/lib/facts";

const Locale = createContext<Language>("pl");

export function useLanguage() {
  const lang = useContext(Locale);
  return { lang, t: (pl: string, en: string) => lang === "pl" ? pl : en };
}

function saveLanguage(next: Language) {
  document.cookie = `bp_lang=${next}; Path=/; SameSite=Strict; Max-Age=31536000`;
  document.documentElement.lang = next;
}

export function SiteFrame({ initialLanguage, children }: {
  initialLanguage: Language;
  children: React.ReactNode;
}) {
  const [lang, setLang] = useState(initialLanguage);

  function switchLanguage(next: Language) {
    saveLanguage(next);
    setLang(next);
  }

  return (
    <Locale.Provider value={lang}>
      <header className="masthead flex items-center justify-between gap-4">
        <Link className="wordmark" href="/">Bartosz Paszkowski<span aria-hidden="true">.</span></Link>
        <div className="languages" role="group" aria-label={lang === "pl" ? "Język" : "Language"}>
          {(["pl", "en"] as const).map(option => (
            <button key={option} type="button" lang={option} aria-pressed={lang === option}
              onClick={() => switchLanguage(option)}>
              {option.toUpperCase()}
            </button>
          ))}
        </div>
      </header>
      {children}
    </Locale.Provider>
  );
}
