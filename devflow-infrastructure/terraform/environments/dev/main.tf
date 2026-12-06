# Resource modules are added after the network, cost and security review.
# Keeping the baseline root empty permits validation without creating cloud resources.
locals {
  architecture = {
    environment = var.environment
    region      = var.region
    repositories = [
      "devflow-web", "devflow-business-platform", "devflow-ai-core", "devflow-data-platform", "devflow-infrastructure"
    ]
    database_access = "private"
    broker_protocol = "amqps"
    external_writes = "disabled"
  }
}
