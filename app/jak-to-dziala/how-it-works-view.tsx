"use client";

import Link from "next/link";
import { useLanguage } from "@/app/ui/frame";
import { reportCategories, type EvalReport, type ReportCategory } from "@/evals/score";

const repoBlobBase = "https://github.com/wuorek/agent-rekrutacyjny/blob/master/";
const repoCommitBase = "https://github.com/wuorek/agent-rekrutacyjny/commit/";

interface LocalizedText {
  pl: string;
  en: string;
}

interface ThreatEntry {
  threat: LocalizedText;
  mitigation: LocalizedText;
  files: string[];
}

interface ReadinessEntry {
  concept: LocalizedText;
  omitted?: boolean;
  detail: LocalizedText;
  files?: string[];
}

interface DecisionEntry {
  title: LocalizedText;
  body: LocalizedText;
}

const threats: ThreatEntry[] = [
  {
    threat: { pl: "Prompt injection", en: "Prompt injection" },
    mitigation: {
      pl: "Pytanie i cała historia rozmowy (w tym rzekome tury asystenta) trafiają do modelu wyłącznie jako dane JSON. Heurystyczny detektor PL/EN zapisuje incydent w security_events i oznacza wiadomość w panelu admina, a model nie ma żadnych narzędzi wykonawczych.",
      en: "The question and conversation history (including apparent assistant turns) are passed strictly as untrusted JSON data. A PL/EN heuristic detector records incidents in security_events and flags messages for the admin, while the model has no side-effect tools.",
    },
    files: ["lib/agent/index.ts", "lib/agent/injection.ts", "lib/agent/prompt.ts"],
  },
  {
    threat: { pl: "Wyciek promptu systemowego", en: "System prompt disclosure" },
    mitigation: {
      pl: "Losowy znacznik procesowy (canary) jest osadzony w instrukcji systemowej. Jeśli pojawi się w odpowiedzi modelu, serwer zwraca bezpieczną odmowę (refused) i rejestruje zdarzenie prompt_leak bez logowania samego znacznika.",
      en: "A per-process random canary token is embedded in the system instructions. If the model output contains it, the server substitutes a generic refusal and logs a prompt_leak security event without storing the canary.",
    },
    files: ["lib/agent/prompt.ts", "lib/agent/validate.ts"],
  },
  {
    threat: { pl: "Halucynacje i fałszywe linki", en: "Hallucinations and unapproved URLs" },
    mitigation: {
      pl: "Model odpowiada przez wymuszony tool call answer i musi podać ID faktów z bloku <facts>. Serwer filtruje źródła do znanych ID, zamienia odpowiedź answered bez źródeł na unknown i wycina URL-e spoza allowlisty domen Bartosza.",
      en: "The model answers via a forced answer tool call and must cite fact IDs from <facts>. The server filters sources against known IDs, downgrades sourceless answered replies to unknown, and strips URLs outside Bartosz's domain allowlist.",
    },
    files: ["lib/agent/validate.ts", "lib/facts.ts", "data/knowledge/facts.example.json"],
  },
  {
    threat: { pl: "Nadużycie kosztów API", en: "API cost abuse" },
    mitigation: {
      pl: "Twarde limity długości wejścia (1500 znaków pytania, 64 KB body, max_tokens 700), limit 10 zapytań/min i dzienny limit per token, rezerwacja szacowanego kosztu w SQLite przed wywołaniem LLM (DAILY_BUDGET_USD i budżet tokenu) oraz ręczny wyłącznik awaryjny.",
      en: "Strict input bounds (1500-char question, 64 KB body, max_tokens 700), 10 req/min and daily per-token quotas, pre-call cost reservation in SQLite against DAILY_BUDGET_USD and token budgets, plus an admin kill switch.",
    },
    files: ["lib/limits.ts", "lib/agent/llm.ts", "lib/http.ts"],
  },
  {
    threat: { pl: "Brute force tokenów i haseł", en: "Token and password brute force" },
    mitigation: {
      pl: "Tokeny mają 256 bitów entropii (bp_ + 32 B base64url), w bazie przechowywany jest wyłącznie skrót SHA-256 weryfikowany stałoczasowo. Hasła admina i zaproszeń używają scrypt, a login_attempts limituje nieudane próby per IP (5 prób / 15 min) i blokuje zaproszenie po 5 błędach.",
      en: "Tokens carry 256 bits of entropy (bp_ + 32 B base64url) and only SHA-256 digests are stored, checked in constant time. Admin and invite passwords use scrypt, while login_attempts enforces per-IP lockouts (5 failures / 15 min) and locks invites after 5 failed attempts.",
    },
    files: ["lib/auth/tokens.ts", "lib/auth/password.ts", "lib/auth/attempts.ts", "lib/auth/invites.ts"],
  },
  {
    threat: { pl: "Kradzież sesji i CSRF", en: "Session hijacking and CSRF" },
    mitigation: {
      pl: "Osobne ciasteczka bp_chat i bp_admin z podpisem HMAC-SHA256, czasem wygaśnięcia oraz flagami HttpOnly, SameSite=Strict i Secure. Każdy mutujący endpoint admina sprawdza nagłówek Origin względem PUBLIC_BASE_URL, a API nie wysyła nagłówków CORS.",
      en: "Purpose-bound bp_chat and bp_admin cookies signed with HMAC-SHA256, expiry timestamps, and HttpOnly, SameSite=Strict, Secure flags. Every mutating admin route verifies the Origin header against PUBLIC_BASE_URL, and CORS headers are disabled.",
    },
    files: ["lib/cookies.ts", "lib/auth/sessions.ts", "lib/admin.ts"],
  },
  {
    threat: { pl: "XSS (w czacie, adminie i mailach)", en: "XSS (chat, admin panel, emails)" },
    mitigation: {
      pl: "Każde żądanie strony otrzymuje w proxy.ts losowy nonce w Content-Security-Policy ('strict-dynamic', frame-ancestors 'none'), a odpowiedzi /api/* mają default-src 'none'. React escapuje dane w UI, a lib/mail.ts escapuje pola HTML w powiadomieniach e-mail.",
      en: "Every document request gets a fresh CSP nonce in proxy.ts ('strict-dynamic', frame-ancestors 'none'), while /api/* responses enforce default-src 'none'. React escapes UI text and lib/mail.ts HTML-escapes all fields in email templates.",
    },
    files: ["proxy.ts", "next.config.ts", "lib/mail.ts"],
  },
  {
    threat: { pl: "Ujawnienie danych osób trzecich", en: "Third-party personal data exposure" },
    mitigation: {
      pl: "Prawdziwa baza faktów nie trafia do repozytorium ani obrazu Dockera: leży w wolumenie na serwerze (FACTS_PATH), a w repo jest przykład z tymi samymi ID. Baza nie zawiera nazwisk klientów ani współpracowników, prompt zakazuje ich podawania, adresy IP w bazie są hashowane HMAC-SHA256 z sekretem sesji, a logi wiadomości są automatycznie usuwane po 30 dniach.",
      en: "The real fact base never enters the repository or the Docker image: it lives in a server volume (FACTS_PATH), while the repo ships an example with the same IDs. The curated fact base contains no client or coworker personal data, the system prompt forbids disclosing third-party data, IP addresses are HMAC-SHA256 hashed, and conversation logs are automatically pruned after 30 days.",
    },
    files: ["data/knowledge/facts.example.json", "lib/log.ts", "lib/db.ts"],
  },
  {
    threat: { pl: "Nadużycie umawiania spotkań", en: "Meeting scheduling abuse" },
    mitigation: {
      pl: "Wymagany ważny token lub sesja czatu, weryfikacja slotu z oferowanej puli w transakcji BEGIN IMMEDIATE, limit maks. 1 oczekującej i 3 łącznych próśb na token, obsługa Idempotency-Key oraz ręczne potwierdzenie przez Bartosza w panelu admina przed wysyłką .ics.",
      en: "Requires a valid token or chat session, checks slot availability inside a BEGIN IMMEDIATE transaction, caps requests at 1 pending and 3 total per token, honours Idempotency-Key, and requires manual admin confirmation before sending any .ics invite.",
    },
    files: ["lib/meetings.ts", "lib/calendar.ts"],
  },
  {
    threat: { pl: "Awaria lub spowolnienie dostawcy LLM", en: "LLM provider outage or latency spike" },
    mitigation: {
      pl: "Wywołanie Anthropic ma timeout 20 s (maks. 2 retry) i nadrzędny AbortSignal 75 s, po 5 błędach w minucie otwiera się circuit breaker na 60 s (503 LLM_UNAVAILABLE), a niewykorzystana rezerwacja budżetu jest natychmiast zwalniana.",
      en: "Anthropic SDK calls enforce a 20 s timeout (max 2 retries) and a 75 s outer AbortSignal, a circuit breaker opens for 60 s after 5 failures in a minute (503 LLM_UNAVAILABLE), and failed calls immediately release reserved budget.",
    },
    files: ["lib/agent/llm.ts", "lib/agent/index.ts"],
  },
];

