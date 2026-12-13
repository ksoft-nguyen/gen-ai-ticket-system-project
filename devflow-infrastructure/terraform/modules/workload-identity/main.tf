locals {
  workloads = {
    "business-api" = {
      namespace = "devflow"
      service_account = "business-api"
      bucket = "evidence"
      prefix = "projects/*"
      access = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    }
    "ai-api" = {
      namespace = "devflow"
      service_account = "ai-api"
      bucket = "artifacts"
      prefix = "projects/*"
      access = ["s3:GetObject", "s3:PutObject"]
    }
    "ai-sdlc-worker" = {
      namespace = "devflow"
      service_account = "ai-sdlc-worker"
      bucket = "artifacts"
      prefix = "projects/*"
      access = ["s3:GetObject", "s3:PutObject"]
    }
    "ingestion-worker" = {
      namespace = "devflow"
      service_account = "ingestion-worker"
      bucket = "knowledge"
      prefix = "approved/*"
      access = ["s3:GetObject"]
    }
    "loki" = {
      namespace = "observability"
      service_account = "loki"
      bucket = "loki"
      prefix = "*"
      access = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
    }
    "tempo" = {
      namespace = "observability"
      service_account = "tempo"
      bucket = "tempo"
      prefix = "*"
      access = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
    }
  }
}

data "aws_iam_policy_document" "pod_identity_trust" {
  for_each = local.workloads
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [var.cluster_arn]
    }
  }
}

resource "aws_iam_role" "workload" {
  for_each           = local.workloads
  name               = "${var.cluster_name}-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.pod_identity_trust[each.key].json
  tags               = merge(var.tags, { Workload = each.key })
}

data "aws_iam_policy_document" "bucket_access" {
  for_each = local.workloads
  statement {
    sid       = "ListOnlyWorkloadBucket"
    effect    = "Allow"
    actions   = ["s3:ListBucket", "s3:GetBucketLocation", "s3:ListBucketMultipartUploads"]
    resources = [var.bucket_arns[each.value.bucket]]
    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = [each.value.prefix]
    }
  }
  statement {
    sid       = "AccessOnlyWorkloadObjects"
    effect    = "Allow"
    actions   = each.value.access
    resources = ["${var.bucket_arns[each.value.bucket]}/${each.value.prefix}"]
  }
  statement {
    sid       = "UseStorageKeyForS3"
    effect    = "Allow"
    actions   = ["kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey", "kms:DescribeKey"]
    resources = [var.kms_key_arn]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["s3.${var.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "bucket_access" {
  for_each = local.workloads
  name     = "${each.key}-private-object-access"
  role     = aws_iam_role.workload[each.key].id
  policy   = data.aws_iam_policy_document.bucket_access[each.key].json
}

resource "aws_eks_pod_identity_association" "workload" {
  for_each        = local.workloads
  cluster_name    = var.cluster_name
  namespace       = each.value.namespace
  service_account = each.value.service_account
  role_arn        = aws_iam_role.workload[each.key].arn
}

data "aws_iam_policy_document" "external_secrets_trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [var.cluster_arn]
    }
  }
}

resource "aws_iam_role" "external_secrets" {
  name               = "${var.cluster_name}-external-secrets"
  assume_role_policy = data.aws_iam_policy_document.external_secrets_trust.json
  tags               = merge(var.tags, { Workload = "external-secrets" })
}

resource "aws_iam_role_policy" "external_secrets" {
  name = "read-devflow-runtime-secrets"
  role = aws_iam_role.external_secrets.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:DescribeSecret", "secretsmanager:GetSecretValue"]
        Resource = var.secrets_manager_arn_prefix
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = var.kms_key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService" = "secretsmanager.${var.region}.amazonaws.com"
          }
        }
      }
    ]
  })
}

resource "aws_eks_pod_identity_association" "external_secrets" {
  cluster_name    = var.cluster_name
  namespace       = "external-secrets"
  service_account = "external-secrets"
  role_arn        = aws_iam_role.external_secrets.arn
}

resource "aws_iam_role" "load_balancer_controller" {
  name = "${var.cluster_name}-aws-load-balancer-controller"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Condition = { ArnEquals = { "aws:SourceArn" = var.cluster_arn } }
    }]
  })
  tags = merge(var.tags, { Workload = "aws-load-balancer-controller" })
}

resource "aws_iam_role_policy" "load_balancer_controller" {
  name = "manage-tagged-devflow-load-balancers"
  role = aws_iam_role.load_balancer_controller.id
  # Keep this policy synchronized with the pinned AWS Load Balancer Controller release.
  policy = file("${path.module}/aws-load-balancer-controller-iam-policy.json")
}

resource "aws_eks_pod_identity_association" "load_balancer_controller" {
  cluster_name    = var.cluster_name
  namespace       = "kube-system"
  service_account = "aws-load-balancer-controller"
  role_arn        = aws_iam_role.load_balancer_controller.arn
}

output "role_arns" {
  value = { for key, role in aws_iam_role.workload : key => role.arn }
}
output "external_secrets_role_arn" { value = aws_iam_role.external_secrets.arn }
output "load_balancer_controller_role_arn" { value = aws_iam_role.load_balancer_controller.arn }
