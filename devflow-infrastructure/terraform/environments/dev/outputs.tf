output "aws_region" { value = var.region }
output "aws_account_id" { value = data.aws_caller_identity.current.account_id }
output "application_vpc_id" { value = module.network.application_vpc_id }
output "data_vpc_id" { value = module.network.data_vpc_id }
output "vpc_peering_id" { value = module.network.vpc_peering_id }
output "eks_cluster_name" { value = module.eks.cluster_name }
output "eks_cluster_endpoint" { value = module.eks.cluster_endpoint }
output "eks_cluster_security_group_id" { value = module.eks.cluster_security_group_id }
output "ecr_repository_urls" { value = module.ecr.repository_urls }
output "storage_bucket_names" { value = module.storage.bucket_names }
output "storage_kms_key_arn" { value = module.storage.kms_key_arn }
output "storage_kms_key_id" { value = module.storage.kms_key_id }
output "application_vpc_cidr" { value = module.network.application_vpc_cidr }
output "data_vpc_cidr" { value = module.network.data_vpc_cidr }
output "postgres_endpoint" { value = module.data_services.database_endpoint }
output "postgres_master_secret_arn" { value = module.data_services.database_master_secret_arn }
output "rabbitmq_endpoints" { value = module.data_services.broker_endpoints }
output "rabbitmq_connection_secret_arn" { value = module.data_services.broker_connection_secret_arn }
output "efs_file_system_id" { value = module.efs.file_system_id }
output "alb_security_group_id" { value = module.edge.alb_security_group_id }
output "ai_internal_alb_security_group_id" { value = module.edge.ai_internal_alb_security_group_id }
output "alb_origin_certificate_arn" { value = module.edge.origin_certificate_arn }
output "ai_origin_certificate_arn" { value = module.edge.ai_origin_certificate_arn }
output "alb_origin_waf_arn" { value = module.edge.origin_waf_arn }
output "api_origin_domain" { value = var.origin_domain }
output "ai_origin_domain" { value = module.edge.ai_origin_domain }
output "frontend_domain" { value = var.frontend_domain }
output "cloudfront_distribution_id" { value = module.edge.cloudfront_distribution_id }
output "cloudfront_distribution_arn" { value = module.edge.cloudfront_distribution_arn }
output "cloudfront_domain_name" { value = module.edge.cloudfront_domain_name }
output "jenkins_instance_id" {
  value = var.enable_jenkins ? module.jenkins[0].instance_id : null
}
output "jenkins_private_ip" {
  value = var.enable_jenkins ? module.jenkins[0].private_ip : null
}
