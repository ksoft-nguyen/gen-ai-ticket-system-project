data "aws_ssm_parameter" "amazon_linux" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

data "aws_iam_policy_document" "assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "this" {
  name               = "${var.name}-jenkins"
  assume_role_policy = data.aws_iam_policy_document.assume_role.json
  tags               = var.tags
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.this.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "release" {
  statement {
    sid       = "EcrAuthorization"
    effect    = "Allow"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid    = "PushReleaseImages"
    effect = "Allow"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:CompleteLayerUpload",
      "ecr:DescribeImages",
      "ecr:DescribeRepositories",
      "ecr:InitiateLayerUpload",
      "ecr:PutImage",
      "ecr:UploadLayerPart",
    ]
    resources = var.repository_arns
  }
  statement {
    sid       = "DiscoverDeploymentCluster"
    effect    = "Allow"
    actions   = ["eks:DescribeCluster"]
    resources = [var.eks_cluster_arn]
  }
}

resource "aws_iam_role_policy" "release" {
  name   = "${var.name}-release-access"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.release.json
}

data "aws_iam_policy_document" "frontend_release" {
  statement {
    sid    = "PublishStaticFrontend"
    effect = "Allow"
    actions = [
      "s3:AbortMultipartUpload",
      "s3:DeleteObject",
      "s3:GetBucketLocation",
      "s3:GetObject",
      "s3:ListBucket",
      "s3:PutObject",
    ]
    resources = [var.web_bucket_arn, "${var.web_bucket_arn}/*"]
  }
  dynamic "statement" {
    for_each = var.cloudfront_distribution_arn == "" ? [] : [var.cloudfront_distribution_arn]
    content {
      sid       = "InvalidatePublishedFrontend"
      effect    = "Allow"
      actions   = ["cloudfront:CreateInvalidation"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "frontend_release" {
  name   = "${var.name}-publish-static-frontend"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.frontend_release.json
}

resource "aws_iam_instance_profile" "this" {
  name = "${var.name}-jenkins"
  role = aws_iam_role.this.name
  tags = var.tags
}

resource "aws_security_group" "this" {
  name        = "${var.name}-jenkins"
  description = "Private SSM-only Jenkins host; no inbound listeners"
  vpc_id      = data.aws_subnet.this.vpc_id
  egress {
    description = "HTTPS to private AWS endpoints and approved package/SCM services"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = merge(var.tags, { Name = "${var.name}-jenkins" })
}

data "aws_subnet" "this" { id = var.subnet_id }

resource "aws_instance" "this" {
  ami                         = data.aws_ssm_parameter.amazon_linux.value
  instance_type               = var.instance_type
  subnet_id                   = var.subnet_id
  vpc_security_group_ids      = [aws_security_group.this.id]
  iam_instance_profile        = aws_iam_instance_profile.this.name
  associate_public_ip_address = false
  monitoring                  = true
  ebs_optimized               = true
  user_data                   = templatefile("${path.module}/user-data.sh.tftpl", {
    jenkins_version    = var.jenkins_version
    kubernetes_version = var.kubernetes_version
  })
  user_data_replace_on_change = true
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }
  root_block_device {
    encrypted             = true
    kms_key_id            = var.kms_key_arn
    volume_type           = "gp3"
    volume_size           = 80
    delete_on_termination = false
  }
  tags = merge(var.tags, { Name = "${var.name}-jenkins", ManagedBy = "Terraform+Ansible" })
  depends_on = [aws_iam_role_policy_attachment.ssm]
}
