#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF_DIR="${TF_DIR:-$ROOT_DIR/terraform/environments/dev}"
AWS_REGION="${AWS_REGION:-ap-southeast-1}"
BUILD_DIR="${1:-$ROOT_DIR/../devflow-web/dist}"

for command in aws terraform jq; do
  command -v "$command" >/dev/null || { echo "Required command not found: $command" >&2; exit 1; }
done
if [[ ! -f "$BUILD_DIR/index.html" ]]; then
  echo "Frontend build not found at $BUILD_DIR/index.html. Build devflow-web first." >&2
  exit 1
fi

BUCKETS="$(terraform -chdir="$TF_DIR" output -json storage_bucket_names)"
EXPECTED_ACCOUNT_ID="$(terraform -chdir="$TF_DIR" output -raw aws_account_id)"
EXPECTED_REGION="$(terraform -chdir="$TF_DIR" output -raw aws_region)"
AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$AWS_ACCOUNT_ID" != "$EXPECTED_ACCOUNT_ID" || "$AWS_REGION" != "$EXPECTED_REGION" ]]; then
  echo "The active AWS account or region does not match the Terraform state." >&2
  exit 1
fi
WEB_BUCKET="$(jq -r '.web // empty' <<<"$BUCKETS")"
DISTRIBUTION_ID="$(terraform -chdir="$TF_DIR" output -raw cloudfront_distribution_id)"
if [[ -z "$WEB_BUCKET" || -z "$DISTRIBUTION_ID" ]]; then
  echo "Terraform outputs do not include the web bucket and CloudFront distribution. Apply the edge stage first." >&2
  exit 1
fi

aws sts get-caller-identity >/dev/null
aws s3 sync "$BUILD_DIR" "s3://$WEB_BUCKET" \
  --region "$AWS_REGION" \
  --exclude index.html \
  --cache-control 'public,max-age=31536000,immutable' \
  --no-progress
aws s3 cp "$BUILD_DIR/index.html" "s3://$WEB_BUCKET/index.html" \
  --region "$AWS_REGION" \
  --content-type 'text/html; charset=utf-8' \
  --cache-control 'no-cache,max-age=0,must-revalidate' \
  --no-progress
aws cloudfront create-invalidation \
  --distribution-id "$DISTRIBUTION_ID" \
  --paths '/*' \
  --output text
printf 'Published %s to private S3 bucket %s and invalidated CloudFront %s.\n' \
  "$BUILD_DIR" "$WEB_BUCKET" "$DISTRIBUTION_ID"
