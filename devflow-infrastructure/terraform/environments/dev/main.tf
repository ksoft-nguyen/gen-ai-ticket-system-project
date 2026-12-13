data "aws_availability_zones" "available" {
  state = "available"
}

data "aws_caller_identity" "current" {}

locals {
  name = "${var.project}-${var.environment}"
  tags = {
    Project           = "DevFlowAI"
    Environment       = var.environment
    Owner             = var.owner
    CostCenter        = var.cost_center
    ManagedBy         = "Terraform"
    DataClassification = "internal"
  }
  availability_zones = length(var.availability_zones) == 0 ? slice(data.aws_availability_zones.available.names, 0, 2) : var.availability_zones
  deployment_roles = merge(
    var.deployment_role_arn == "" ? {} : { deployer = var.deployment_role_arn },
    var.enable_jenkins ? { jenkins = module.jenkins[0].role_arn } : {},
  )
}

module "network" {
  source              = "../../modules/network"
  name                = local.name
  cluster_name        = local.name
  region              = var.region
  availability_zones  = local.availability_zones
  application_vpc_cidr = var.application_vpc_cidr
  data_vpc_cidr       = var.data_vpc_cidr
  single_nat_gateway  = var.single_nat_gateway
  audit_bucket_arn    = module.storage.bucket_arns["audit"]
  tags                = local.tags
}

module "storage" {
  source      = "../../modules/storage"
  project     = var.project
  environment = var.environment
  region      = var.region
  tags        = local.tags
}

module "ecr" {
  source      = "../../modules/ecr"
  project     = var.project
  kms_key_arn = module.storage.kms_key_arn
  tags        = local.tags
}

module "eks" {
  source                     = "../../modules/eks"
  cluster_name               = local.name
  kubernetes_version         = var.kubernetes_version
  subnet_ids                 = module.network.application_private_subnet_ids
  kms_key_arn                = module.storage.kms_key_arn
  node_instance_types        = var.node_instance_types
  node_min_size              = var.node_min_size
  node_desired_size          = var.node_desired_size
  node_max_size              = var.node_max_size
  cluster_public_access      = var.cluster_public_access
  cluster_public_access_cidrs = var.cluster_public_access_cidrs
  enable_network_policies     = var.enable_network_policies
  tags                       = local.tags
}

module "data_services" {
  source                       = "../../modules/data-services"
  name                         = var.project
  environment                  = var.environment
  subnet_ids                   = module.network.data_private_subnet_ids
  eks_security_group_id        = module.eks.cluster_security_group_id
  kms_key_arn                  = module.storage.kms_key_arn
  database_engine_version      = var.database_engine_version
  database_instance_class      = var.database_instance_class
  database_multi_az             = var.database_multi_az
  database_deletion_protection = var.database_deletion_protection
  mq_engine_version             = var.mq_engine_version
  mq_instance_type              = var.mq_instance_type
  mq_deployment_mode             = var.mq_deployment_mode
  mq_username                   = var.mq_username
  mq_password                   = var.mq_password
  tags                          = local.tags
}

module "efs" {
  source                 = "../../modules/efs"
  name                   = "${local.name}-shared"
  subnet_ids             = module.network.application_private_subnet_ids
  eks_security_group_id  = module.eks.cluster_security_group_id
  kms_key_arn            = module.storage.kms_key_arn
  tags                   = local.tags
}

module "edge" {
  source                                = "../../modules/edge"
  providers = {
    aws          = aws
    aws.us_east_1 = aws.us_east_1
  }
  name                                  = local.name
  region                                = var.region
  application_vpc_id                    = module.network.application_vpc_id
  application_vpc_cidr                  = module.network.application_vpc_cidr
  eks_security_group_id                 = module.eks.cluster_security_group_id
  web_bucket_name                       = module.storage.bucket_names["web"]
  web_bucket_regional_domain_name       = "${module.storage.bucket_names["web"]}.s3.${var.region}.amazonaws.com"
  web_bucket_arn                        = module.storage.bucket_arns["web"]
  hosted_zone_id                        = var.hosted_zone_id
  frontend_domain                       = var.frontend_domain
  origin_domain                         = var.origin_domain
  ai_origin_domain                      = var.ai_origin_domain
  alb_dns_name                          = var.alb_dns_name
  alb_zone_id                           = var.alb_zone_id
  ai_alb_dns_name                       = var.ai_alb_dns_name
  ai_alb_zone_id                        = var.ai_alb_zone_id
  origin_verify_header                  = var.origin_verify_header
  tags                                  = local.tags
}

