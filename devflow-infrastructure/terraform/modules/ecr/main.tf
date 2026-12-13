locals {
  repository_names = toset([
    "web",
    "business-api",
    "workspace-worker",
    "workflow-worker",
    "ai-api",
    "ai-sdlc-worker",
    "ai-worker",
    "ingestion-worker",
    "jira-worker",
    "data-tools",
    "liquibase",
    "postgres-exporter",
    "chroma",
    "neo4j",
  ])
}

resource "aws_ecr_repository" "this" {
  for_each             = local.repository_names
  name                 = "${var.project}-${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = false
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration {
    encryption_type = "KMS"
    kms_key          = var.kms_key_arn
  }
  tags = merge(var.tags, { Name = "${var.project}-${each.key}" })
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the 30 most recent immutable release images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 30
      }
      action = { type = "expire" }
    }]
  })
}
