data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "api_alb" {
  name        = "${var.name}-api-alb"
  description = "HTTPS origin traffic from CloudFront only"
  vpc_id      = var.application_vpc_id
  ingress {
    description     = "CloudFront origin-facing HTTPS"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront.id]
  }
  egress {
    description = "NestJS API targets"
    from_port   = 4000
    to_port     = 4000
    protocol    = "tcp"
    cidr_blocks = [var.application_vpc_cidr]
  }
  tags = merge(var.tags, { Name = "${var.name}-api-alb" })
}

resource "aws_security_group" "ai_internal_alb" {
  count       = var.ai_origin_domain == "" ? 0 : 1
  name        = "${var.name}-ai-internal-alb"
  description = "Private HTTPS access to the AI API from EKS nodes only"
  vpc_id      = var.application_vpc_id
  ingress {
    description     = "HTTPS from EKS workload nodes"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [var.eks_security_group_id]
  }
  egress {
    description = "AI API targets"
    from_port   = 8000
    to_port     = 8000
    protocol    = "tcp"
    cidr_blocks = [var.application_vpc_cidr]
  }
  tags = merge(var.tags, { Name = "${var.name}-ai-internal-alb" })
}

resource "aws_acm_certificate" "origin" {
  count             = var.origin_domain == "" ? 0 : 1
  domain_name       = var.origin_domain
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
  tags = merge(var.tags, { Name = "${var.name}-api-origin" })
}

