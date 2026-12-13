variable "name" { type = string }
variable "subnet_ids" { type = list(string) }
variable "eks_security_group_id" { type = string }
variable "kms_key_arn" { type = string }
variable "tags" { type = map(string) }
