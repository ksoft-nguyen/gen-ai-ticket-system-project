variable "project" { type = string }
variable "environment" { type = string }
variable "region" { type = string }
variable "tags" { type = map(string) }
variable "observability_retention_days" {
  type        = number
  default     = 90
  description = "Retention for versioned Loki and Tempo object data in DEV."
  validation {
    condition     = var.observability_retention_days >= 30
    error_message = "Observability retention must be at least 30 days."
  }
}
