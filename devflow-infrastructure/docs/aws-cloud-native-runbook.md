# DevFlow AI AWS Cloud Deployment Runbook

This runbook describes the AWS profile implemented in this repository. It follows the
cloud-native deployment runbook and architecture diagram under `plans/cloud-setup/`.
It provisions infrastructure and installs the private EKS platform; it does not run an
AWS deployment automatically.

## Architecture

```mermaid
flowchart LR
  USERS[Employees / engineers / reviewers] --> R53[Route 53]
  R53 --> CF[CloudFront + edge WAF]
  CF -->|static assets| S3WEB[(Private S3 web origin / OAC)]
  CF -->|HTTPS + origin verification| ALB[Public ALB + regional WAF]
  ALB --> EKS

  subgraph APP[Application VPC 10.0.0.0/16]
    IGW[Internet Gateway]
    NAT[NAT egress]
    EKS[Private EKS nodes]
    subgraph DEVFLOW[devflow namespace]
      BIZ[business-api + HPA]
      WORKERS[workspace / workflow workers]
      AI[ai-api + HPA]
      AWORKERS[AI SDLC + ingestion workers]
      CHROMA[Chroma StatefulSet + encrypted EBS]
      NEO[Neo4j StatefulSet + encrypted EBS]
    end
    subgraph OBS[observability namespace · private ClusterIP]
      PROM[Prometheus + Alertmanager]
      GRAF[Grafana]
      OTEL[OpenTelemetry agent + gateway]
      LOKI[Loki]
      TEMPO[Tempo]
    end
    EFS[(Encrypted EFS · API evidence / Tempo WAL)]
    ECR[ECR repositories]
    ENDPOINTS[Private AWS service endpoints]
  end

  subgraph DATA[Data & integration VPC 10.1.0.0/16]
    RDS[(Private PostgreSQL 17 RDS)]
    MQ[(Private Amazon MQ RabbitMQ)]
  end
  APP <-->|VPC peering + private routes| DATA
  BIZ --> RDS
  WORKERS --> RDS
  AI --> RDS
  WORKERS --> MQ
  AWORKERS --> MQ
  AI --> CHROMA
  AWORKERS --> CHROMA
  AI --> NEO
  AWORKERS --> NEO
  BIZ --> EFS
  BIZ & AI & WORKERS & AWORKERS --> OTEL
  OTEL --> PROM
  OTEL --> LOKI
  OTEL --> TEMPO
  PROM --> GRAF
  LOKI --> GRAF
  TEMPO --> GRAF
  EKS --> ECR
  EKS --> ENDPOINTS
  JENKINS[Jenkins · private EC2 + SSM] --> ECR
  JENKINS --> EKS
  JENKINS --> S3WEB
  LOKI --> S3OBS[(Private Loki S3 bucket)]
  TEMPO --> S3TRACE[(Private Tempo S3 bucket)]
```

Terraform implements two non-overlapping VPCs, private data services, encrypted storage,
EKS, ECR, edge routing, and a private SSM-managed Jenkins host. Chroma and Neo4j run as
single-replica EKS StatefulSets on encrypted EBS. The application evidence directory uses
EFS because the current Business API still writes files to its configured filesystem
directory; the private evidence S3 bucket and Pod Identity role are ready for a later
Business Platform S3 adapter.

The AWS DEV Helm profile sets AI inference to the mock provider. It uses demo-mode AI Core
settings so Neo4j can run with the internal `bolt://` service address. A production profile
must provide a real approved provider, TLS Neo4j URI (`bolt+s://` or `neo4j+s://`), a
production artifact storage configuration, OIDC and a reviewed data release. Do not treat
the DEV profile as a production values file.

## What the deployment creates

| Layer | Resources and purpose |
| --- | --- |
| Network | Application and data VPCs, two AZs, public ALB subnets, private workload/data subnets, NAT, VPC peering, S3 gateway and AWS interface endpoints, VPC Flow Logs |
| Identity / encryption | KMS key, EKS Pod Identity roles for storage, ESO, AWS Load Balancer Controller, and CSI add-ons |
| Kubernetes | Private EKS control plane, managed node group, VPC CNI network policy, CoreDNS, kube-proxy, Pod Identity Agent, EBS CSI and EFS CSI |
| Data | Private PostgreSQL 17 RDS with managed master credential, private Amazon MQ RabbitMQ, persistent Chroma and Neo4j |
| Storage / delivery | Private versioned S3 buckets, EFS, ECR, ACM, WAF, CloudFront OAC and Route 53 aliases |
| CI / observability | SSM-only Jenkins EC2, Metrics Server for HPA, Prometheus Operator, Grafana, Loki, Tempo and OpenTelemetry Collector |

## Before applying

