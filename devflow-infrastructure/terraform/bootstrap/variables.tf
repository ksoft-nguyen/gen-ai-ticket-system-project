variable "region" {
  type        = string
  description = "Approved region for the remote Terraform state bucket."
}
variable "state_bucket_name" {
  type        = string
  description = "Globally unique, private bucket name for Terraform state."
}
variable "state_kms_alias" {
  type    = string
  default = "alias/devflow/terraform-state"
}
variable "tags" {
  type    = map(string)
  default = { Project = "DevFlowAI", ManagedBy = "TerraformBootstrap" }
}
