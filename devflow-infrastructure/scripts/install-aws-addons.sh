#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF_DIR="${TF_DIR:-$ROOT_DIR/terraform/environments/dev}"
AWS_REGION="${AWS_REGION:-ap-southeast-1}"

for command in aws helm kubectl terraform; do
  command -v "$command" >/dev/null || { echo "Required command not found: $command" >&2; exit 1; }
done

set -a
source "$ROOT_DIR/observability/helm/chart-versions.env"
set +a
EKS_CLUSTER="${EKS_CLUSTER:-$(terraform -chdir="$TF_DIR" output -raw eks_cluster_name)}"
EXPECTED_ACCOUNT_ID="$(terraform -chdir="$TF_DIR" output -raw aws_account_id)"
EXPECTED_REGION="$(terraform -chdir="$TF_DIR" output -raw aws_region)"
AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$AWS_ACCOUNT_ID" != "$EXPECTED_ACCOUNT_ID" || "$AWS_REGION" != "$EXPECTED_REGION" ]]; then
  echo "The active AWS account or region does not match the Terraform state." >&2
  exit 1
fi
VPC_ID="$(terraform -chdir="$TF_DIR" output -raw application_vpc_id)"
CLUSTER_STATUS="$(aws eks describe-cluster --region "$AWS_REGION" --name "$EKS_CLUSTER" --query 'cluster.status' --output text)"
if [[ "$CLUSTER_STATUS" != "ACTIVE" ]]; then
  echo "EKS cluster $EKS_CLUSTER is not ACTIVE (status: $CLUSTER_STATUS)." >&2
  exit 1
fi

aws eks update-kubeconfig --region "$AWS_REGION" --name "$EKS_CLUSTER"
CURRENT_ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$CURRENT_ACCOUNT" != "$AWS_ACCOUNT_ID" ]]; then
  echo "The AWS identity changed while preparing the EKS context; stopping." >&2
  exit 1
fi

kubectl create namespace devflow --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace observability --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace external-secrets --dry-run=client -o yaml | kubectl apply -f -

helm repo add external-secrets https://charts.external-secrets.io --force-update
helm repo add eks https://aws.github.io/eks-charts --force-update
helm repo add metrics-server https://kubernetes-sigs.github.io/metrics-server/ --force-update
helm repo update

helm upgrade --install external-secrets external-secrets/external-secrets \
  --namespace external-secrets \
  --version "$EXTERNAL_SECRETS_VERSION" \
  --set serviceAccount.create=true \
  --set serviceAccount.name=external-secrets \
  --wait --timeout 10m
kubectl wait --for=condition=Established crd/secretstores.external-secrets.io --timeout=2m
kubectl wait --for=condition=Established crd/externalsecrets.external-secrets.io --timeout=2m

helm upgrade --install aws-load-balancer-controller eks/aws-load-balancer-controller \
  --namespace kube-system \
  --version "$AWS_LOAD_BALANCER_CONTROLLER_VERSION" \
  --set clusterName="$EKS_CLUSTER" \
  --set region="$AWS_REGION" \
  --set vpcId="$VPC_ID" \
  --set serviceAccount.create=true \
  --set serviceAccount.name=aws-load-balancer-controller \
  --wait --timeout 10m

helm upgrade --install metrics-server metrics-server/metrics-server \
  --namespace kube-system \
  --version "$METRICS_SERVER_VERSION" \
  --values "$ROOT_DIR/observability/helm/metrics-server-values.yaml" \
  --wait --timeout 10m

kubectl rollout status deployment/external-secrets -n external-secrets --timeout=5m
kubectl rollout status deployment/aws-load-balancer-controller -n kube-system --timeout=5m
kubectl rollout status deployment/metrics-server -n kube-system --timeout=5m
kubectl wait --for=condition=Available apiservice/v1beta1.metrics.k8s.io --timeout=5m
printf 'AWS add-ons installed in account %s, region %s, cluster %s.\n' "$AWS_ACCOUNT_ID" "$AWS_REGION" "$EKS_CLUSTER"