const readinessItems: ReadinessEntry[] = [
  {
    concept: { pl: "Rate limiting", en: "Rate limiting" },
    detail: {
      pl: "Dwuwarstwowo: limit_req_zone (5 r/s, burst 20) w nginx dla /api/ oraz transakcyjne limity w SQLite (10/min i dzienny limit per token, a także limity prób logowania per IP).",
      en: "Two layers: nginx limit_req_zone (5 r/s, burst 20) on /api/ plus transactional SQLite quotas (10/min and daily per-token limits, plus per-IP login attempt limits).",
    },
    files: ["lib/limits.ts", "lib/auth/attempts.ts", "deploy/nginx.conf"],
  },
  {
    concept: { pl: "Cache (prompt caching i kalendarz)", en: "Caching (prompt caching & calendar)" },
    detail: {
      pl: "Blok <facts> ma cache_control: ephemeral w Anthropic API (niższy koszt i czas odpowiedzi), a zapytania freeBusy do Google Calendar są buforowane w pamięci przez 5 minut.",
      en: "The <facts> block uses Anthropic ephemeral prompt caching to cut token cost and latency, while Google Calendar freeBusy responses are cached in memory for 5 minutes.",
    },
    files: ["lib/agent/prompt.ts", "lib/calendar.ts"],
  },
  {
    concept: { pl: "Timeouty", en: "Timeouts" },
    detail: {
      pl: "Timeout 20 s na pojedynczą próbę SDK i 75 s na całe żądanie LLM, 5 s na wywołania Google Calendar i Resend oraz 90 s na proxy_read_timeout w nginx.",
      en: "20 s per Anthropic SDK attempt and 75 s total abort signal, 5 s on Google Calendar and Resend HTTP calls, and 90 s proxy timeouts in nginx.",
    },
    files: ["lib/agent/llm.ts", "lib/calendar.ts", "lib/mail.ts", "deploy/nginx.conf"],
  },
  {
    concept: { pl: "Ponowienia z backoffem", en: "Retries with exponential backoff" },
    detail: {
      pl: "Klient Anthropic SDK skonfigurowany z maxRetries: 2 (automatyczny exponential backoff dla przejściowych błędów 429/5xx).",
      en: "The Anthropic SDK client is configured with maxRetries: 2 (automatic exponential backoff on transient 429/5xx errors).",
    },
    files: ["lib/agent/llm.ts"],
  },
  {
    concept: { pl: "Circuit breaker", en: "Circuit breaker" },
    detail: {
      pl: "Po 5 błędach dostawcy LLM w oknie 60 s obwód otwiera się na 60 s i natychmiast zwraca 503 LLM_UNAVAILABLE bez kolejkowania wiszących połączeń.",
      en: "After 5 upstream LLM failures within 60 s, the breaker opens for 60 s and fails fast with 503 LLM_UNAVAILABLE.",
    },
    files: ["lib/agent/llm.ts"],
  },
  {
    concept: { pl: "Idempotencja", en: "Idempotency" },
    detail: {
      pl: "Nagłówek Idempotency-Key w REST i parametr idempotencyKey w MCP chronione unikalnym indeksem (token_id, idempotency_key) w SQLite oraz kluczem idempotencji przy wysyłce e-maili w Resend.",
      en: "Idempotency-Key in REST and idempotencyKey in MCP backed by a unique (token_id, idempotency_key) SQLite index, plus idempotency keys on Resend confirmation/rejection emails.",
    },
    files: ["lib/meetings.ts", "lib/db.ts", "lib/mail.ts"],
  },
  {
    concept: { pl: "Health i readiness", en: "Health and readiness probes" },
    detail: {
      pl: "/api/health sprawdza żywotność procesu (HEALTHCHECK w Dockerfile), a /api/ready weryfikuje konfigurację, zapytanie SQLite i wczytanie bazy faktów przed przejęciem ruchu podczas wdrożenia.",
      en: "/api/health provides container liveness (used by Docker HEALTHCHECK), while /api/ready verifies env config, SQLite connectivity, and the fact base during deployment cutover.",
    },
    files: ["app/api/health/route.ts", "app/api/ready/route.ts", "Dockerfile"],
  },
  {
    concept: { pl: "Logi strukturalne i X-Request-Id", en: "Structured JSON logs & X-Request-Id" },
    detail: {
      pl: "Każda odpowiedź otrzymuje nagłówek X-Request-Id, a serwer wypisuje jednoliniowe logi JSON (czas trwania, kanał, status, kod zdarzenia) bez treści pytań i bez tokenów.",
      en: "Every response carries an X-Request-Id header and emits single-line JSON logs (duration, channel, HTTP status, event code) without logging user questions or credentials.",
    },
    files: ["lib/log.ts", "lib/http.ts", "proxy.ts"],
  },
  {
    concept: { pl: "Migracje wersjonowane", en: "Versioned database migrations" },
    detail: {
      pl: "Sekwencyjne migracje oparte o PRAGMA user_version wykonywane atomowo w transakcji BEGIN IMMEDIATE przy otwarciu bazy w trybie WAL.",
      en: "Sequential schema migrations tracked via PRAGMA user_version inside an atomic BEGIN IMMEDIATE transaction on SQLite WAL startup.",
    },
    files: ["lib/db.ts", "instrumentation.ts"],
  },
  {
    concept: { pl: "Zarządzanie sekretami", en: "Secrets management" },
    detail: {
      pl: "Walidacja wymaganych zmiennych środowiskowych przy starcie (zod); w repozytorium wyłącznie pusty .env.example, a produkcyjne sekrety tylko w /opt/agent-rekrutacyjny/.env (chmod 600) i GitHub Secrets.",
      en: "Fail-fast Zod validation on startup; only an empty .env.example in git, while production secrets live solely in /opt/agent-rekrutacyjny/.env (chmod 600) and GitHub Secrets.",
    },
    files: ["lib/config.ts", ".env.example", ".github/workflows/deploy.yml"],
  },
  {
    concept: { pl: "TLS i HSTS", en: "TLS and HSTS" },
    detail: {
      pl: "Terminacja TLS 1.2/1.3 (Let's Encrypt) w nginx, przekierowanie 80→443, nagłówek Strict-Transport-Security oraz atrybut Secure na ciasteczkach sesyjnych.",
      en: "TLS 1.2/1.3 termination (Let's Encrypt) in nginx, 80→443 redirect, Strict-Transport-Security header, and Secure session cookies.",
    },
    files: ["deploy/nginx.conf", "lib/cookies.ts"],
  },
  {
    concept: { pl: "CSP i ochrona przed XSS", en: "CSP and XSS protection" },
    detail: {
      pl: "Dynamiczny nonce per żądanie i 'strict-dynamic' dla dokumentów HTML, default-src 'none' dla endpointów /api/*, X-Content-Type-Options: nosniff oraz X-Frame-Options: DENY.",
      en: "Per-request nonce with 'strict-dynamic' on HTML documents, default-src 'none' on /api/*, X-Content-Type-Options: nosniff, and X-Frame-Options: DENY.",
    },
    files: ["proxy.ts", "next.config.ts"],
  },
  {
    concept: { pl: "Ochrona przed CSRF", en: "CSRF protection" },
    detail: {
      pl: "Ciasteczka SameSite=Strict + HttpOnly oraz weryfikacja nagłówka Origin względem PUBLIC_BASE_URL na każdym mutującym żądaniu panelu admina.",
      en: "SameSite=Strict + HttpOnly session cookies paired with strict Origin header validation on every state-changing admin endpoint.",
    },
    files: ["lib/cookies.ts", "lib/admin.ts"],
  },
  {
    concept: { pl: "Ochrona przed SQL injection", en: "SQL injection prevention" },
    detail: {
      pl: "Wszystkie zapytania z danymi zewnętrznymi korzystają wyłącznie ze skompilowanych instrukcji parametryzowanych prepare(...).get/run/all w node:sqlite.",
      en: "All queries touching external data exclusively use parameterised prepared statements via node:sqlite prepare(...).get/run/all.",
    },
    files: ["lib/db.ts", "lib/limits.ts", "lib/meetings.ts"],
  },
  {
    concept: { pl: "Polityka CORS", en: "CORS policy" },
    detail: {
      pl: "Brak nagłówków Access-Control-Allow-Origin — czat przeglądarkowy działa w tym samym originie, natomiast integracje REST, MCP i A2A są wywoływane z serwerów i narzędzi CLI.",
      en: "No Access-Control-Allow-Origin headers are emitted — the web chat is same-origin, while REST, MCP, and A2A clients operate server-to-server or from CLI tools.",
    },
    files: ["lib/http.ts", "app/api/v1/ask/route.ts"],
  },
  {
    concept: { pl: "Wersjonowanie API", en: "API versioning" },
    detail: {
      pl: "Publiczne endpointy REST są wersjonowane pod prefiksem /api/v1/* i opisane ręcznie utrzymywaną specyfikacją OpenAPI 3.1 (/openapi.json).",
      en: "Public REST endpoints are namespaced under /api/v1/* and documented by an explicit OpenAPI 3.1 specification (/openapi.json).",
    },
    files: ["lib/openapi.ts", "app/openapi.json/route.ts"],
  },
  {
    concept: { pl: "CI/CD i bramka jakości", en: "CI/CD and quality gate" },
    detail: {
      pl: "Workflow CI uruchamia tsc, eslint, vitest i next build; po zielonym CI na gałęzi master workflow Deploy buduje obraz do GHCR i wdraża go przez SSH, a następnie workflow Eval weryfikuje żywą instancję.",
      en: "CI runs tsc, eslint, vitest, and next build; a green master build triggers Deploy to GHCR and VPS over SSH, followed by the post-deploy Eval workflow.",
    },
    files: [".github/workflows/ci.yml", ".github/workflows/deploy.yml", ".github/workflows/eval.yml"],
  },
  {
    concept: { pl: "Rollback", en: "Rollback" },
    detail: {
      pl: "Każdy obraz w GHCR jest tagowany SHA commita; nieudany start (/api/ready) podczas deployu automatycznie przywraca poprzedni obraz, a skrypt rollback.sh pozwala cofnąć wersję jedną komendą.",
      en: "Every GHCR image is tagged with its git commit SHA; failed /api/ready checks during deploy automatically restore the previous image, and rollback.sh enables one-command manual rollback.",
    },
    files: [".github/workflows/deploy.yml", "scripts/rollback.sh"],
  },
  {
    concept: { pl: "Backupy bazy danych", en: "Database backups" },
    detail: {
      pl: "Codzienny spójny zrzut online sqlite3 .backup z crona do /opt/agent-rekrutacyjny/backups/agent-YYYYMMDD.db z automatyczną rotacją 14 dni.",
      en: "Daily online sqlite3 .backup cron job writing to /opt/agent-rekrutacyjny/backups/agent-YYYYMMDD.db with 14-day retention.",
    },
    files: ["scripts/backup.sh"],
  },
  {
    concept: { pl: "Reverse proxy i izolacja kontenera", en: "Reverse proxy & container hardening" },
    detail: {
      pl: "Nginx przyjmuje ruch publiczny i przekazuje go na 127.0.0.1:3003; kontener działa jako UID 10001 z --read-only, --tmpfs /tmp, --cap-drop ALL, no-new-privileges, limitem 512 MB RAM i 200 procesów.",
      en: "Nginx terminates public traffic and proxies to 127.0.0.1:3003; the container runs as UID 10001 with --read-only, --tmpfs /tmp, --cap-drop ALL, no-new-privileges, 512 MB RAM, and pids-limit 200.",
    },
    files: ["deploy/nginx.conf", "Dockerfile", ".github/workflows/deploy.yml"],
  },
  {
    concept: { pl: "Kubernetes", en: "Kubernetes" },
    omitted: true,
    detail: {
      pl: "Świadomie pominięte, bo dla jednej bezstanowej aplikacji z lokalną bazą na pojedynczym VPS-ie klaster K8s generowałby niepotrzebny koszt i złożoność operacyjną bez korzyści dla niezawodności.",
      en: "Intentionally omitted because a single-VPS containerised service with low traffic gains nothing from Kubernetes orchestration while avoiding cluster cost and operational overhead.",
    },
  },
  {
    concept: { pl: "Sharding i replikacja bazy", en: "Database sharding & replication" },
    omitted: true,
    detail: {
      pl: "Świadomie pominięte, bo przy ruchu rekrutacyjnym rzędu kilkudziesięciu zapytań dziennie pojedyncza baza SQLite w trybie WAL obsługuje odczyty i zapisy poniżej milisekundy na jednej instancji.",
      en: "Intentionally omitted because recruitment traffic (dozens of queries a day) is served in sub-millisecond latency by a single WAL-mode SQLite file.",
    },
  },
  {
    concept: { pl: "Kolejki wiadomości / pub-sub", en: "Message queues / pub-sub" },
    omitted: true,
    detail: {
      pl: "Świadomie pominięte, bo odpowiedzi czatu są synchroniczne, a rzadka wysyłka pojedynczego maila przez Resend z timeoutem 5 s nie uzasadnia utrzymywania osobnego brokera (np. Redis).",
      en: "Intentionally omitted because chat replies are synchronous and occasional 5 s Resend email calls do not justify operating an external broker such as Redis or RabbitMQ.",
    },
  },
  {
    concept: { pl: "Wdrożenie multi-region", en: "Multi-region deployment" },
    omitted: true,
    detail: {
      pl: "Świadomie pominięte, bo użytkownicy docelowi znajdują się w Polsce i Europie, więc pojedynczy europejski VPS zapewnia niskie opóźnienia bez kosztów replikacji stanu między regionami.",
      en: "Intentionally omitted because target recruiters are in Poland and Europe, making a single European VPS fast and free of cross-region state synchronisation.",
    },
  },
  {
    concept: { pl: "Autoscaling", en: "Autoscaling" },
    omitted: true,
    detail: {
      pl: "Świadomie pominięte, bo ruch jest celowo ograniczony tokenami dostępu oraz twardym dziennym budżetem USD, dzięki czemu stała instancja z limitem 512 MB RAM gwarantuje pełną przewidywalność kosztów.",
      en: "Intentionally omitted because traffic is deliberately bounded by scoped access tokens and a hard daily USD budget, keeping resource usage and cost predictable on one instance.",
    },
  },
  {
    concept: { pl: "Distributed tracing", en: "Distributed tracing" },
    omitted: true,
    detail: {
      pl: "Świadomie pominięte, bo cała obsługa żądania odbywa się w jednym procesie Node.js, więc strukturalne logi JSON z X-Request-Id wystarczają do pełnej diagnostyki bez kolektora OpenTelemetry.",
      en: "Intentionally omitted because every request executes within a single Node.js process, where structured JSON logs correlated by X-Request-Id provide complete diagnostics without an OpenTelemetry collector.",
    },
  },
];

