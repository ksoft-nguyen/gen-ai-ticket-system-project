locals {
  subnet_layout = {
    public_a = { cidr = cidrsubnet(var.application_vpc_cidr, 8, 0), az = var.availability_zones[0], tier = "public" }
    public_b = { cidr = cidrsubnet(var.application_vpc_cidr, 8, 1), az = var.availability_zones[1], tier = "public" }
    app_a    = { cidr = cidrsubnet(var.application_vpc_cidr, 4, 1), az = var.availability_zones[0], tier = "application" }
    app_b    = { cidr = cidrsubnet(var.application_vpc_cidr, 4, 2), az = var.availability_zones[1], tier = "application" }
    data_a   = { cidr = cidrsubnet(var.data_vpc_cidr, 8, 0), az = var.availability_zones[0], tier = "data" }
    data_b   = { cidr = cidrsubnet(var.data_vpc_cidr, 8, 1), az = var.availability_zones[1], tier = "data" }
  }
  app_private_subnets  = { for key, subnet in local.subnet_layout : key => subnet if subnet.tier == "application" }
  public_subnets       = { for key, subnet in local.subnet_layout : key => subnet if subnet.tier == "public" }
  data_private_subnets = { for key, subnet in local.subnet_layout : key => subnet if subnet.tier == "data" }
  nat_count            = var.single_nat_gateway ? 1 : 2
}

resource "aws_vpc" "application" {
  cidr_block           = var.application_vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(var.tags, { Name = "${var.name}-application" })
}

resource "aws_vpc" "data" {
  cidr_block           = var.data_vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(var.tags, { Name = "${var.name}-data" })
}

resource "aws_internet_gateway" "application" {
  vpc_id = aws_vpc.application.id
  tags   = merge(var.tags, { Name = "${var.name}-application-igw" })
}

resource "aws_subnet" "public" {
  for_each                = local.public_subnets
  vpc_id                  = aws_vpc.application.id
  cidr_block              = each.value.cidr
  availability_zone       = each.value.az
  map_public_ip_on_launch = true
  tags = merge(var.tags, {
    Name                                        = "${var.name}-${each.key}"
    "kubernetes.io/role/elb"                    = "1"
    "kubernetes.io/cluster/${var.cluster_name}" = "shared"
  })
}

resource "aws_subnet" "application" {
  for_each          = local.app_private_subnets
  vpc_id            = aws_vpc.application.id
  cidr_block        = each.value.cidr
  availability_zone = each.value.az
  tags = merge(var.tags, {
    Name                                        = "${var.name}-${each.key}"
    "kubernetes.io/role/internal-elb"           = "1"
    "kubernetes.io/cluster/${var.cluster_name}" = "shared"
  })
}

resource "aws_subnet" "data" {
  for_each          = local.data_private_subnets
  vpc_id            = aws_vpc.data.id
  cidr_block        = each.value.cidr
  availability_zone = each.value.az
  tags              = merge(var.tags, { Name = "${var.name}-${each.key}" })
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.application.id
  tags   = merge(var.tags, { Name = "${var.name}-public" })
}

resource "aws_route" "public_internet" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.application.id
}

resource "aws_route_table_association" "public" {
  for_each       = aws_subnet.public
  subnet_id      = each.value.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "application" {
  for_each = aws_subnet.application
  vpc_id   = aws_vpc.application.id
  tags     = merge(var.tags, { Name = "${var.name}-${each.key}" })
}

resource "aws_route_table_association" "application" {
  for_each       = aws_subnet.application
  subnet_id      = each.value.id
  route_table_id = aws_route_table.application[each.key].id
}

resource "aws_eip" "nat" {
  count  = local.nat_count
  domain = "vpc"
  tags   = merge(var.tags, { Name = "${var.name}-nat-${count.index + 1}" })
}

resource "aws_nat_gateway" "application" {
  count         = local.nat_count
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[var.single_nat_gateway ? "public_a" : count.index == 0 ? "public_a" : "public_b"].id
  depends_on    = [aws_internet_gateway.application]
  tags          = merge(var.tags, { Name = "${var.name}-nat-${count.index + 1}" })
}

resource "aws_route" "application_egress" {
  for_each               = aws_route_table.application
  route_table_id         = each.value.id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.application[var.single_nat_gateway ? 0 : each.key == "app_a" ? 0 : 1].id
}

resource "aws_vpc_peering_connection" "application_data" {
  vpc_id      = aws_vpc.application.id
  peer_vpc_id = aws_vpc.data.id
  auto_accept = true
  tags        = merge(var.tags, { Name = "${var.name}-application-to-data" })
}

resource "aws_vpc_peering_connection_options" "application_data" {
  vpc_peering_connection_id = aws_vpc_peering_connection.application_data.id
  requester {
    allow_remote_vpc_dns_resolution = true
  }
  accepter {
    allow_remote_vpc_dns_resolution = true
  }
}

resource "aws_route" "application_to_data" {
  for_each                  = aws_route_table.application
  route_table_id            = each.value.id
  destination_cidr_block    = aws_vpc.data.cidr_block
  vpc_peering_connection_id = aws_vpc_peering_connection.application_data.id
}

resource "aws_route_table" "data" {
  for_each = aws_subnet.data
  vpc_id   = aws_vpc.data.id
  tags     = merge(var.tags, { Name = "${var.name}-${each.key}" })
}

resource "aws_route_table_association" "data" {
  for_each       = aws_subnet.data
  subnet_id      = each.value.id
  route_table_id = aws_route_table.data[each.key].id
}

resource "aws_route" "data_to_application" {
  for_each                  = aws_route_table.data
  route_table_id            = each.value.id
  destination_cidr_block    = aws_vpc.application.cidr_block
  vpc_peering_connection_id = aws_vpc_peering_connection.application_data.id
}

resource "aws_security_group" "endpoints" {
  name        = "${var.name}-vpc-endpoints"
  description = "HTTPS from private application subnets to AWS interface endpoints"
  vpc_id      = aws_vpc.application.id
  ingress {
    description = "Private workload HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [for subnet in aws_subnet.application : subnet.cidr_block]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = merge(var.tags, { Name = "${var.name}-vpc-endpoints" })
}

resource "aws_vpc_endpoint" "interface" {
  for_each            = toset(["ecr.api", "ecr.dkr", "sts", "secretsmanager", "kms", "ssm", "ssmmessages", "ec2messages", "ec2", "autoscaling", "elasticfilesystem", "elasticloadbalancing"])
  vpc_id              = aws_vpc.application.id
  service_name        = "com.amazonaws.${var.region}.${each.value}"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true
  subnet_ids          = [for subnet in aws_subnet.application : subnet.id]
  security_group_ids  = [aws_security_group.endpoints.id]
  tags                = merge(var.tags, { Name = "${var.name}-${replace(each.value, ".", "-")}" })
}

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.application.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [for route in aws_route_table.application : route.id]
  tags              = merge(var.tags, { Name = "${var.name}-s3" })
}

resource "aws_flow_log" "this" {
  for_each                 = { application = aws_vpc.application.id, data = aws_vpc.data.id }
  vpc_id                   = each.value
  traffic_type             = "ALL"
  log_destination_type     = "s3"
  log_destination          = "${var.audit_bucket_arn}/vpc-flow-logs/"
  max_aggregation_interval = 600
  destination_options {
    file_format                = "parquet"
    hive_compatible_partitions = true
    per_hour_partition         = true
  }
  tags = merge(var.tags, { Name = "${var.name}-${each.key}-flow-logs" })
}