Use an approved AWS account and region, IAM Identity Center or an approved assumed role,
two availability zones, an existing Route 53 hosted zone if using the public domains, and
the current project image builds. Required tools on the deployment runner are AWS CLI v2,
Terraform 1.14+, Docker, Helm, kubectl, jq and envsubst. The runner needs AWS API access;
Kubernetes commands must run from the VPC through the private Jenkins host or another
approved private runner. Never enable unrestricted EKS public API access.

Confirm the actual region-supported EKS, PostgreSQL, Amazon MQ and instance versions before
setting `terraform/environments/dev/terraform.tfvars`. The example values are proposed DEV
defaults, not an AWS regional availability guarantee. Check CIDRs for overlap with corporate
networks and each other. If you change either CIDR, keep the Helm and observability
NetworkPolicy inputs aligned with the Terraform outputs.

## 1. Bootstrap remote Terraform state

Run the bootstrap once with a globally unique state bucket name. Its first state is local;
move it to the bucket after the bucket and KMS key exist.

```bash
cd terraform/bootstrap
cp terraform.tfvars.example terraform.tfvars
# Edit state_bucket_name to an account-owned, globally unique name.
terraform init -backend=false
terraform plan -out=bootstrap.tfplan
# Review the plan and approve it through your infrastructure change process.
terraform apply bootstrap.tfplan

cp backend.hcl.example backend.hcl
# Set bucket and kms_key_id from the bootstrap outputs.
terraform init -migrate-state -backend-config=backend.hcl
```

The bootstrap bucket is private, versioned, KMS-encrypted, rejects non-TLS uploads and
rejects objects that do not use the configured KMS key. The S3 backend uses native
lockfiles. Restrict access to the bucket and KMS key because Terraform state contains
resource metadata and sensitive values.

## 2. Provision the AWS platform

```bash
cd ../environments/dev
cp terraform.tfvars.example terraform.tfvars
cp backend.hcl.example backend.hcl
# Set the remote state bucket and KMS key in backend.hcl.
# Review and set region, supported service versions, domains and CIDRs in terraform.tfvars.
terraform init -backend-config=backend.hcl
aws sts get-caller-identity
terraform plan -out=devflow-dev.tfplan
terraform show -no-color devflow-dev.tfplan > devflow-dev-plan.txt
# Have the exact plan reviewed, then apply that saved plan.
terraform apply devflow-dev.tfplan
```

Supply the Amazon MQ password through `TF_VAR_mq_password` from an approved secret
injection method. Terraform stores this value in state, so state access must stay tightly
restricted. When configuring the edge, set `hosted_zone_id`, `origin_domain`,
`ai_origin_domain`, and `frontend_domain`; generate a random 32+ character value for
`TF_VAR_origin_verify_header` without putting it in the committed tfvars file. Use a public
hosted zone that contains all three names. `ai_origin_domain` should be a private-use hostname
such as `ai-origin.internal.devflow.example.com`. Terraform validates its certificate through
the public zone but creates the service alias only in a VPC-associated private hosted zone.
This first apply creates both origin certificates, the regional WAF, VPCs, EKS, RDS/MQ,
buckets and ECR, but leaves the ALB aliases and CloudFront distribution until the ALBs have
DNS names.

The Jenkins security group is allowed to reach the private EKS API on TCP 443. The Jenkins
role has cluster-wide EKS administration because it installs cluster-scoped CRDs, metrics
and ingress controllers; only trusted, protected release jobs should run on that host.
An optional external `deployment_role_arn` receives namespace-scoped access for application
operations. No SSH or public Jenkins listener is opened.

## 3. Create runtime secrets and publish immutable images

The Terraform-created RDS master secret is for Data Platform bootstrap only. Use the
Data Platform migration/bootstrap principal to create distinct runtime database users
and connection URLs. Store runtime JSON in AWS Secrets Manager at the paths below; the
External Secrets Operator syncs each value into its workload namespace. Populate
secrets through the approved secret-management workflow, never inline in shell history or
committed files.