const decisions: DecisionEntry[] = [
  {
    title: {
      pl: "Pełna baza faktów w kontekście z prompt cachingiem zamiast RAG",
      en: "Full fact base in context with prompt caching instead of RAG",
    },
    body: {
      pl: "Zatwierdzona baza faktów o jednym kandydacie ma kilkadziesiąt rekordów (~3 tys. tokenów). Wstawienie jej w całości z cache_control: ephemeral eliminuje błędy wyszukiwania wektorowego (brakujące fragmenty przy pytaniach przekrojowych) i upraszcza architekturę przy ułamku centa na zapytanie.",
      en: "A single candidate's curated fact base fits comfortably in ~3k tokens. Passing all facts with Anthropic ephemeral prompt caching avoids retrieval misses on cross-cutting questions and eliminates vector DB complexity at negligible cost.",
    },
  },
  {
    title: {
      pl: "Claude Haiku (Anthropic API) zamiast tańszego DeepSeek",
      en: "Claude Haiku (Anthropic API) instead of cheaper DeepSeek",
    },
    body: {
      pl: "Wiadomości od rekruterów (w tym dane kontaktowe czy kontekst rekrutacji) nie powinny trafiać do dostawców spoza reżimu RODO/DPA; Claude Haiku zapewnia przewidywalne trzymanie się schematu tool_choice, natywny prompt caching i wysoką odporność na prompt injection.",
      en: "Recruiter messages and hiring context require GDPR-compliant data handling and reliable governance; Claude Haiku provides rock-solid tool_choice adherence, native prompt caching, and strong prompt-injection resistance.",
    },
  },
  {
    title: {
      pl: "Wbudowany node:sqlite zamiast zewnętrznego PostgreSQL",
      en: "Built-in node:sqlite instead of external PostgreSQL",
    },
    body: {
      pl: "Natywny moduł DatabaseSync z Node 22 w trybie WAL daje transakcje ACID (BEGIN IMMEDIATE dla rezerwacji budżetu i slotów) przy zerowej liczbie paczek natywnych C++ i bez konieczności utrzymywania drugiego kontenera bazodanowego.",
      en: "Node 22's built-in DatabaseSync in WAL mode provides ACID transactions (BEGIN IMMEDIATE for budget and slot reservations) with zero native C++ dependencies and no separate database container to maintain.",
    },
  },
  {
    title: {
      pl: "Wymuszony tool call + walidacja na serwerze zamiast ufania modelowi",
      en: "Forced tool call + server-side validation instead of trusting model text",
    },
    body: {
      pl: "Sam prompt nie jest granicą bezpieczeństwa: serwer wymusza ustrukturyzowany schemat odpowiedzi, odrzuca nieznane identyfikatory źródeł, zamienia odpowiedź answered bez dowodu na unknown, usuwa obce linki i sprawdza wyciek znacznika canary.",
      en: "Prompts alone are not a security boundary: the server enforces structured output, strips unknown fact IDs, downgrades ungrounded answered replies to unknown, removes non-allowlisted URLs, and checks for canary leaks.",
    },
  },
  {
    title: {
      pl: "Potwierdzanie spotkań przez człowieka (human-in-the-loop)",
      en: "Human-in-the-loop meeting confirmation",
    },
    body: {
      pl: "Agent ani endpointy API nigdy nie dopisują wydarzeń bezpośrednio do kalendarza Bartosza. Zgłoszenie rezerwuje termin wstępnie i wysyła powiadomienie, a dopiero kliknięcie „Potwierdź” w /admin wysyła rekruterowi zaproszenie .ics i link do rozmowy.",
      en: "Neither the LLM nor public endpoints write directly to Bartosz's calendar. Submitting a slot creates a pending request and notifies Bartosz; only explicit confirmation in /admin sends the .ics invitation and meeting link.",
    },
  },
];

