#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF_DIR="${TF_DIR:-$ROOT_DIR/terraform/environments/dev}"
AWS_REGION="${AWS_REGION:-ap-southeast-1}"

for command in aws kubectl terraform; do
  command -v "$command" >/dev/null || { echo "Required command not found: $command" >&2; exit 1; }
done
EKS_CLUSTER="${EKS_CLUSTER:-$(terraform -chdir="$TF_DIR" output -raw eks_cluster_name)}"
EXPECTED_ACCOUNT_ID="$(terraform -chdir="$TF_DIR" output -raw aws_account_id)"
EXPECTED_REGION="$(terraform -chdir="$TF_DIR" output -raw aws_region)"
AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$AWS_ACCOUNT_ID" != "$EXPECTED_ACCOUNT_ID" || "$AWS_REGION" != "$EXPECTED_REGION" ]]; then
  echo "The active AWS account or region does not match the Terraform state." >&2
  exit 1
fi
aws eks update-kubeconfig --region "$AWS_REGION" --name "$EKS_CLUSTER"
ALB_DNS_NAME="$(kubectl -n devflow get ingress devflow-business-api -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
if [[ -z "$ALB_DNS_NAME" ]]; then
  echo "The ALB ingress is not ready yet. Check kubectl -n devflow describe ingress devflow-business-api." >&2
  exit 1
fi
ALB_ZONE_ID="$(aws elbv2 describe-load-balancers --region "$AWS_REGION" \
  --query "LoadBalancers[?DNSName=='$ALB_DNS_NAME'].CanonicalHostedZoneId | [0]" --output text)"
if [[ -z "$ALB_ZONE_ID" || "$ALB_ZONE_ID" == "None" ]]; then
  echo "Could not find the ALB hosted zone for $ALB_DNS_NAME." >&2
  exit 1
fi
AI_ALB_DNS_NAME="$(kubectl -n devflow get ingress devflow-ai-api -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
if [[ -z "$AI_ALB_DNS_NAME" ]]; then
  echo "The private AI ALB ingress is not ready yet. Check kubectl -n devflow describe ingress devflow-ai-api." >&2
  exit 1
fi
AI_ALB_ZONE_ID="$(aws elbv2 describe-load-balancers --region "$AWS_REGION" \
  --query "LoadBalancers[?DNSName=='$AI_ALB_DNS_NAME'].CanonicalHostedZoneId | [0]" --output text)"
if [[ -z "$AI_ALB_ZONE_ID" || "$AI_ALB_ZONE_ID" == "None" ]]; then
  echo "Could not find the hosted zone for internal AI ALB $AI_ALB_DNS_NAME." >&2
  exit 1
fi
printf 'Set these values for the second Terraform apply:\n'
printf 'export TF_VAR_alb_dns_name=%q\n' "$ALB_DNS_NAME"
printf 'export TF_VAR_alb_zone_id=%q\n' "$ALB_ZONE_ID"
printf 'export TF_VAR_ai_alb_dns_name=%q\n' "$AI_ALB_DNS_NAME"
printf 'export TF_VAR_ai_alb_zone_id=%q\n' "$AI_ALB_ZONE_ID"
printf 'Then create and review a plan before applying:\n'
printf 'terraform -chdir=%q plan -out=devflow-edge.tfplan\n' "$TF_DIR"
printf 'terraform -chdir=%q apply devflow-edge.tfplan\n' "$TF_DIR"
