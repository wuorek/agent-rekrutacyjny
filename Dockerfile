FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p data/eval && \
    ANTHROPIC_API_KEY="build-only-placeholder" \
    ANTHROPIC_MODEL="claude-haiku-5-5" \
    SESSION_SECRET="00000000000000000000000000000000" \
    ADMIN_PASSWORD_HASH="00000000000000000000000000000000:00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" \
    PUBLIC_BASE_URL="https://agent.bartoszpaszkowski.pl" \
    DB_PATH=":memory:" \
    DAILY_BUDGET_USD="2" \
    MODEL_INPUT_USD_PER_MILLION="1" \
    MODEL_OUTPUT_USD_PER_MILLION="5" \
    MODEL_CACHE_READ_USD_PER_MILLION="0.1" \
    MODEL_CACHE_WRITE_USD_PER_MILLION="1.25" \
    npm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DB_PATH=/data/agent.db \
    FACTS_PATH=/data/facts.json

RUN addgroup -g 10001 -S app && \
    adduser -S -D -H -u 10001 -G app app && \
    mkdir -p /data && \
    chown 10001:10001 /data

COPY --from=builder --chown=10001:10001 /app/public ./public
COPY --from=builder --chown=10001:10001 /app/.next/standalone ./
COPY --from=builder --chown=10001:10001 /app/.next/static ./.next/static
COPY --from=builder --chown=10001:10001 /app/data/eval ./data/eval

RUN rm -rf /app/.next/cache && ln -s /tmp /app/.next/cache

VOLUME ["/data"]

USER 10001:10001

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
