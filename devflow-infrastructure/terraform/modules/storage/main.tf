data "aws_caller_identity" "current" {}

locals {
  bucket_names = toset(["web", "artifacts", "evidence", "knowledge", "audit", "loki", "tempo"])
  bucket_prefix = lower("${var.project}-${var.environment}-${data.aws_caller_identity.current.account_id}-${var.region}")
  bucket_name_by_key = {
    for key in local.bucket_names : key => "${local.bucket_prefix}-${key}"
  }
}

resource "aws_kms_key" "storage" {
  description             = "DevFlow ${var.environment} private storage encryption"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy                  = data.aws_iam_policy_document.storage_key.json
  tags                    = merge(var.tags, { Name = "${var.project}-${var.environment}-storage" })
}

data "aws_iam_policy_document" "storage_key" {
  statement {
    sid       = "AccountAdministration"
    effect    = "Allow"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }
  statement {
    sid       = "CloudTrailEncryption"
    effect    = "Allow"
    actions   = ["kms:GenerateDataKey*", "kms:DescribeKey"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = ["arn:aws:cloudtrail:${var.region}:${data.aws_caller_identity.current.account_id}:trail/${var.project}-${var.environment}"]
    }
  }
  statement {
    sid       = "IntegratedAwsServices"
    effect    = "Allow"
    actions   = ["kms:Decrypt", "kms:DescribeKey", "kms:Encrypt", "kms:GenerateDataKey*", "kms:ReEncrypt*"]
    resources = ["*"]
    principals {
      type = "Service"
      identifiers = [
        "ec2.amazonaws.com",
        "ecr.amazonaws.com",
        "eks.amazonaws.com",
        "elasticfilesystem.amazonaws.com",
        "secretsmanager.amazonaws.com",
        "rds.amazonaws.com",
      ]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
  statement {
    sid       = "IntegratedAwsServiceGrants"
    effect    = "Allow"
    actions   = ["kms:CreateGrant", "kms:ListGrants", "kms:RevokeGrant"]
    resources = ["*"]
    principals {
      type = "Service"
      identifiers = [
        "ec2.amazonaws.com",
        "ecr.amazonaws.com",
        "eks.amazonaws.com",
        "elasticfilesystem.amazonaws.com",
        "secretsmanager.amazonaws.com",
        "rds.amazonaws.com",
      ]
    }
    condition {
      test     = "Bool"
      variable = "kms:GrantIsForAWSResource"
      values   = ["true"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_kms_alias" "storage" {
  name          = "alias/${var.project}/${var.environment}/storage"
  target_key_id = aws_kms_key.storage.key_id
}

resource "aws_s3_bucket" "this" {
  for_each      = local.bucket_names
  bucket        = local.bucket_name_by_key[each.key]
  force_destroy = false
  tags          = merge(var.tags, { Name = local.bucket_name_by_key[each.key], DataClass = each.key })
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each                = aws_s3_bucket.this
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_versioning" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = contains(["web", "audit"], each.key) ? "AES256" : "aws:kms"
      kms_master_key_id = contains(["web", "audit"], each.key) ? null : aws_kms_key.storage.arn
    }
    bucket_key_enabled = !contains(["web", "audit"], each.key)
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "observability" {
  for_each = { for key, bucket in aws_s3_bucket.this : key => bucket if contains(["loki", "tempo"], key) }
  bucket   = each.value.id
  rule {
    id     = "expire-observability-objects"
    status = "Enabled"
    filter {}
    expiration { days = var.observability_retention_days }
    noncurrent_version_expiration { noncurrent_days = var.observability_retention_days }
  }
}

data "aws_iam_policy_document" "tls_only" {
  for_each = { for key, bucket in aws_s3_bucket.this : key => bucket if !contains(["web", "audit"], key) }
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [each.value.arn, "${each.value.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "tls_only" {
  for_each = { for key, bucket in aws_s3_bucket.this : key => bucket if !contains(["web", "audit"], key) }
  bucket   = each.value.id
  policy   = data.aws_iam_policy_document.tls_only[each.key].json
}

data "aws_iam_policy_document" "audit" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.this["audit"].arn, "${aws_s3_bucket.this["audit"].arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
  statement {
    sid       = "CloudTrailBucketAcl"
    effect    = "Allow"
    actions   = ["s3:GetBucketAcl", "s3:ListBucket"]
    resources = [aws_s3_bucket.this["audit"].arn]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = ["arn:aws:cloudtrail:${var.region}:${data.aws_caller_identity.current.account_id}:trail/${var.project}-${var.environment}"]
    }
  }
  statement {
    sid       = "CloudTrailWrite"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.this["audit"].arn}/AWSLogs/${data.aws_caller_identity.current.account_id}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = ["arn:aws:cloudtrail:${var.region}:${data.aws_caller_identity.current.account_id}:trail/${var.project}-${var.environment}"]
    }
  }
  statement {
    sid       = "VpcFlowLogBucketAcl"
    effect    = "Allow"
    actions   = ["s3:GetBucketAcl", "s3:ListBucket"]
    resources = [aws_s3_bucket.this["audit"].arn]
    principals {
      type        = "Service"
      identifiers = ["delivery.logs.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
  statement {
    sid       = "VpcFlowLogWrite"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.this["audit"].arn}/vpc-flow-logs/AWSLogs/${data.aws_caller_identity.current.account_id}/*"]
    principals {
      type        = "Service"
      identifiers = ["delivery.logs.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_s3_bucket_policy" "audit" {
  bucket = aws_s3_bucket.this["audit"].id
  policy = data.aws_iam_policy_document.audit.json
}
