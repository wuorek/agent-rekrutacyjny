"use client";

import Link from "next/link";
import { useLanguage } from "./frame";

export function ComingSoon() {
  const { t } = useLanguage();
  return (
    <main className="shell">
      <h1>{t("Jak to działa", "How it works")}</h1>
      <p className="lead">{t("Ta strona będzie dostępna wkrótce.", "This page is coming soon.")}</p>
      <Link href="/">{t("Wróć do strony głównej", "Return to the home page")}</Link>
    </main>
  );
}
