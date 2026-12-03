import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { SiteFrame } from "./ui/frame";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bartosz Paszkowski — agent rekrutacyjny",
  description: "Asystent AI odpowiadający na pytania rekrutacyjne o Bartosza Paszkowskiego.",
  robots: { index: false, follow: false },
};

function browserLanguage(header: string) {
  const preferences = header.toLowerCase().split(",").map(entry => {
    const [tag, weight] = entry.trim().split(";q=");
    return { lang: tag.split("-")[0], weight: Number(weight ?? 1) };
  });
  return preferences.filter(item => item.weight > 0 && ["pl", "en"].includes(item.lang))
    .sort((a, b) => b.weight - a.weight)[0]?.lang ?? "pl";
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const selected = (await cookies()).get("bp_lang")?.value;
  const preferred = browserLanguage((await headers()).get("accept-language") ?? "");
  const lang = (selected === "en" || selected === "pl" ? selected : preferred) === "en" ? "en" : "pl";
  return (
    <html lang={lang}>
      <body>
        <SiteFrame initialLanguage={lang}>{children}</SiteFrame>
      </body>
    </html>
  );
}
