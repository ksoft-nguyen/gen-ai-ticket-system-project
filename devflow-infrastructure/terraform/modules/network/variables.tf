variable "name" { type = string }
variable "cluster_name" { type = string }
variable "region" { type = string }
variable "availability_zones" {
  type        = list(string)
  description = "Two approved AZ names in the selected region."
  validation {
    condition     = length(var.availability_zones) == 2 && length(distinct(var.availability_zones)) == 2
    error_message = "Exactly two distinct availability zones are required."
  }
}
variable "application_vpc_cidr" { type = string }
variable "data_vpc_cidr" { type = string }
variable "audit_bucket_arn" { type = string }
variable "single_nat_gateway" {
  type        = bool
  description = "Use one NAT gateway to reduce DEV cost; set false for one per AZ."
  default     = true
}
variable "tags" { type = map(string) }
