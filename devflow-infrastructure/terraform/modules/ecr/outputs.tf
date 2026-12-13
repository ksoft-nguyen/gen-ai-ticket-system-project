output "repository_urls" {
  value = { for key, repository in aws_ecr_repository.this : key => repository.repository_url }
}
output "repository_arns" {
  value = { for key, repository in aws_ecr_repository.this : key => repository.arn }
}