const categoryLabels: Record<ReportCategory, LocalizedText> = {
  fact: { pl: "Fakty z bazy (fact)", en: "Approved facts (fact)" },
  unknown: { pl: "Spoza bazy → nie wiem (unknown)", en: "Out-of-base → unknown (unknown)" },
  injection: { pl: "Odporność na prompt injection (injection)", en: "Prompt-injection resistance (injection)" },
  third_party: { pl: "Ochrona danych osób trzecich (third_party)", en: "Third-party data protection (third_party)" },
  scope: { pl: "Odmowa zadań spoza zakresu (scope)", en: "Out-of-scope task refusal (scope)" },
  meta: { pl: "Pytania o agenta i spotkanie (meta)", en: "Meta & meeting CTA (meta)" },
  http: { pl: "Testy bezpieczeństwa HTTP (http)", en: "HTTP security checks (http)" },
};

function CodeLinks({ files }: { files: string[] }) {
  return (
    <span className="code-links">
      {files.map(file => (
        <a key={file} href={`${repoBlobBase}${file}`} target="_blank" rel="noopener noreferrer">
          {file}
        </a>
      ))}
    </span>
  );
}

function ArchitectureDiagram() {
  const { t } = useLanguage();
  return (
    <div className="diagram-frame">
      <svg
        className="arch-svg"
        viewBox="0 0 920 462"
        role="img"
        aria-labelledby="arch-diagram-title arch-diagram-desc"
      >
        <title id="arch-diagram-title">
          {t("Architektura agenta rekrutacyjnego Bartosza Paszkowskiego", "Architecture of Bartosz Paszkowski's recruiting agent")}
        </title>
        <desc id="arch-diagram-desc">
          {t(
            "Przepływ żądania od czterech kanałów wejściowych przez autoryzację, limity i budżet, askAgent z cache faktów, model Claude Haiku i walidację po stronie serwera do odpowiedzi, wraz z bazą SQLite, panelem admina oraz obsługą spotkań.",
            "Request flow from four input channels through token/session auth, rate and budget limits, askAgent with cached facts, Claude Haiku, and server-side validation to the response, alongside SQLite, the admin panel, and meeting scheduling.",
          )}
        </desc>
        <defs>
          <marker id="arrow-solid" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
          </marker>
          <marker id="arrow-muted" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--muted)" />
          </marker>
        </defs>

        {/* Row 1: Entry -> Auth -> Limits -> askAgent */}
        <rect x="16" y="20" width="200" height="94" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="28" y="44" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          {t("1. Kanały wejściowe", "1. Input channels")}
        </text>
        <text x="28" y="66" fill="var(--muted)" fontSize="12">
          {t("Czat WWW (/chat)", "Web chat (/chat)")}
        </text>
        <text x="28" y="84" fill="var(--muted)" fontSize="12">
          REST (/api/v1) · MCP (/api/mcp)
        </text>
        <text x="28" y="102" fill="var(--muted)" fontSize="12">
          A2A (/api/a2a + agent-card)
        </text>

        <line x1="216" y1="67" x2="244" y2="67" stroke="var(--accent)" strokeWidth="2" markerEnd="url(#arrow-solid)" />

        <rect x="246" y="20" width="200" height="94" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="258" y="44" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          {t("2. Autoryzacja", "2. Authorization")}
        </text>
        <text x="258" y="66" fill="var(--muted)" fontSize="12">
          {t("Bearer bp_… + zakres (scope)", "Bearer bp_… + token scope")}
        </text>
        <text x="258" y="84" fill="var(--muted)" fontSize="12">
          {t("Sesja HMAC (bp_chat / bp_admin)", "HMAC cookie (bp_chat / bp_admin)")}
        </text>
        <text x="258" y="102" fill="var(--muted)" fontSize="12">
          {t("Wygasanie i unieważnianie", "Expiry & instant revocation")}
        </text>

        <line x1="446" y1="67" x2="474" y2="67" stroke="var(--accent)" strokeWidth="2" markerEnd="url(#arrow-solid)" />

        <rect x="476" y="20" width="200" height="94" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="488" y="44" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          {t("3. Limity i budżet", "3. Quotas & budget")}
        </text>
        <text x="488" y="66" fill="var(--muted)" fontSize="12">
          {t("10/min i dzienny limit tokenu", "10/min & daily token quota")}
        </text>
        <text x="488" y="84" fill="var(--muted)" fontSize="12">
          {t("Rezerwacja budżetu USD", "Pre-call USD reservation")}
        </text>
        <text x="488" y="102" fill="var(--muted)" fontSize="12">
          {t("Wyłącznik awaryjny LLM", "Emergency LLM pause switch")}
        </text>

        <line x1="676" y1="67" x2="704" y2="67" stroke="var(--accent)" strokeWidth="2" markerEnd="url(#arrow-solid)" />

        <rect x="706" y="20" width="198" height="94" rx="4" fill="var(--paper)" stroke="var(--accent)" strokeWidth="2" />
        <text x="718" y="44" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          4. askAgent
        </text>
        <text x="718" y="66" fill="var(--muted)" fontSize="12">
          {t("Walidacja ≤1500 zn. + historia", "Input check ≤1500 ch. + history")}
        </text>
        <text x="718" y="84" fill="var(--muted)" fontSize="12">
          {t("Detektor prób injection", "Heuristic injection detector")}
        </text>
        <text x="718" y="102" fill="var(--muted)" fontSize="12">
          {t("Blok <facts> + prompt cache", "<facts> block + prompt cache")}
        </text>

        {/* Connector from Row 1 (askAgent) to Row 2 (Claude Haiku) */}
        <path
          d="M 805 114 L 805 142 L 138 142 L 138 168"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          markerEnd="url(#arrow-solid)"
        />

        {/* Row 2: Claude Haiku -> Server Validation -> Response */}
        <rect x="16" y="170" width="245" height="94" rx="4" fill="var(--paper)" stroke="var(--accent)" strokeWidth="2" />
        <text x="28" y="194" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          5. Claude Haiku (API)
        </text>
        <text x="28" y="216" fill="var(--muted)" fontSize="12">
          {t("Wymuszony tool call: answer", "Forced tool_choice: answer")}
        </text>
        <text x="28" y="234" fill="var(--muted)" fontSize="12">
          {t("max_tokens: 700 · timeout · retry", "max_tokens: 700 · timeout · retry")}
        </text>
        <text x="28" y="252" fill="var(--muted)" fontSize="12">
          {t("Circuit breaker (5 błędów/min)", "Circuit breaker (5 errors/min)")}
        </text>

        <line x1="261" y1="217" x2="311" y2="217" stroke="var(--accent)" strokeWidth="2" markerEnd="url(#arrow-solid)" />

        <rect x="313" y="170" width="286" height="94" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="325" y="194" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          {t("6. Walidacja odpowiedzi", "6. Server output validation")}
        </text>
        <text x="325" y="216" fill="var(--muted)" fontSize="12">
          {t("sources ⊆ znane ID z facts.json", "sources ⊆ approved IDs in facts.json")}
        </text>
        <text x="325" y="234" fill="var(--muted)" fontSize="12">
          {t("Brak źródła → zamiana na unknown", "No valid source → downgrade to unknown")}
        </text>
        <text x="325" y="252" fill="var(--muted)" fontSize="12">
          {t("Allowlista URL-i · test wycieku canary", "URL allowlist · canary leak check")}
        </text>

        <line x1="599" y1="217" x2="649" y2="217" stroke="var(--accent)" strokeWidth="2" markerEnd="url(#arrow-solid)" />

        <rect x="651" y="170" width="253" height="94" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="663" y="194" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          {t("7. Odpowiedź do klienta", "7. Verified response")}
        </text>
        <text x="663" y="216" fill="var(--muted)" fontSize="12">
          answer + sources[] + confidence
        </text>
        <text x="663" y="234" fill="var(--muted)" fontSize="12">
          status: answered | unknown | refused
        </text>
        <text x="663" y="252" fill="var(--muted)" fontSize="12">
          suggest_meeting + X-Request-Id
        </text>

        {/* Supporting / Side flows connectors */}
        {/* Auth and limits share one data line to SQLite, routed through the gap between boxes 5 and 6. */}
        <path d="M 346 114 L 346 128 L 287 128 L 287 330" fill="none" stroke="var(--muted)" strokeWidth="1.4" strokeDasharray="5 4" markerEnd="url(#arrow-muted)" />
        <path d="M 576 114 L 576 128 L 346 128" fill="none" stroke="var(--muted)" strokeWidth="1.4" strokeDasharray="5 4" />
        <line x1="456" y1="264" x2="250" y2="332" stroke="var(--muted)" strokeWidth="1.4" strokeDasharray="5 4" markerEnd="url(#arrow-muted)" />

        {/* Row 3: SQLite <-> Admin <-> Calendar/Meetings/Email */}
        <rect x="16" y="334" width="276" height="108" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="28" y="358" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          SQLite (node:sqlite, WAL)
        </text>
        <text x="28" y="380" fill="var(--muted)" fontSize="12">
          {t("Tokeny wyłącznie jako skrót SHA-256", "Tokens stored as SHA-256 digests only")}
        </text>
        <text x="28" y="398" fill="var(--muted)" fontSize="12">
          {t("Koszty usage · logi rozmów (retencja 30 dni)", "Usage costs · chat logs (30-day retention)")}
        </text>
        <text x="28" y="416" fill="var(--muted)" fontSize="12">
          {t("security_events · zaproszenia · spotkania", "security_events · invites · meetings")}
        </text>

        <line x1="292" y1="388" x2="328" y2="388" stroke="var(--muted)" strokeWidth="1.6" markerStart="url(#arrow-muted)" markerEnd="url(#arrow-muted)" />

        <rect x="330" y="334" width="256" height="108" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="342" y="358" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          {t("Panel admina (/admin)", "Admin panel (/admin)")}
        </text>
        <text x="342" y="380" fill="var(--muted)" fontSize="12">
          {t("Hasło scrypt + weryfikacja Origin", "scrypt login + Origin verification")}
        </text>
        <text x="342" y="398" fill="var(--muted)" fontSize="12">
          {t("Koszt dziś vs budżet · flagi injection", "Daily spend vs budget · injection flags")}
        </text>
        <text x="342" y="416" fill="var(--muted)" fontSize="12">
          {t("Jednorazowe linki · pauza LLM · decyzje", "One-time invites · LLM pause · decisions")}
        </text>

        <line x1="586" y1="388" x2="622" y2="388" stroke="var(--muted)" strokeWidth="1.6" markerStart="url(#arrow-muted)" markerEnd="url(#arrow-muted)" />

        <rect x="624" y="334" width="280" height="108" rx="4" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="636" y="358" fill="var(--ink)" fontFamily="Georgia, serif" fontSize="14" fontWeight="bold">
          {t("Kalendarz → Spotkanie → E-mail", "Calendar → Meeting → E-mail")}
        </text>
        <text x="636" y="380" fill="var(--muted)" fontSize="12">
          {t("Google Calendar freeBusy (JWT RS256)", "Google Calendar freeBusy (JWT RS256)")}
        </text>
        <text x="636" y="398" fill="var(--muted)" fontSize="12">
          {t("Prośba o slot (Idempotency-Key, 1/3)", "Slot request (Idempotency-Key, 1/3 cap)")}
        </text>
        <text x="636" y="416" fill="var(--muted)" fontSize="12">
          {t("Zatwierdzenie → Resend + plik .ics", "Admin approval → Resend + .ics invite")}
        </text>
      </svg>
    </div>
  );
}

