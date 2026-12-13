locals {
  mq_subnet_ids = var.mq_deployment_mode == "SINGLE_INSTANCE" ? [var.subnet_ids[0]] : var.subnet_ids
  name_prefix   = "${var.name}-${var.environment}"
}

resource "aws_security_group" "database" {
  name        = "${local.name_prefix}-postgres"
  description = "PostgreSQL ingress only from the EKS cluster security group"
  vpc_id      = data.aws_subnet.first.vpc_id
  ingress {
    description              = "PostgreSQL from EKS workloads"
    from_port                = 5432
    to_port                  = 5432
    protocol                 = "tcp"
    security_groups = [var.eks_security_group_id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = merge(var.tags, { Name = "${local.name_prefix}-postgres" })
}

resource "aws_security_group" "broker" {
  name        = "${local.name_prefix}-rabbitmq"
  description = "AMQPS ingress only from the EKS cluster security group"
  vpc_id      = data.aws_subnet.first.vpc_id
  ingress {
    description                  = "AMQPS from EKS workloads"
    from_port                    = 5671
    to_port                      = 5671
    protocol                     = "tcp"
    security_groups = [var.eks_security_group_id]
  }
  ingress {
    description                  = "Amazon MQ RabbitMQ Prometheus metrics"
    from_port                    = 16001
    to_port                      = 16003
    protocol                     = "tcp"
    security_groups = [var.eks_security_group_id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = merge(var.tags, { Name = "${local.name_prefix}-rabbitmq" })
}

data "aws_subnet" "first" { id = var.subnet_ids[0] }

resource "aws_db_subnet_group" "this" {
  name       = "${local.name_prefix}-postgres"
  subnet_ids = var.subnet_ids
  tags       = merge(var.tags, { Name = "${local.name_prefix}-postgres" })
}

resource "aws_db_instance" "this" {
  identifier                  = "${local.name_prefix}-postgres"
  engine                      = "postgres"
  engine_version              = var.database_engine_version
  instance_class              = var.database_instance_class
  allocated_storage           = 50
  max_allocated_storage       = 250
  storage_type                = "gp3"
  storage_encrypted           = true
  kms_key_id                  = var.kms_key_arn
  db_name                     = "devflow"
  username                    = "devflow_admin"
  manage_master_user_password = true
  multi_az                    = var.database_multi_az
  db_subnet_group_name        = aws_db_subnet_group.this.name
  vpc_security_group_ids      = [aws_security_group.database.id]
  publicly_accessible         = false
  backup_retention_period     = 7
  copy_tags_to_snapshot       = true
  deletion_protection         = var.database_deletion_protection
  skip_final_snapshot         = false
  final_snapshot_identifier   = "${local.name_prefix}-postgres-final"
  auto_minor_version_upgrade  = true
  apply_immediately           = false
  tags = merge(var.tags, {
    Name        = "${local.name_prefix}-postgres"
    DataClass   = "restricted"
    BackupClass = var.environment == "prod" ? "production" : "development"
  })
}

resource "aws_mq_broker" "this" {
  broker_name                = "${local.name_prefix}-rabbitmq"
  engine_type                = "RabbitMQ"
  engine_version             = var.mq_engine_version
  host_instance_type         = var.mq_instance_type
  deployment_mode            = var.mq_deployment_mode
  publicly_accessible        = false
  subnet_ids                 = local.mq_subnet_ids
  security_groups            = [aws_security_group.broker.id]
  auto_minor_version_upgrade = true
  apply_immediately          = false
  users {
    username       = var.mq_username
    password       = var.mq_password
    console_access = false
  }
  maintenance_window_start_time {
    day_of_week = "SUNDAY"
    time_of_day = "03:00"
    time_zone   = "UTC"
  }
  tags = merge(var.tags, { Name = "${local.name_prefix}-rabbitmq", DataClass = "restricted" })
}

resource "aws_secretsmanager_secret" "mq_connection" {
  name                    = "${var.name}/${var.environment}/rabbitmq/connection"
  description             = "RabbitMQ connection details for DevFlow workloads"
  kms_key_id              = var.kms_key_arn
  recovery_window_in_days = var.environment == "prod" ? 30 : 7
  tags                    = merge(var.tags, { Name = "${local.name_prefix}-rabbitmq-connection" })
}

resource "aws_secretsmanager_secret_version" "mq_connection" {
  secret_id = aws_secretsmanager_secret.mq_connection.id
  secret_string = jsonencode({
    username = var.mq_username
    password = var.mq_password
    endpoints = aws_mq_broker.this.instances[0].endpoints
    port      = 5671
    tls       = true
  })
}
