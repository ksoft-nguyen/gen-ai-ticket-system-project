#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF_DIR="${TF_DIR:-$ROOT_DIR/terraform/environments/dev}"
AWS_REGION="${AWS_REGION:-ap-southeast-1}"
ENVIRONMENT="${ENVIRONMENT:-dev}"

for command in aws helm kubectl terraform jq envsubst; do
  command -v "$command" >/dev/null || { echo "Required command not found: $command" >&2; exit 1; }
done

set -a
source "$ROOT_DIR/observability/helm/chart-versions.env"
set +a
EKS_CLUSTER="${EKS_CLUSTER:-$(terraform -chdir="$TF_DIR" output -raw eks_cluster_name)}"
AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
EXPECTED_ACCOUNT_ID="$(terraform -chdir="$TF_DIR" output -raw aws_account_id)"
EXPECTED_REGION="$(terraform -chdir="$TF_DIR" output -raw aws_region)"
if [[ "$AWS_ACCOUNT_ID" != "$EXPECTED_ACCOUNT_ID" || "$AWS_REGION" != "$EXPECTED_REGION" ]]; then
  echo "The active AWS account or region does not match the Terraform state." >&2
  exit 1
fi
POSTGRES_EXPORTER_IMAGE="${POSTGRES_EXPORTER_IMAGE:-${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/devflow-postgres-exporter@sha256:REPLACE_WITH_VERIFIED_DIGEST}"
if [[ "$POSTGRES_EXPORTER_IMAGE" != "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/devflow-postgres-exporter@sha256:"* || ! "$POSTGRES_EXPORTER_IMAGE" =~ @sha256:[a-f0-9]{64}$ ]]; then
  echo "Set POSTGRES_EXPORTER_IMAGE to the reviewed immutable digest mirrored in the DevFlow ECR repository." >&2
  exit 1
fi
KMS_KEY_ID="$(terraform -chdir="$TF_DIR" output -raw storage_kms_key_id)"
EFS_FILE_SYSTEM_ID="$(terraform -chdir="$TF_DIR" output -raw efs_file_system_id)"
APP_VPC_CIDR="$(terraform -chdir="$TF_DIR" output -raw application_vpc_cidr)"
DATA_VPC_CIDR="$(terraform -chdir="$TF_DIR" output -raw data_vpc_cidr)"
BUCKETS="$(terraform -chdir="$TF_DIR" output -json storage_bucket_names)"
LOKI_BUCKET="$(jq -r '.loki' <<<"$BUCKETS")"
TEMPO_BUCKET="$(jq -r '.tempo' <<<"$BUCKETS")"

if [[ -z "${MQ_PROMETHEUS_HOST:-}" ]]; then
  BROKER_ENDPOINT="$(terraform -chdir="$TF_DIR" output -json rabbitmq_endpoints | jq -r '.[0]')"
  MQ_PROMETHEUS_HOST="$(sed -E 's#^[[:alpha:]][[:alnum:]+.-]*://##; s#:[0-9]+$##' <<<"$BROKER_ENDPOINT")"
fi
if [[ -z "$MQ_PROMETHEUS_HOST" || "$MQ_PROMETHEUS_HOST" == "null" ]]; then
  echo "Set MQ_PROMETHEUS_HOST to the private Amazon MQ broker hostname." >&2
  exit 1
fi
export AWS_REGION ENVIRONMENT AWS_ACCOUNT_ID KMS_KEY_ID EFS_FILE_SYSTEM_ID POSTGRES_EXPORTER_IMAGE
export APP_VPC_CIDR DATA_VPC_CIDR LOKI_BUCKET TEMPO_BUCKET MQ_PROMETHEUS_HOST

TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

aws eks update-kubeconfig --region "$AWS_REGION" --name "$EKS_CLUSTER"

# Encrypted EBS is used for Chroma, Neo4j, Prometheus and Grafana.
envsubst '${KMS_KEY_ID}' \
  < "$ROOT_DIR/observability/helm/gp3-storageclass.yaml.tmpl" \
  > "$TEMP_DIR/gp3-storageclass.yaml"
kubectl apply -f "$TEMP_DIR/gp3-storageclass.yaml"

# EFS keeps the API evidence directory durable while the application gains an S3 adapter.
envsubst '${EFS_FILE_SYSTEM_ID}' \
  < "$ROOT_DIR/observability/helm/efs-storageclass.yaml.tmpl" \
  > "$TEMP_DIR/efs-storageclass.yaml"