| Secrets Manager path | Required values / purpose |
| --- | --- |
| `devflow/dev/business-api` | `DATABASE_URL`, `RABBITMQ_URL`, `INTERNAL_SERVICE_TOKEN`, distinct `DEV_REQUESTER_TOKEN` and `DEV_REVIEWER_TOKEN`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL` |
| `devflow/dev/workspace-worker` | Its scoped `DATABASE_URL`, `RABBITMQ_URL`, internal token, distinct required dev tokens, and the OIDC issuer/audience/JWKS settings validated by the shared Business Platform config |
| `devflow/dev/workflow-worker` | Its scoped `DATABASE_URL`, `RABBITMQ_URL`, internal token, distinct required dev tokens, and the OIDC issuer/audience/JWKS settings validated by the shared config |
| `devflow/dev/ai-api` | `DEVFLOW_AI_DATABASE_URL`, `DEVFLOW_AI_RABBITMQ_URL`, `DEVFLOW_AI_INTERNAL_API_TOKEN`; add provider key only for an approved live-provider environment |
| `devflow/dev/ai-sdlc-worker` | AI database/broker/service settings required by its worker mode; add provider key only for approved live inference |
| `devflow/dev/ingestion-worker` | `KNOWLEDGE_DATABASE_URL` and any ingestion service credentials required by the pinned image |
| `devflow/dev/neo4j` | `password` (Terraform creates Neo4j's Kubernetes Secret through ESO) |
| `devflow/dev/migration-db` | `jdbc-url`, `username`, `password` for the restricted Liquibase principal |
| `devflow/dev/observability/grafana` | `admin-user`, `admin-password` |
| `devflow/dev/observability/alertmanager` | `webhook-url` for the approved alert destination |
| `devflow/dev/observability/postgres-exporter` | `uri`, `username`, `password` for a read-only PostgreSQL monitoring role; URI uses the private RDS endpoint with TLS required |

Terraform creates `devflow/dev/rabbitmq/connection` from the broker input. Construct each
application `RABBITMQ_URL` from the private broker endpoint with AMQPS on port 5671; do not
reuse the RDS master account for application traffic. Configure the corresponding database
URLs with separate Data Platform-owned runtime roles and TLS options.

Build/publish application images through the reviewed pipeline, mirror external Chroma,
Neo4j, PostgreSQL Exporter `0.21.1`, Metrics Server, OTel, Loki, Tempo and Prometheus images
into the private registry
when the release policy requires it, and use immutable digests. Update all
`REPLACE_WITH_VERIFIED_DIGEST` entries in `helm/devflow-platform/values-aws.yaml` with
verified ECR digests. The deployment script intentionally refuses unresolved placeholders.

## 4. Install cluster add-ons

From a trusted runner with private cluster connectivity:

```bash
../../../scripts/install-aws-addons.sh
```

The script installs External Secrets Operator, AWS Load Balancer Controller and Metrics
Server from version-pinned Helm charts. It waits for the controllers and Kubernetes Metrics
API before proceeding. Metrics Server supplies resource metrics for the Business API and
AI API HorizontalPodAutoscalers. Pod Identity roles are created by Terraform, including the
credential endpoint needed by policy-restricted workloads.

## 5. Install self-hosted observability

Create the Grafana, Alertmanager and PostgreSQL exporter secrets above and wait for the
broker secret from Terraform. Set the exporter URI to
`<private-rds-host>:5432/devflow?sslmode=require`. Grant the exporter user only the PostgreSQL
monitoring views needed by `postgres_exporter`; never use the RDS master or application user.
Mirror `quay.io/prometheuscommunity/postgres-exporter:v0.21.1` into the ECR repository created
by Terraform, then set `POSTGRES_EXPORTER_IMAGE` to that repository's immutable digest. Then run:

```bash
../../../scripts/install-aws-observability.sh
kubectl -n observability get pods,svc,pvc
```

The stack is private ClusterIP only. Prometheus, Grafana and Alertmanager use encrypted EBS
(`gp3-encrypted`); the PostgreSQL exporter is stateless. Tempo uses EFS-backed WAL and S3 trace
storage, and Loki uses S3 object storage. The PostgreSQL exporter is scraped through a private
`ServiceMonitor`; its credentials are mounted from the Secrets Manager synced secret. The OTel
gateway receives OTLP on 4317/4318, applies sensitive-field redaction and exports
telemetry to Loki, Tempo and Prometheus. Amazon MQ's supported RabbitMQ Prometheus endpoints
are scraped over authenticated HTTPS on ports 16001–16003. The release pins live in
`observability/helm/chart-versions.env`.

The self-hosted stack does not automatically expose all AWS-managed metrics, EKS control-plane
logs, RDS host-level telemetry, CloudFront internals or ALB counters. CloudTrail and VPC Flow
Logs are security/audit sources, not substitutes for application telemetry. Approve another
signal path before making production coverage claims. Install an authenticated external probe
if monitoring must survive a full EKS outage.

## 6. Run the approved database release

Build and push the Data Platform Liquibase image, store the restricted migration database
credentials at `devflow/dev/migration-db`, and review the data release manifest and SQL
preview. Then run the one-shot chart job:

```bash
MIGRATION_IMAGE='ACCOUNT.dkr.ecr.REGION.amazonaws.com/devflow-liquibase@sha256:REVIEWED_DIGEST' \
RUN_ID="$(date -u +%Y%m%d%H%M)" \
../../../scripts/run-aws-data-migration.sh
```

The script runs a single `update` Job, waits for completion, and prints the job log. Confirm
the database release marker and required capabilities before deploying the applications.
This profile currently pins `data-v0.1.0`; update the chart contract and release manifest as
one reviewed change when the Data Platform release advances.

## 7. Deploy the platform and create CloudFront

After the database, secrets and immutable ECR digests are ready:

```bash
../../../scripts/deploy-aws-platform.sh
kubectl -n devflow get deploy,pods,svc,ingress
kubectl -n devflow rollout status deployment/business-api --timeout=10m
```

The chart keeps Jira disabled and uses mock inference. It exposes the Business API through a
public ALB restricted to CloudFront, and exposes the AI API through a second internal HTTPS
ALB whose security group accepts traffic only from the EKS cluster security group. The AI
hostname is private DNS. Business Platform workers call it at
`https://<ai_origin_domain>/internal/v1/ai/copilot/turns`; Chroma and Neo4j remain
cluster-internal. The chart creates HPA resources for the API Deployments. The Business API
evidence volume uses EFS with `ReadWriteMany` so API replicas can share files.

