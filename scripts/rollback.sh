#!/usr/bin/env bash
# Roll back agent-rekrutacyjny container to a previously built commit SHA tag.
# Usage: ./scripts/rollback.sh <git-sha>

set -euo pipefail

if [ "$#" -ne 1 ] || [ -z "$1" ]; then
  echo "Usage: $0 <git-sha>" >&2
  exit 1
fi

SHA="$1"
if ! [[ "$SHA" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Invalid image tag: $SHA" >&2
  exit 1
fi

GHCR_REPO="${GHCR_REPO:-ghcr.io/wuorek/agent-rekrutacyjny}"
IMAGE="${GHCR_REPO}:${SHA}"

docker pull "$IMAGE"
docker network create agent-net 2>/dev/null || true
mkdir -p /opt/agent-rekrutacyjny/data
chown -R 10001:10001 /opt/agent-rekrutacyjny/data

if [ ! -f /opt/agent-rekrutacyjny/.env ]; then
  echo "Missing /opt/agent-rekrutacyjny/.env" >&2
  exit 1
fi
chmod 600 /opt/agent-rekrutacyjny/.env

docker rm -f agent-rekrutacyjny 2>/dev/null || true
docker run -d \
  --name agent-rekrutacyjny \
  --restart unless-stopped \
  --network agent-net \
  -p 127.0.0.1:3003:3000 \
  -v /opt/agent-rekrutacyjny/data:/data \
  --env-file /opt/agent-rekrutacyjny/.env \
  --read-only \
  --tmpfs /tmp \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 512m \
  --pids-limit 200 \
  "$IMAGE"

check_ready() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS http://127.0.0.1:3003/api/ready >/dev/null 2>&1
  else
    wget -qO- http://127.0.0.1:3003/api/ready >/dev/null 2>&1
  fi
}

for _ in $(seq 1 30); do
  if check_ready; then
    echo "Rolled back and ready: $IMAGE"
    exit 0
  fi
  sleep 1
done

echo "Rollback container did not become ready within 30s: $IMAGE" >&2
docker logs --tail 50 agent-rekrutacyjny >&2 || true
exit 1