kubectl apply -f "$TEMP_DIR/efs-storageclass.yaml"

# Keep policies aligned with the CIDRs selected in the Terraform variables.
envsubst '${APP_VPC_CIDR} ${DATA_VPC_CIDR}' \
  < "$ROOT_DIR/observability/kubernetes/networkpolicies.yaml.tmpl" \
  > "$TEMP_DIR/observability-networkpolicies.yaml"
kubectl apply -f "$TEMP_DIR/observability-networkpolicies.yaml"
envsubst '${AWS_REGION} ${ENVIRONMENT}' \
  < "$ROOT_DIR/observability/kubernetes/aws-secrets.yaml" \
  > "$TEMP_DIR/observability-secrets.yaml"
kubectl apply -f "$TEMP_DIR/observability-secrets.yaml"

kubectl -n observability wait --for=condition=Ready externalsecret --all --timeout=5m

helm repo add prometheus-community https://prometheus-community.github.io/helm-charts --force-update
helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts --force-update
helm repo add grafana-community https://grafana-community.github.io/helm-charts --force-update
helm repo update

helm upgrade --install loki grafana-community/loki \
  --namespace observability \
  --version "$LOKI_CHART_VERSION" \
  --values "$ROOT_DIR/observability/helm/loki-values-prod.yaml.tmpl" \
  --set-string loki.storage.bucketNames.chunks="$LOKI_BUCKET" \
  --set-string loki.storage.bucketNames.ruler="$LOKI_BUCKET" \
  --set-string loki.storage.bucketNames.admin="$LOKI_BUCKET" \
  --set-string loki.storage.s3.region="$AWS_REGION" \
  --wait --timeout 15m

# Render the pinned S3-backed Tempo and Prometheus configurations without storing secrets.
envsubst '${AWS_REGION} ${TEMPO_BUCKET}' \
  < "$ROOT_DIR/observability/helm/tempo-values-prod.yaml.tmpl" \
  > "$TEMP_DIR/tempo-values.yaml"
envsubst '${AWS_REGION} ${MQ_PROMETHEUS_HOST}' \
  < "$ROOT_DIR/observability/helm/kube-prometheus-stack-values.yaml.tmpl" \
  > "$TEMP_DIR/kube-prometheus-stack-values.yaml"

helm upgrade --install tempo grafana-community/tempo \
  --namespace observability \
  --version "$TEMPO_CHART_VERSION" \
  --values "$TEMP_DIR/tempo-values.yaml" \
  --wait --timeout 15m

helm upgrade --install devflow-monitoring prometheus-community/kube-prometheus-stack \
  --namespace observability \
  --version "$KUBE_PROMETHEUS_STACK_VERSION" \
  --values "$TEMP_DIR/kube-prometheus-stack-values.yaml" \
  --wait --timeout 15m
kubectl wait --for=condition=Established crd/prometheusrules.monitoring.coreos.com --timeout=2m
kubectl wait --for=condition=Established crd/servicemonitors.monitoring.coreos.com --timeout=2m
kubectl apply -f "$ROOT_DIR/observability/kubernetes/prometheus-rules.yaml"

envsubst '${POSTGRES_EXPORTER_IMAGE}' \
  < "$ROOT_DIR/observability/kubernetes/postgres-exporter.yaml.tmpl" \
  > "$TEMP_DIR/postgres-exporter.yaml"
kubectl apply -f "$TEMP_DIR/postgres-exporter.yaml"
kubectl -n observability rollout status deployment/postgres-exporter --timeout=5m

helm upgrade --install otel-gateway open-telemetry/opentelemetry-collector \
  --namespace observability \
  --version "$OPENTELEMETRY_COLLECTOR_VERSION" \
  --values "$ROOT_DIR/observability/helm/otel-gateway-values.yaml" \
  --wait --timeout 10m
helm upgrade --install otel-agent open-telemetry/opentelemetry-collector \
  --namespace observability \
  --version "$OPENTELEMETRY_COLLECTOR_VERSION" \
  --values "$ROOT_DIR/observability/helm/otel-agent-values.yaml" \
  --wait --timeout 10m

printf 'Observability installed in %s. Prometheus, Grafana, Loki and Tempo are ClusterIP-only.\n' "$EKS_CLUSTER"
