variable "cluster_name" { type = string }
variable "cluster_arn" { type = string }
variable "application_vpc_id" { type = string }
variable "region" { type = string }
variable "bucket_arns" { type = map(string) }
variable "kms_key_arn" { type = string }
variable "secrets_manager_arn_prefix" { type = string }
variable "tags" { type = map(string) }
