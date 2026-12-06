variable "region" {
  type        = string
  description = "Approved AWS region; no resources are created in this baseline."
  default     = "ap-southeast-1"
}
variable "environment" {
  type        = string
  default     = "dev"
  description = "Environment identity"
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "Use dev, staging or prod."
  }
}