After both ALBs are ready, capture their DNS names and hosted zone IDs:

```bash
../../../scripts/capture-cloudfront-origin.sh
# Export all four TF_VAR values printed by the script, then:
terraform plan -out=devflow-edge.tfplan
# Review the exact change before apply.
terraform apply devflow-edge.tfplan
```

The second Terraform apply creates the public API alias, private AI API alias, and CloudFront
distribution with the private S3 OAC, global WAF, Route 53 frontend alias and custom
origin-verification header. The Business Platform worker can reach Copilot only after this
private AI DNS alias is created. Direct requests to the public ALB must fail without
CloudFront's configured header; the AI ALB has no public DNS record or internet-facing listener.

Build the sibling `devflow-web` production bundle, then publish it with:

```bash
../../../scripts/publish-aws-frontend.sh /absolute/path/to/devflow-web/dist
```

This syncs hashed assets with long-lived caching, uploads `index.html` with revalidation
caching, and invalidates CloudFront. The bucket remains private; OAC is the only read path.

## 8. Operations and recovery

Jenkins is SSM-only. Start an administrative session with an identity authorized for SSM,
then access the UI through an SSM port-forward to local port 8080. Complete the initial
Jenkins setup privately, configure SSO, restrict job permissions, add approved read-only SCM
credentials and create trusted agents/toolchains before connecting release jobs. The current
per-repository Jenkinsfiles are validation/package pipelines; they do not yet publish all
images or automatically promote infrastructure/data/application releases.

Useful read-only cluster views:

```bash
kubectl get nodes
kubectl -n devflow get deploy,pods,svc,ingress,hpa,pvc
kubectl -n observability get deploy,daemonsets,statefulsets,pods,svc,pvc
kubectl -n observability get prometheus,alertmanagers,servicemonitors,podmonitors
helm list -A
```

Before production promotion, verify that S3, EFS, RDS, RabbitMQ, EBS volumes, Terraform state
and observability data have retention and restore procedures. RDS automated backups are
enabled, but restore drills and production multi-AZ/capacity settings remain operator gates.
Do not use `terraform destroy` as application rollback. Roll back compatible application
images first, and follow the data owner's forward-fix or restore process for schema changes.

## Known implementation boundaries

- Evidence is durable on EFS in this profile; the application has not yet moved to its S3 evidence adapter or malware scanning workflow.
- The AI DEV profile uses mock inference. A real model, OIDC identity provider, live Jira connector, and production policies require separate approval and secret/configuration work.
- Prometheus scrapes node, Kubernetes, PostgreSQL exporter, and broker metrics. Blackbox probes, application SDK instrumentation, dashboards, Alertmanager delivery test, and full Grafana SSO are not provisioned by this infrastructure change. Helm supplies the OTLP endpoint and service-name environment contract; the Business Platform and AI Core repositories still need SDK/bootstrap changes before application traces and metrics appear.
- Jenkins EC2 is provisioned with SSM, Docker, Java, Helm and kubectl. Jenkins controller SSO, agents, SCM credentials, SAST/SBOM/signing, and full release promotion still require secure Jenkins configuration.
- Chroma and Neo4j are single-replica DEV StatefulSets. Their encrypted EBS PVCs are retained, but cross-AZ HA and automated restore/reindex workflows are not implemented. Chroma client-level authentication is not supported by the current AI Core client; access is limited by private ClusterIP services and default-deny NetworkPolicies. Add client authentication and TLS before staging/production.
- Do not expose Grafana, Prometheus, Alertmanager, Loki, Tempo, Chroma, Neo4j, PostgreSQL, RabbitMQ or Kubernetes dashboards publicly.