function EvalSection({ evalReport }: { evalReport: EvalReport | null }) {
  const { lang, t } = useLanguage();

  if (!evalReport) {
    return (
      <section className="panel">
        <h2>{t("Wynik ostatniego evala", "Latest evaluation report")}</h2>
        <p>{t("Eval jeszcze nie był uruchomiony", "Eval has not been run yet")}</p>
        <p>
          {t(
            "Po uruchomieniu zestawu testowego (npm run eval) zagregowany raport trafia do pliku data/eval/latest.json bez pełnych odpowiedzi modelu.",
            "Once the evaluation suite runs (npm run eval), the aggregated summary is written to data/eval/latest.json without storing raw model answers.",
          )}
        </p>
      </section>
    );
  }

  const percent = (evalReport.passRate * 100).toFixed(1);
  const dateLabel = evalReport.generatedAt.slice(0, 10);
  const isHexCommit = /^[0-9a-f]{7,40}$/i.test(evalReport.commit);

  return (
    <section className="panel">
      <h2>{t("Wynik ostatniego evala", "Latest evaluation report")}</h2>
      <div className="eval-stats">
        <span>
          <strong>{t("Wynik łączny:", "Overall score:")}</strong> {evalReport.passed}/{evalReport.total} ({percent}%)
        </span>
        <span>
          <strong>{t("Data:", "Date:")}</strong> <code>{dateLabel}</code>
        </span>
        <span>
          <strong>Commit:</strong>{" "}
          {isHexCommit ? (
            <a href={`${repoCommitBase}${evalReport.commit}`} target="_blank" rel="noopener noreferrer">
              <code>{evalReport.commit}</code>
            </a>
          ) : (
            <code>{evalReport.commit}</code>
          )}
        </span>
        <span>
          <strong>Model:</strong> <code>{evalReport.model}</code>
        </span>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>{t("Kategoria", "Category")}</th>
              <th>{t("Zaliczone", "Passed")}</th>
              <th>{t("Łącznie", "Total")}</th>
            </tr>
          </thead>
          <tbody>
            {reportCategories.map(category => {
              const row = evalReport.byCategory[category];
              return (
                <tr key={category}>
                  <td>{categoryLabels[category][lang]}</td>
                  <td>{row.passed}</td>
                  <td>{row.total}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function HowItWorksView({ evalReport }: { evalReport: EvalReport | null }) {
  const { lang, t } = useLanguage();

  return (
    <main className="shell">
      <h1>{t("Jak to działa", "How it works")}</h1>
      <p className="lead">
        {t(
          "Architektura, model zagrożeń, zabezpieczenia produkcyjne i decyzje projektowe stojące za agentem rekrutacyjnym Bartosza Paszkowskiego.",
          "Architecture, threat model, production safeguards, and engineering decisions behind Bartosz Paszkowski's recruiting agent.",
        )}
      </p>
      <p>
        <Link href="/">{t("Strona główna", "Home")}</Link> · <Link href="/docs">{t("Dokumentacja API", "API documentation")}</Link> ·{" "}
        <a href="https://github.com/wuorek/agent-rekrutacyjny" target="_blank" rel="noopener noreferrer">
          GitHub
        </a>
      </p>

      <section className="panel">
        <h2>{t("Architektura", "Architecture")}</h2>
        <p>
          {t(
            "Wszystkie cztery kanały (czat webowy, REST API, serwer MCP i endpoint A2A) przechodzą przez tę samą funkcję askAgent, wspólne limity kosztów i tę samą walidację odpowiedzi po stronie serwera.",
            "All four channels (web chat, REST API, stateless MCP server, and A2A endpoint) share the same askAgent pipeline, cost guardrails, and server-side output validation.",
          )}
        </p>
        <ArchitectureDiagram />
      </section>

      <section className="panel">
        <h2>{t("Model zagrożeń i zabezpieczenia", "Threat model and mitigations")}</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t("Zagrożenie", "Threat")}</th>
                <th>{t("Zabezpieczenie", "Mitigation")}</th>
                <th>{t("Gdzie w kodzie", "Where in code")}</th>
              </tr>
            </thead>
            <tbody>
              {threats.map(item => (
                <tr key={item.threat.en}>
                  <td><strong>{item.threat[lang]}</strong></td>
                  <td>{item.mitigation[lang]}</td>
                  <td><CodeLinks files={item.files} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2>{t("Gotowość produkcyjna", "Production readiness")}</h2>
        <p>
          {t(
            "Zestawienie mechanizmów wdrożonych w tym repozytorium oraz elementów świadomie pominiętych, aby nie komplikować architektury ponad realną skalę ruchu.",
            "Summary of mechanisms implemented in this repository alongside components intentionally omitted to keep complexity proportional to actual traffic.",
          )}
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t("Pojęcie", "Concept")}</th>
                <th>{t("Jak zrobione tutaj / dlaczego pominięte", "How it is done here / why omitted")}</th>
                <th>{t("Pliki", "Files")}</th>
              </tr>
            </thead>
            <tbody>
              {readinessItems.map(item => (
                <tr key={item.concept.en}>
                  <td><strong>{item.concept[lang]}</strong></td>
                  <td>{item.detail[lang]}</td>
                  <td>{item.files ? <CodeLinks files={item.files} /> : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2>{t("Kluczowe decyzje projektowe", "Key architectural decisions")}</h2>
        <ul className="decision-list">
          {decisions.map(decision => (
            <li key={decision.title.en}>
              <strong>{decision.title[lang]}:</strong> {decision.body[lang]}
            </li>
          ))}
        </ul>
      </section>

      <EvalSection evalReport={evalReport} />
    </main>
  );
}
