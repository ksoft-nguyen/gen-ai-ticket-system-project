#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF_DIR="${TF_DIR:-$ROOT_DIR/terraform/environments/dev}"
AWS_REGION="${AWS_REGION:-ap-southeast-1}"

for command in aws helm kubectl terraform envsubst; do
  command -v "$command" >/dev/null || { echo "Required command not found: $command" >&2; exit 1; }
done
AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
EXPECTED_ACCOUNT_ID="$(terraform -chdir="$TF_DIR" output -raw aws_account_id)"
EXPECTED_REGION="$(terraform -chdir="$TF_DIR" output -raw aws_region)"
if [[ "$AWS_ACCOUNT_ID" != "$EXPECTED_ACCOUNT_ID" || "$AWS_REGION" != "$EXPECTED_REGION" ]]; then
  echo "The active AWS account or region does not match the Terraform state." >&2
  exit 1
fi
EKS_CLUSTER="${EKS_CLUSTER:-$(terraform -chdir="$TF_DIR" output -raw eks_cluster_name)}"
API_ORIGIN_HOST="$(terraform -chdir="$TF_DIR" output -raw api_origin_domain)"
API_CERTIFICATE_ARN="$(terraform -chdir="$TF_DIR" output -raw alb_origin_certificate_arn)"
API_WAF_ARN="$(terraform -chdir="$TF_DIR" output -raw alb_origin_waf_arn)"
ALB_SECURITY_GROUP_ID="$(terraform -chdir="$TF_DIR" output -raw alb_security_group_id)"
AI_ORIGIN_HOST="$(terraform -chdir="$TF_DIR" output -raw ai_origin_domain)"
AI_CERTIFICATE_ARN="$(terraform -chdir="$TF_DIR" output -raw ai_origin_certificate_arn)"
AI_ALB_SECURITY_GROUP_ID="$(terraform -chdir="$TF_DIR" output -raw ai_internal_alb_security_group_id)"

for value_name in API_ORIGIN_HOST API_CERTIFICATE_ARN API_WAF_ARN ALB_SECURITY_GROUP_ID AI_ORIGIN_HOST AI_CERTIFICATE_ARN AI_ALB_SECURITY_GROUP_ID; do
  if [[ -z "${!value_name}" ]]; then
    echo "Terraform output $value_name is empty. Set origin_domain and ai_origin_domain, then apply the regional ACM/WAF stage first." >&2
    exit 1
  fi
done

TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT
export AWS_ACCOUNT_ID AWS_REGION

envsubst '${AWS_ACCOUNT_ID} ${AWS_REGION} ${AI_ORIGIN_HOST}' \
  < "$ROOT_DIR/helm/devflow-platform/values-aws.yaml" \
  > "$TEMP_DIR/values-aws.yaml"
if grep -q 'REPLACE_WITH_VERIFIED_DIGEST' "$TEMP_DIR/values-aws.yaml"; then
  echo "Replace every enabled workload image digest with a verified ECR digest in values-aws.yaml first." >&2
  exit 1
fi

aws eks update-kubeconfig --region "$AWS_REGION" --name "$EKS_CLUSTER"
kubectl create namespace devflow --dry-run=client -o yaml | kubectl apply -f -
helm upgrade --install devflow "$ROOT_DIR/helm/devflow-platform" \
  --namespace devflow \
  --values "$TEMP_DIR/values-aws.yaml" \
  --set ingress.enabled=true \
  --set-string ingress.hostname="$API_ORIGIN_HOST" \
  --set-string ingress.certificateArn="$API_CERTIFICATE_ARN" \
  --set-string ingress.securityGroupId="$ALB_SECURITY_GROUP_ID" \
  --set-string ingress.wafAclArn="$API_WAF_ARN" \
  --set ingress.aiEnabled=true \
  --set-string ingress.aiHostname="$AI_ORIGIN_HOST" \
  --set-string ingress.aiCertificateArn="$AI_CERTIFICATE_ARN" \
  --set-string ingress.aiSecurityGroupId="$AI_ALB_SECURITY_GROUP_ID" \
  --wait --timeout 20m

kubectl -n devflow wait --for=condition=Ready externalsecret --all --timeout=5m
printf 'DevFlow workloads installed. Use scripts/capture-cloudfront-origin.sh after both ALB ingresses have DNS names.\n'
