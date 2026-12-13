variable "name" { type = string }
variable "environment" { type = string }
variable "subnet_ids" { type = list(string) }
variable "eks_security_group_id" { type = string }
variable "kms_key_arn" { type = string }
variable "database_engine_version" {
  type        = string
  description = "Exact PostgreSQL 17 minor version confirmed for the selected region."
}
variable "database_instance_class" {
  type    = string
  default = "db.t4g.medium"
}
variable "database_multi_az" {
  type    = bool
  default = false
}
variable "database_deletion_protection" {
  type    = bool
  default = true
}
variable "mq_engine_version" {
  type        = string
  description = "Exact RabbitMQ 4.2+ version confirmed for the selected region and instance type."
}
variable "mq_instance_type" {
  type    = string
  default = "mq.m7g.large"
}
variable "mq_deployment_mode" {
  type    = string
  default = "SINGLE_INSTANCE"
  validation {
    condition     = contains(["SINGLE_INSTANCE", "ACTIVE_STANDBY_MULTI_AZ"], var.mq_deployment_mode)
    error_message = "Use SINGLE_INSTANCE for approved DEV or ACTIVE_STANDBY_MULTI_AZ for HA."
  }
}
variable "mq_username" { type = string }
variable "mq_password" {
  type        = string
  sensitive   = true
  description = "Supply from the approved secret workflow; Terraform state will also contain this broker credential."
  validation {
    condition     = length(var.mq_password) >= 16
    error_message = "Amazon MQ credentials must be at least 16 characters."
  }
}
variable "tags" { type = map(string) }
