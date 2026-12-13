variable "name" { type = string }
variable "subnet_id" { type = string }
variable "repository_arns" { type = list(string) }
variable "eks_cluster_arn" { type = string }
variable "kms_key_arn" { type = string }
variable "instance_type" {
  type    = string
  default = "t3.medium"
}
variable "jenkins_version" { type = string }
variable "kubernetes_version" { type = string }
variable "web_bucket_arn" { type = string }
variable "cloudfront_distribution_arn" {
  type    = string
  default = ""
}
variable "tags" { type = map(string) }
