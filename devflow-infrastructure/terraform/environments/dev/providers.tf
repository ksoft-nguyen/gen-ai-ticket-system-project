provider "aws" {
  region = var.region
  default_tags {
    tags = local.tags
  }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = local.tags
  }
}

resource "terraform_data" "input_contract" {
  input = {
    region      = var.region
    environment = var.environment
    project     = var.project
  }
  lifecycle {
    precondition {
      condition     = var.frontend_domain == "" || (var.hosted_zone_id != "" && var.origin_domain != "" && length(var.origin_verify_header) >= 32)
      error_message = "Frontend CDN requires the Route 53 zone, origin hostname, and a 32+ character origin-verification value."
    }
    precondition {
      condition     = var.origin_domain == "" || (var.hosted_zone_id != "" && length(var.origin_verify_header) >= 32)
      error_message = "An API origin hostname requires the hosted zone and a 32+ character CloudFront origin-verification value."
    }
    precondition {
      condition     = var.ai_origin_domain == "" || var.hosted_zone_id != ""
      error_message = "An internal AI API hostname requires the public hosted zone for ACM certificate DNS validation."
    }
    precondition {
      condition     = var.alb_dns_name == "" || (var.alb_zone_id != "" && var.origin_domain != "")
      error_message = "An ALB origin DNS name requires its zone ID and configured origin domain."
    }
    precondition {
      condition     = var.ai_alb_dns_name == "" || (var.ai_alb_zone_id != "" && var.ai_origin_domain != "")
      error_message = "An internal AI ALB DNS name requires its zone ID and configured private AI hostname."
    }
    precondition {
      condition     = var.mq_deployment_mode != "ACTIVE_STANDBY_MULTI_AZ" || startswith(var.mq_instance_type, "mq.m7g.")
      error_message = "Amazon MQ RabbitMQ 4.2+ multi-AZ requires a supported mq.m7g instance type."
    }
  }
}
