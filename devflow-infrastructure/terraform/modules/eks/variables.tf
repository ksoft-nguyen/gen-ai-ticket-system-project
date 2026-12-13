variable "cluster_name" { type = string }
variable "kubernetes_version" {
  type        = string
  description = "EKS minor version checked against AWS supported versions before apply."
}
variable "subnet_ids" { type = list(string) }
variable "kms_key_arn" { type = string }
variable "node_instance_types" {
  type    = list(string)
  default = ["m7i.large"]
}
variable "node_min_size" {
  type    = number
  default = 2
}
variable "node_desired_size" {
  type    = number
  default = 2
}
variable "node_max_size" {
  type    = number
  default = 4
}
variable "cluster_public_access" {
  type    = bool
  default = false
}
variable "cluster_public_access_cidrs" {
  type    = list(string)
  default = []
}
variable "enable_network_policies" {
  type    = bool
  default = true
}
variable "tags" { type = map(string) }
