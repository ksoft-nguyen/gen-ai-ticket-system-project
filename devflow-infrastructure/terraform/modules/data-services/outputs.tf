output "database_endpoint" { value = aws_db_instance.this.address }
output "database_port" { value = aws_db_instance.this.port }
output "database_master_secret_arn" { value = aws_db_instance.this.master_user_secret[0].secret_arn }
output "database_security_group_id" { value = aws_security_group.database.id }
output "broker_endpoints" { value = aws_mq_broker.this.instances[0].endpoints }
output "broker_connection_secret_arn" { value = aws_secretsmanager_secret.mq_connection.arn }
output "broker_security_group_id" { value = aws_security_group.broker.id }