module "workload_identity" {
  source                    = "../../modules/workload-identity"
  cluster_name              = module.eks.cluster_name
  cluster_arn               = module.eks.cluster_arn
  application_vpc_id         = module.network.application_vpc_id
  region                    = var.region
  bucket_arns               = module.storage.bucket_arns
  kms_key_arn               = module.storage.kms_key_arn
  secrets_manager_arn_prefix = "arn:aws:secretsmanager:${var.region}:${data.aws_caller_identity.current.account_id}:secret:devflow/${var.environment}/*"
  tags                      = local.tags
}

module "jenkins" {
  count  = var.enable_jenkins ? 1 : 0
  source = "../../modules/jenkins"
  name   = local.name
  subnet_id = module.network.application_private_subnet_ids[0]
  repository_arns = values(module.ecr.repository_arns)
  eks_cluster_arn = module.eks.cluster_arn
  kms_key_arn     = module.storage.kms_key_arn
  instance_type   = var.jenkins_instance_type
  jenkins_version = var.jenkins_version
  kubernetes_version = var.kubernetes_version
  web_bucket_arn = module.storage.bucket_arns["web"]
  cloudfront_distribution_arn = module.edge.cloudfront_distribution_arn
  tags            = local.tags
}

resource "aws_eks_access_entry" "deployment" {
  for_each      = local.deployment_roles
  cluster_name  = module.eks.cluster_name
  principal_arn = each.value
  type          = "STANDARD"
  tags          = local.tags
}

resource "aws_eks_access_policy_association" "deployment" {
  for_each      = var.deployment_role_arn == "" ? {} : { deployer = var.deployment_role_arn }
  cluster_name  = module.eks.cluster_name
  principal_arn = each.value
  policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSAdminPolicy"
  access_scope {
    type       = "namespace"
    namespaces = ["devflow", "observability", "external-secrets"]
  }
  depends_on = [aws_eks_access_entry.deployment]
}

resource "aws_eks_access_policy_association" "jenkins_cluster_admin" {
  count         = var.enable_jenkins ? 1 : 0
  cluster_name  = module.eks.cluster_name
  principal_arn = module.jenkins[0].role_arn
  policy_arn    = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
  access_scope {
    type = "cluster"
  }
  depends_on = [aws_eks_access_entry.deployment]
}

resource "aws_vpc_security_group_ingress_rule" "jenkins_to_private_eks_api" {
  count                        = var.enable_jenkins ? 1 : 0
  security_group_id            = module.eks.cluster_security_group_id
  referenced_security_group_id = module.jenkins[0].security_group_id
  description                  = "Private Jenkins release host to the EKS Kubernetes API"
  from_port                    = 443
  to_port                      = 443
  ip_protocol                  = "tcp"
  tags                         = merge(local.tags, { Name = "${local.name}-jenkins-to-eks-api" })
}

resource "aws_cloudtrail" "this" {
  name                          = local.name
  s3_bucket_name                = module.storage.bucket_names["audit"]
  kms_key_id                    = module.storage.kms_key_arn
  include_global_service_events = true
  is_multi_region_trail         = true
  enable_log_file_validation    = true
  enable_logging               = true
  event_selector {
    read_write_type           = "All"
    include_management_events = true
    data_resource {
      type = "AWS::S3::Object"
      values = [
        "${module.storage.bucket_arns["artifacts"]}/",
        "${module.storage.bucket_arns["evidence"]}/",
      ]
    }
  }
  tags = local.tags
  depends_on = [module.storage]
}

resource "aws_budgets_budget" "monthly" {
  count        = var.budget_alert_email == "" ? 0 : 1
  name         = "${local.name}-monthly-cost"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_alert_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_alert_email]
  }
}
