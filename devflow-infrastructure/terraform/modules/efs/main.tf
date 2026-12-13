resource "aws_security_group" "efs" {
  name        = "${var.name}-efs"
  description = "NFS access from DevFlow EKS nodes only"
  vpc_id      = data.aws_subnet.first.vpc_id
  ingress {
    description                  = "EFS NFS from EKS cluster security group"
    from_port                    = 2049
    to_port                      = 2049
    protocol                     = "tcp"
    security_groups              = [var.eks_security_group_id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = merge(var.tags, { Name = "${var.name}-efs" })
}

data "aws_subnet" "first" { id = var.subnet_ids[0] }

resource "aws_efs_file_system" "this" {
  creation_token   = var.name
  encrypted        = true
  kms_key_id       = var.kms_key_arn
  throughput_mode  = "bursting"
  performance_mode = "generalPurpose"
  lifecycle_policy { transition_to_ia = "AFTER_30_DAYS" }
  tags = merge(var.tags, { Name = var.name, DataClass = "observability-and-shared-runtime" })
}

resource "aws_efs_mount_target" "this" {
  for_each        = toset(var.subnet_ids)
  file_system_id  = aws_efs_file_system.this.id
  subnet_id       = each.value
  security_groups = [aws_security_group.efs.id]
}
