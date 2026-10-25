#!/usr/bin/env bash
# Pull the image named by IMAGE_TAG (default: latest) and restart the stack, then wait until the API answers.
# Run on the server in /opt/synapsed (the GitHub workflow does this over SSH).
set -euo pipefail
cd /opt/synapsed

docker compose pull
docker compose up -d --remove-orphans

echo "waiting for the API to be healthy"
for i in $(seq 1 40); do
  status=$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2>/dev/null || echo starting)
  if [ "$status" = "healthy" ]; then
    echo "healthy"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 6
done
echo "the API did not become healthy; recent logs:" >&2
docker compose logs --tail 60 api >&2
exit 1
