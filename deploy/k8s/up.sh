#!/usr/bin/env bash
# Bring up the whole local setup: kind cluster, server image, Argo CD, and through it
# Arena, Prometheus and Grafana. Needs docker, kind, kubectl and helm. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/../.."
k() { kubectl --context kind-arena "$@"; }
image="arena-server:$(sed -n 's/^appVersion: "\(.*\)"/\1/p' deploy/helm/arena/Chart.yaml)"

kind get clusters | grep -qx arena || kind create cluster --config deploy/k8s/kind.yaml --wait 120s
docker build -f server/Dockerfile -t "$image" .
kind load docker-image "$image" --name arena

helm upgrade --install argocd argo-cd --repo https://argoproj.github.io/argo-helm --version 10.20.13 \
  --kube-context kind-arena -n argocd --create-namespace -f deploy/argocd/values.yaml --wait --timeout 10m

k create namespace monitoring --dry-run=client -o yaml | k apply -f -
k -n monitoring get secret grafana-admin >/dev/null 2>&1 ||
  k -n monitoring create secret generic grafana-admin --from-literal=admin-user=admin \
    --from-literal=admin-password="$(openssl rand -hex 16)"

k apply -f deploy/argocd/root.yaml
echo "Argo CD is syncing from GitHub: kubectl --context kind-arena -n argocd get applications"
