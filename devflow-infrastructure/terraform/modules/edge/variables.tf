terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.us_east_1]
    }
  }
}

variable "name" { type = string }
variable "region" { type = string }
variable "application_vpc_id" { type = string }
variable "application_vpc_cidr" { type = string }
variable "eks_security_group_id" { type = string }
variable "web_bucket_name" { type = string }
variable "web_bucket_regional_domain_name" { type = string }
variable "web_bucket_arn" { type = string }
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
  type    = string
  default = ""
}
variable "alb_dns_name" {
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
variable "alb_zone_id" {
  type    = string
  default = ""
}
variable "origin_verify_header" {
  type      = string
  sensitive = true
  default   = ""
  validation {
    condition     = var.origin_verify_header == "" || length(var.origin_verify_header) >= 32
    error_message = "The CloudFront origin verification value must be at least 32 characters."
  }
}
variable "tags" { type = map(string) }
