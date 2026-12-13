variable "region" {
  type        = string
  description = "Approved AWS region for DevFlow resources."
  default     = "ap-southeast-1"
}
variable "environment" {
  type        = string
  default     = "dev"
  description = "Environment identity."
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "Use dev, staging or prod."
  }
}
variable "project" {
  type        = string
  default     = "devflow"
  description = "Lowercase resource-name prefix."
}
variable "owner" {
  type    = string
  default = "platform"
}
variable "cost_center" {
  type    = string
  default = "engineering"
}
variable "availability_zones" {
  type        = list(string)
  default     = []
  description = "Two approved AZs. Empty selects the first two available in the chosen region."
  validation {
    condition     = length(var.availability_zones) == 0 || (length(var.availability_zones) == 2 && length(distinct(var.availability_zones)) == 2)
    error_message = "Set zero or exactly two distinct availability zones."
  }
}
variable "application_vpc_cidr" {
  type    = string
  default = "10.0.0.0/16"
}
variable "data_vpc_cidr" {
  type    = string
  default = "10.1.0.0/16"
}
variable "single_nat_gateway" {
  type        = bool
  default     = true
  description = "A single NAT gateway lowers DEV cost; disable for per-AZ production egress."
}
variable "kubernetes_version" {
  type        = string
  description = "EKS Kubernetes minor version confirmed as supported in this region."
}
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
  type        = bool
  default     = false
  description = "Keep false when private administrators or CI runners can reach the cluster endpoint."
}
variable "cluster_public_access_cidrs" {
  type    = list(string)
  default = []
  validation {
    condition     = !var.cluster_public_access || (length(var.cluster_public_access_cidrs) > 0 && !contains(var.cluster_public_access_cidrs, "0.0.0.0/0"))
    error_message = "Public EKS API access requires explicit restricted CIDRs and rejects 0.0.0.0/0."
  }
}
variable "database_engine_version" {
  type        = string
  description = "Exact PostgreSQL 17 engine version available in the chosen region."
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
  description = "RabbitMQ 4.2+ engine version supported for the selected Amazon MQ instance type and region."
}
variable "mq_instance_type" {
  type    = string
  default = "mq.m7g.large"
}
variable "mq_deployment_mode" {
  type    = string
  default = "SINGLE_INSTANCE"
}
variable "mq_username" {
  type    = string
  default = "devflow_service"
}
variable "mq_password" {
  type        = string
  sensitive   = true
  description = "Supply from a secure environment/CI secret; this value is also stored in Terraform state."
}
variable "enable_jenkins" {
  type        = bool
  default     = true
  description = "Provision the private SSM-managed Jenkins EC2 host shown in the target diagram."
}
variable "jenkins_instance_type" {
  type    = string
  default = "t3.medium"
}
variable "jenkins_version" {
  type        = string
  default     = "2.580.3"
  description = "Pinned Jenkins LTS package version for the private EC2 controller."
}
variable "deployment_role_arn" {
  type        = string
  default     = ""
  description = "Optional IAM deploy role for namespace-scoped EKS access."
}
variable "hosted_zone_id" {
  type    = string
  default = ""
}
variable "frontend_domain" {
  type    = string
  default = ""
}
variable "origin_domain" {
  type    = string
  default = ""
}
variable "ai_origin_domain" {
  type        = string
  default     = ""
  description = "Private DNS name for HTTPS from Business Platform workers to the internal AI API ALB."
}
variable "alb_dns_name" {
  type    = string
  default = ""
}
variable "alb_zone_id" {
  type    = string
  default = ""
}
variable "ai_alb_dns_name" {
  type    = string
  default = ""
}
variable "ai_alb_zone_id" {
  type    = string
  default = ""
}
variable "origin_verify_header" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Secure 32+ character shared value; set outside committed tfvars. Stored in Terraform state and CloudFront configuration."
}
variable "enable_network_policies" {
  type    = bool
  default = true
}
variable "budget_alert_email" {
  type    = string
  default = ""
}
variable "monthly_budget_usd" {
  type    = number
  default = 250
  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "The monthly AWS cost budget must be greater than zero."
  }
}
