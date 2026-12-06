# DevFlow AI — AI ticket system

This repository contains the five services that make up the DevFlow AI ticket system.
Source code, configuration examples, contracts, and tests share one Git history.

| Directory | Purpose |
|---|---|
| [devflow-web](devflow-web/README.md) | React UI and human review |
| [devflow-business-platform](devflow-business-platform/README.md) | NestJS workflow/approval truth and runtime mappings |
| [devflow-ai-core](devflow-ai-core/README.md) | Python agents, mock triage and runtime adapters |
| [devflow-data-platform](devflow-data-platform/README.md) | Liquibase, persisted data definitions and canonical datasets |
| [devflow-infrastructure](devflow-infrastructure/README.md) | Compose/Jenkins/Helm execution and AWS provisioning contracts |

Clone the repository into an empty destination:

```sh
git clone https://github.com/ksoft-nguyen/gen-ai-ticket-system-project.git final-project
cd final-project
```

Follow the infrastructure README to configure the local environment. Run
`devflow-infrastructure/scripts/compose-up.sh` to prepare data explicitly and start the
synthetic incident flow. Existing pre-Liquibase local databases require the verified, backed-up
`--adopt-legacy` path. Open http://127.0.0.1:8080 when the services are healthy.

The Data Platform Addendum v2 supersedes v1 data ownership. API/event contracts remain with
producers. Apps cannot migrate schemas or seed canonical data. No remote repositories, AWS
resources, live LLM/Jira writes or production rollout are performed by local initialization.

Each service keeps a concise README, its owned source/configuration, and essential regression checks.
Local credentials, installed dependencies, generated files, and test recordings are excluded
from version control. Environment examples remain available for setup.

Use small commits for completed changes with a clear purpose and relevant validation.
Commit history records when work is actually committed; each initialization commit identifies
the service it introduces.
