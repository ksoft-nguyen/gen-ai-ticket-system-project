output "bucket_names" {
  value = { for key, bucket in aws_s3_bucket.this : key => bucket.bucket }
}
output "bucket_arns" {
  value = { for key, bucket in aws_s3_bucket.this : key => bucket.arn }
}
output "kms_key_arn" { value = aws_kms_key.storage.arn }
output "kms_key_id" { value = aws_kms_key.storage.key_id }
