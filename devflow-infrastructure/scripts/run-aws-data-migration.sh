#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF_DIR="${TF_DIR:-$ROOT_DIR/terraform/environments/dev}"
AWS_REGION="${AWS_REGION:-ap-southeast-1}"
MIGRATION_IMAGE="${MIGRATION_IMAGE:-}"
RUN_ID="${RUN_ID:-$(date -u +%Y%m%d%H%M)}"
DATA_RELEASE="${DATA_RELEASE:-data-v0.1.0}"

for command in aws helm kubectl terraform; do
  command -v "$command" >/dev/null || { echo "Required command not found: $command" >&2; exit 1; }
done
if [[ ! "$MIGRATION_IMAGE" =~ @sha256:[a-f0-9]{64}$ ]]; then
  echo "Set MIGRATION_IMAGE to the reviewed immutable Liquibase ECR image digest." >&2
  exit 1
fi
if [[ ! "$RUN_ID" =~ ^[a-z0-9]([a-z0-9-]{0,10}[a-z0-9])?$ ]]; then
  echo "RUN_ID must be 2-12 lowercase letters, digits, or internal hyphens." >&2
  exit 1
fi
if [[ "$DATA_RELEASE" != "data-v0.1.0" ]]; then
  echo "This chart release currently requires DATA_RELEASE=data-v0.1.0." >&2
  exit 1
fi

EKS_CLUSTER="${EKS_CLUSTER:-$(terraform -chdir="$TF_DIR" output -raw eks_cluster_name)}"
DATABASE_CIDR="$(terraform -chdir="$TF_DIR" output -raw data_vpc_cidr)"
EXPECTED_ACCOUNT_ID="$(terraform -chdir="$TF_DIR" output -raw aws_account_id)"
EXPECTED_REGION="$(terraform -chdir="$TF_DIR" output -raw aws_region)"
AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$AWS_ACCOUNT_ID" != "$EXPECTED_ACCOUNT_ID" || "$AWS_REGION" != "$EXPECTED_REGION" ]]; then
  echo "The active AWS account or region does not match the Terraform state." >&2
  exit 1
fi
aws eks update-kubeconfig --region "$AWS_REGION" --name "$EKS_CLUSTER"
kubectl create namespace devflow --dry-run=client -o yaml | kubectl apply -f -

TEMP_VALUES="$(mktemp)"
trap 'rm -f "$TEMP_VALUES"' EXIT
cat > "$TEMP_VALUES" <<EOF
deploymentMode: production
dataRelease: ${DATA_RELEASE}
workloads: {}
aiData:
  enabled: false
networkPolicy:
  enabled: true
secrets:
  aws:
    enabled: true
    region: "${AWS_REGION}"
    remotePrefix: devflow/dev
    storeName: devflow-migration-secrets
    refreshInterval: 1h
dataMigration:
  enabled: true
  release: ${DATA_RELEASE}
  image: "${MIGRATION_IMAGE}"
  runId: ${RUN_ID}
  secretName: devflow-migration-db
  databaseCidr: "${DATABASE_CIDR}"
EOF

helm upgrade --install devflow-data-migration "$ROOT_DIR/helm/devflow-platform" \
  --namespace devflow \
  --values "$TEMP_VALUES" \
  --wait --wait-for-jobs --timeout 20m

JOB_NAME="devflow-data-${DATA_RELEASE//./-}-${RUN_ID}"
kubectl -n devflow logs "job/$JOB_NAME" --all-containers=true
printf 'Migration job %s completed for release %s. Confirm the schema release and capabilities before deploying applications.\n' \
  "$JOB_NAME" "$DATA_RELEASE"