resource "aws_route53_record" "origin_validation" {
  for_each = var.origin_domain == "" ? {} : {
    for option in aws_acm_certificate.origin[0].domain_validation_options : option.domain_name => {
      name   = option.resource_record_name
      record = option.resource_record_value
      type   = option.resource_record_type
    }
  }
  zone_id         = var.hosted_zone_id
  name            = each.value.name
  records         = [each.value.record]
  type            = each.value.type
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "origin" {
  count                   = var.origin_domain == "" ? 0 : 1
  certificate_arn          = aws_acm_certificate.origin[0].arn
  validation_record_fqdns = [for record in aws_route53_record.origin_validation : record.fqdn]
}

resource "aws_acm_certificate" "ai_origin" {
  count             = var.ai_origin_domain == "" ? 0 : 1
  domain_name       = var.ai_origin_domain
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
  tags = merge(var.tags, { Name = "${var.name}-ai-internal-origin" })
}

resource "aws_route53_record" "ai_origin_validation" {
  for_each = var.ai_origin_domain == "" ? {} : {
    for option in aws_acm_certificate.ai_origin[0].domain_validation_options : option.domain_name => {
      name   = option.resource_record_name
      record = option.resource_record_value
      type   = option.resource_record_type
    }
  }
  zone_id         = var.hosted_zone_id
  name            = each.value.name
  records         = [each.value.record]
  type            = each.value.type
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "ai_origin" {
  count                   = var.ai_origin_domain == "" ? 0 : 1
  certificate_arn          = aws_acm_certificate.ai_origin[0].arn
  validation_record_fqdns = [for record in aws_route53_record.ai_origin_validation : record.fqdn]
}

resource "aws_wafv2_web_acl" "api_origin" {
  count       = var.origin_domain == "" ? 0 : 1
  name        = "${var.name}-api-origin"
  description = "Reject direct calls to the ALB that do not come through the configured CloudFront distribution"
  scope       = "REGIONAL"
  default_action { allow {} }
  rule {
    name     = "require-cloudfront-origin-header"
    priority = 0
    action { block {} }
    statement {
      not_statement {
        statement {
          byte_match_statement {
            search_string         = var.origin_verify_header
            positional_constraint = "EXACTLY"
            field_to_match { single_header { name = "x-origin-verify" } }
            text_transformation {
              priority = 0
              type     = "NONE"
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-origin-header"
      sampled_requests_enabled   = false
    }
  }
  rule {
    name     = "aws-managed-common-rules"
    priority = 10
    override_action { none {} }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-common-rules"
      sampled_requests_enabled   = false
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${var.name}-api-origin"
    sampled_requests_enabled   = false
  }
  tags = var.tags
}

resource "aws_route53_record" "origin" {
  count   = var.origin_domain == "" || var.alb_dns_name == "" || var.alb_zone_id == "" ? 0 : 1
  zone_id = var.hosted_zone_id
  name    = var.origin_domain
  type    = "A"
  alias {
    name                   = var.alb_dns_name
    zone_id                = var.alb_zone_id
    evaluate_target_health = true
  }
}

resource "aws_route53_zone" "ai_internal" {
  count   = var.ai_origin_domain == "" ? 0 : 1
  name    = var.ai_origin_domain
  comment = "VPC-only DNS for the private DevFlow AI API endpoint"
  vpc { vpc_id = var.application_vpc_id }
  tags = merge(var.tags, { Name = "${var.name}-ai-internal-dns" })
}

resource "aws_route53_record" "ai_internal" {
  count   = var.ai_origin_domain == "" || var.ai_alb_dns_name == "" || var.ai_alb_zone_id == "" ? 0 : 1
  zone_id = aws_route53_zone.ai_internal[0].zone_id
  name    = var.ai_origin_domain
  type    = "A"
  alias {
    name                   = var.ai_alb_dns_name
    zone_id                = var.ai_alb_zone_id
    evaluate_target_health = true
  }
}

resource "aws_acm_certificate" "viewer" {
  count             = var.frontend_domain == "" ? 0 : 1
  provider          = aws.us_east_1
  domain_name       = var.frontend_domain
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
  tags = merge(var.tags, { Name = "${var.name}-cloudfront-viewer" })
}

resource "aws_route53_record" "viewer_validation" {
  provider = aws.us_east_1
  for_each = var.frontend_domain == "" ? {} : {
    for option in aws_acm_certificate.viewer[0].domain_validation_options : option.domain_name => {
      name   = option.resource_record_name
      record = option.resource_record_value
      type   = option.resource_record_type
    }
  }
  zone_id         = var.hosted_zone_id
  name            = each.value.name
  records         = [each.value.record]
  type            = each.value.type
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "viewer" {
  count                   = var.frontend_domain == "" ? 0 : 1
  provider                = aws.us_east_1
  certificate_arn          = aws_acm_certificate.viewer[0].arn
  validation_record_fqdns = [for record in aws_route53_record.viewer_validation : record.fqdn]
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "${var.name}-web-oac"
  description                       = "Private S3 frontend origin"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_function" "spa_fallback" {
  name    = "${var.name}-spa-fallback"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = file("${path.module}/spa-fallback.js")
  comment = "Serve the React SPA entry point for browser routes only."
}

data "aws_cloudfront_cache_policy" "static" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "api" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "api" {
  name = "Managed-AllViewerExceptHostHeader"
}

resource "aws_wafv2_web_acl" "cloudfront" {
  count       = var.frontend_domain == "" ? 0 : 1
  provider    = aws.us_east_1
  name        = "${var.name}-cloudfront"
  description = "CloudFront managed protections and edge rate limit"
  scope       = "CLOUDFRONT"
  default_action { allow {} }
  rule {
    name     = "rate-limit-by-ip"
    priority = 0
    action { block {} }
    statement {
      rate_based_statement {
        limit              = 2000
        aggregate_key_type = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-edge-rate-limit"
      sampled_requests_enabled   = false
    }
  }
  rule {
    name     = "aws-managed-common-rules"
    priority = 10
    override_action { none {} }
    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-edge-common-rules"
      sampled_requests_enabled   = false
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${var.name}-cloudfront"
    sampled_requests_enabled   = false
  }
  tags = var.tags
}

resource "aws_cloudfront_distribution" "this" {
  count = var.frontend_domain == "" || var.origin_domain == "" || var.alb_dns_name == "" ? 0 : 1
  enabled             = true
  comment             = "${var.name} web and uncached API delivery"
  aliases             = [var.frontend_domain]
  default_root_object = "index.html"
  price_class         = "PriceClass_100"
  web_acl_id          = aws_wafv2_web_acl.cloudfront[0].arn

  origin {
    domain_name              = var.web_bucket_regional_domain_name
    origin_id                = "web-s3"
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }
  origin {
    domain_name = var.origin_domain
    origin_id   = "business-api-alb"
    custom_origin_config {
      http_port                = 80
      https_port               = 443
      origin_protocol_policy   = "https-only"
      origin_ssl_protocols     = ["TLSv1.2"]
      origin_read_timeout      = 60
      origin_keepalive_timeout = 60
    }
    custom_header {
      name  = "X-Origin-Verify"
      value = var.origin_verify_header
    }
  }
  default_cache_behavior {
    target_origin_id       = "web-s3"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.static.id
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa_fallback.arn
    }
  }
  ordered_cache_behavior {
    path_pattern           = "/api/*"
    target_origin_id       = "business-api-alb"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.api.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.api.id
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.viewer[0].certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  tags = var.tags
}

resource "aws_s3_bucket_policy" "web_origin" {
  bucket = var.web_bucket_name
  policy = data.aws_iam_policy_document.web_origin.json
}

data "aws_iam_policy_document" "web_origin" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [var.web_bucket_arn, "${var.web_bucket_arn}/*"]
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
  dynamic "statement" {
    for_each = length(aws_cloudfront_distribution.this) == 0 ? [] : [aws_cloudfront_distribution.this[0].arn]
    content {
      sid       = "AllowOnlyThisCloudFrontDistribution"
      effect    = "Allow"
      actions   = ["s3:GetObject"]
      resources = ["${var.web_bucket_arn}/*"]
      principals {
        type        = "Service"
        identifiers = ["cloudfront.amazonaws.com"]
      }
      condition {
        test     = "StringEquals"
        variable = "AWS:SourceArn"
        values   = [statement.value]
      }
    }
  }
}

resource "aws_route53_record" "frontend" {
  count   = length(aws_cloudfront_distribution.this)
  zone_id = var.hosted_zone_id
  name    = var.frontend_domain
  type    = "A"
  alias {
    name                   = aws_cloudfront_distribution.this[0].domain_name
    zone_id                = aws_cloudfront_distribution.this[0].hosted_zone_id
    evaluate_target_health = false
  }
}
