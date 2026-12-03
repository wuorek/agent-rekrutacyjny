# Bartosz Paszkowski — agent rekrutacyjny

> **English summary:** Publicly deployed recruiting AI assistant (`https://agent.bartoszpaszkowski.pl`) that answers questions about Bartosz Paszkowski's CV, commercial projects, engineering stack, availability, compensation expectations, and honest limitations. Every factual claim is grounded exclusively in the approved fact base (kept outside the repository and mounted on the server via `FACTS_PATH`; `data/knowledge/facts.example.json` shows the shape) with cited fact IDs; out-of-scope or missing topics return an explicit `unknown` or `refused` status. Available via bilingual web chat (PL/EN), REST API (`/api/v1` + OpenAPI 3.1), stateless MCP (`/api/mcp`), and A2A (`/.well-known/agent-card.json` + `/api/a2a`).

## Czym jest projekt

**Bartosz Paszkowski — agent rekrutacyjny** to wdrożony produkcyjnie asystent AI dla rekruterów i zespołów technicznych:

- **Demo produkcyjne:** [https://agent.bartoszpaszkowski.pl](https://agent.bartoszpaszkowski.pl)
- **Architektura, model zagrożeń i gotowość produkcyjna:** [/jak-to-dziala](https://agent.bartoszpaszkowski.pl/jak-to-dziala)
- **Dokumentacja integracji (REST, MCP, A2A) i przykłady `curl`:** [/docs](https://agent.bartoszpaszkowski.pl/docs)
- **Specyfikacja OpenAPI 3.1:** [/openapi.json](https://agent.bartoszpaszkowski.pl/openapi.json)
- **Karta agenta A2A:** [/.well-known/agent-card.json](https://agent.bartoszpaszkowski.pl/.well-known/agent-card.json)

Agent odpowiada wyłącznie na podstawie zatwierdzonej bazy faktów (`FACTS_PATH`, domyślnie `data/knowledge/facts.json` — plik poza repozytorium; w repo jest `data/knowledge/facts.example.json` z tymi samymi ID), dołącza identyfikatory źródeł (`sources[]`), otwarcie mówi „nie wiem” (`status: "unknown"`), gdy informacji brakuje w bazie, oraz pozwala na końcu rozmowy wysłać prośbę o 30-minutowe spotkanie z Bartoszem.

## Architektura w skrócie

- **Stack:** Next.js 16 (App Router, `proxy.ts`, `instrumentation.ts`, tryb `standalone`), React 19, TypeScript (`strict`), Tailwind CSS v4, Zod v4, `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`, wbudowany `node:sqlite` (`DatabaseSync` w trybie WAL).
- **Wspólny rdzeń (`askAgent`):** wszystkie cztery kanały (czat WWW, REST, MCP, A2A) przechodzą przez tę samą walidację wejścia, detektor prób prompt injection, rezerwację budżetu USD w SQLite, wywołanie modelu Claude Haiku z blokiem `<facts>` objętym `cache_control: { type: "ephemeral" }` oraz wymuszonym narzędziem `answer`.
- **Walidacja po stronie serwera:** serwer filtruje `sources` do znanych identyfikatorów z `facts.json`, zamienia odpowiedź `answered` bez źródeł na `unknown`, wycina URL-e spoza allowlisty domen Bartosza i wykrywa ewentualny wyciek losowego znacznika `canary`.
- **Pełny diagram SVG, tabela zagrożeń i decyzje projektowe:** zobacz stronę [`/jak-to-dziala`](https://agent.bartoszpaszkowski.pl/jak-to-dziala).

## Uruchomienie lokalne

Wymagany **Node.js 22+**.

1. Zainstaluj zależności:

   ```bash
   npm ci
   ```

2. Skopiuj plik przykładowej konfiguracji i wygeneruj skrót hasła administratora (`scrypt`):

   ```bash
   cp .env.example .env.local
   npm run hash-password -- "twoje-lokalne-haslo-admina"
   ```

3. Uzupełnij wymagane zmienne w `.env.local` (opisane w `.env.example`):
   - `ANTHROPIC_API_KEY` oraz `ANTHROPIC_MODEL` (np. `claude-haiku-5-5`),
   - `SESSION_SECRET` (minimum 32 znaki losowe),
   - `ADMIN_PASSWORD_HASH` (wynik komendy `npm run hash-password`),
   - `PUBLIC_BASE_URL` (lokalnie `http://localhost:3000`),
   - `DB_PATH` (np. `data/agent.db`),
   - ceny modelu za 1M tokenów (`MODEL_INPUT_USD_PER_MILLION`, `MODEL_OUTPUT_USD_PER_MILLION`, `MODEL_CACHE_READ_USD_PER_MILLION`, `MODEL_CACHE_WRITE_USD_PER_MILLION`) oraz opcjonalny `DAILY_BUDGET_USD` (domyślnie `2`).
   - Zmienne Google Calendar (`GOOGLE_SA_JSON_B64`, `GOOGLE_CALENDAR_ID`) oraz Resend (`RESEND_API_KEY`, `NOTIFY_EMAIL`, `MAIL_FROM`, `MEETING_LINK`) są opcjonalne — bez nich sloty spotkań działają w trybie `verified: false`, a wysyłka maili jest bezpiecznie pomijana.

4. Uruchom serwer deweloperski:

   ```bash
   npm run dev
   ```

   Wejdź na `http://localhost:3000/?login=admin`, zaloguj się hasłem administratora, utwórz zaproszenie w `/admin` i odbierz jednorazowy token dostępu (`bp_…`).

## Testy, weryfikacja i eval

Standardowy zestaw weryfikacyjny (bez połączeń sieciowych, na bazie `:memory:`):

```bash
npx tsc --noEmit
npm run lint
npm test
npm run build
```

Ewaluacja end-to-end na działającej instancji (40+ przypadków: fakty PL/EN, pytania spoza bazy, prompt injection, dane osób trzecich, zadania spoza zakresu, meta + 8 testów bezpieczeństwa HTTP):

```bash
EVAL_BASE_URL=http://127.0.0.1:3000 EVAL_TOKEN=bp_TWOJ_TOKEN_Z_ZAKRESEM_API npm run eval
```

Skrypt zapisuje zagregowany raport (bez pełnych odpowiedzi modelu) do `data/eval/latest.json`, wypisuje podsumowanie Markdown na standardowe wyjście i kończy się niezerowym kodem wyjścia, gdy odsetek zaliczeń spadnie poniżej `EVAL_MIN_PASS` (domyślnie `0.95`).

## Połączenie programowe

Każdy kanał programowy wymaga nagłówka `Authorization: Bearer bp_…` z odpowiednim zakresem (`api`, `mcp` lub `a2a`):

- **REST API (`/api/v1/*`, zakres `api`):** `POST /api/v1/ask`, `GET /api/v1/profile`, `GET /api/v1/usage`, `GET /api/v1/meeting/slots`, `POST /api/v1/meeting/request` (z obsługą `Idempotency-Key`).
- **MCP (`/api/mcp`, zakres `mcp`):** bezstanowy Streamable HTTP udostępniający narzędzia `ask_about_bartosz`, `get_profile`, `list_meeting_slots` oraz `request_meeting`.
- **A2A (`/api/a2a`, zakres `a2a`):** karta odkrywania pod `/.well-known/agent-card.json` oraz JSON-RPC 2.0 `message/send` zwracający część tekstową i ustrukturyzowane metadane (`sources`, `status`, `confidence`, `suggest_meeting`).

Gotowe przykłady wywołań `curl` oraz konfiguracji klienta MCP znajdują się na stronie [`/docs`](https://agent.bartoszpaszkowski.pl/docs).

## Bezpieczeństwo

- **Brak jawnych tokenów w bazie:** tokeny `bp_…` mają 256 bitów entropii, a w tabeli `tokens` zapisywany jest wyłącznie skrót SHA-256 porównywany w stałym czasie (`timingSafeEqual`); jednorazowe zaproszenia (`/dostep/[id]`) używają `scrypt` i wygasają po pierwszym użyciu.
- **Ścisła izolacja panelu admina:** każdy endpoint `/api/admin/*` oraz widok `/admin` wymaga podpisanej HMAC sesji `bp_admin` (`HttpOnly`, `SameSite=Strict`, `Secure`), limituje błędne logowania (5 prób / 15 min / IP) i weryfikuje nagłówek `Origin` przy każdej mutacji.
- **Ochrona przed prompt injection i wyciekiem:** dane wejściowe i historia są przekazywane jako nieufny JSON, próby nadpisania instrukcji lub zmiany tytułu są wykrywane i logowane w `security_events`, a obecność losowego znacznika `canary` w wyjściu blokuje odpowiedź.
- **Kontrola kosztów i dostępności:** limity zapytań (10/min i limit dzienny per token + druga warstwa `limit_req` w nginx), rezerwacja budżetu USD przed wywołaniem modelu, timeouty, retry, circuit breaker oraz ręczny wyłącznik awaryjny LLM w `/admin`.
- **Nagłówki i prywatność:** per-żądaniowy `Content-Security-Policy` z `nonce` i `'strict-dynamic'`, brak CORS, parametryzowane zapytania SQL, hashowane HMAC-SHA256 adresy IP, brak danych osób trzecich w bazie faktów oraz 30-dniowa retencja logów rozmów.
- **Utwardzony kontener Docker:** praca jako nieuprzywilejowany użytkownik (`UID 10001`), `--read-only`, `--tmpfs /tmp`, `--cap-drop ALL`, `no-new-privileges`, limit pamięci `512m`, bindowanie wyłącznie do `127.0.0.1:3003` za reverse proxy nginx z TLS i HSTS.

## Wdrożenie (VPS)

Push na `master` → CI (typy, lint, testy, build) → `deploy.yml` buduje obraz do GHCR i przez SSH podmienia kontener
`agent-rekrutacyjny` (`127.0.0.1:3003`, `--read-only`, `--cap-drop ALL`, 512 MB). Jeśli `/api/ready` nie odpowie w 30 s,
wraca poprzedni obraz. Jednorazowo (root) na serwerze:

- `/opt/agent-rekrutacyjny/.env` (600) — zmienne jak w `.env.example`, `FACTS_PATH=/data/facts.json`,
- `/opt/agent-rekrutacyjny/data/` (właściciel `10001`) z prawdziwą `facts.json` — baza faktów nie trafia do repo ani obrazu,
- vhost nginx wg `deploy/nginx.conf` + certbot, cron z `scripts/backup.sh` (kopie SQLite, 14 dni).

Zmiana faktów: podmiana `data/facts.json` na serwerze i `docker restart agent-rekrutacyjny` (bez nowego wdrożenia).
Sekrety GitHub: `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`; dla `eval.yml` także `EVAL_BASE_URL`, `EVAL_TOKEN`.

## Struktura katalogów

```text
├── app/                        # Next.js 16 App Router (widoki PL/EN oraz Route Handlers)
│   ├── .well-known/            # Publiczna karta agenta A2A (agent-card.json)
│   ├── admin/                  # Panel administratora (koszty, tokeny, logi, spotkania)
│   ├── api/                    # Endpointy REST (/api/v1), czatu, admina, MCP, A2A, health/ready
│   ├── chat/                   # Interfejs czatu ze źródłami i umawianiem rozmowy
│   ├── docs/                   # Dokumentacja API z przykładami curl i konfiguracją MCP
│   ├── dostep/[id]/            # Odbiór jednorazowego zaproszenia
│   ├── jak-to-dziala/          # Architektura (SVG), model zagrożeń, gotowość produkcyjna, eval
│   ├── openapi.json/           # Specyfikacja OpenAPI 3.1
│   └── ui/                     # Wspólna rama językowa PL/EN i formularze wejściowe
├── data/
│   ├── eval/                   # Ostatni zagregowany raport ewaluacji (latest.json)
│   └── knowledge/facts.example.json  # Przykład bazy faktów (prawdziwa jest poza repo)
├── deploy/nginx.conf           # Przykładowy vhost nginx (TLS, HSTS, limit_req, proxy)
├── evals/                      # Przypadki ewaluacyjne (cases.json) i deterministyczny scoring (score.ts)
├── lib/                        # Logika domenowa: agent/, auth/, db, limits, calendar, meetings, mcp, a2a
├── scripts/                    # Narzędzia CLI i operacyjne: eval.ts, hash-password.ts, backup.sh, rollback.sh
├── tests/                      # Testy integracyjne tras, proxy, widoków i uruchomienia (vitest)
├── .github/workflows/          # Potoki CI (ci.yml), wdrożenia (deploy.yml) i ewaluacji (eval.yml)
├── Dockerfile                  # Wieloetapowy obraz standalone (node:22-alpine, non-root UID 10001)
├── instrumentation.ts          # Inicjalizacja bazy i cykliczna retencja wiadomości przy starcie serwera
└── proxy.ts                    # Nagłówki CSP z nonce, X-Request-Id i przekierowania sesji
```
