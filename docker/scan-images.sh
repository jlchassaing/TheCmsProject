#!/usr/bin/env bash
# Audit sécurité local des images Docker (Hadolint + build + Trivy CVE/secrets).
# Usage : pnpm security:docker [api|admin|web]
set -euo pipefail

if [ "$#" -gt 0 ]; then
  SERVICES=("$@")
else
  SERVICES=(api admin web)
fi

for svc in "${SERVICES[@]}"; do
  dockerfile="docker/${svc}.Dockerfile"
  if [ ! -f "$dockerfile" ]; then
    echo "Dockerfile introuvable : $dockerfile (services valides : api, admin, web)" >&2
    exit 1
  fi

  image="thecmsproject-${svc}:security-scan"

  echo "==> [Hadolint] $dockerfile"
  docker run --rm -i hadolint/hadolint:v2.12.0-alpine <"$dockerfile"

  echo "==> [Docker Build] $image"
  docker build -f "$dockerfile" -t "$image" .

  echo "==> [Trivy] Scan vulnérabilités (HIGH/CRITICAL fixables) & secrets sur $image"
  docker run --rm \
    -v /var/run/docker.sock:/var/run/docker.sock:ro \
    -v trivy-cache:/root/.cache/ \
    aquasec/trivy:0.77.0 image \
    --severity HIGH,CRITICAL \
    --ignore-unfixed \
    --scanners vuln,secret \
    --exit-code 1 \
    "$image"
done

echo "OK : toutes les images Docker scannées ont passé Hadolint + Trivy."
