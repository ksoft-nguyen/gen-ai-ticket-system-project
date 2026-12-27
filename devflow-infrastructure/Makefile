SHELL := /bin/bash
.DEFAULT_GOAL := help
.DELETE_ON_ERROR:

ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
COMPOSE := docker compose --project-directory "$(ROOT)/docker" --env-file "$(ROOT)/docker/.env" -f "$(ROOT)/docker/compose.yaml" --profile migration --profile extensions

GROUP ?= all
GROUPS := all dependencies business ai web data extensions
ADOPT_LEGACY ?= 0
TAIL ?= 100

WEB_ROOT ?= $(abspath $(ROOT)/../devflow-web)
PLAYWRIGHT_BROWSER ?= chromium
PLAYWRIGHT_UI_PORT ?= 8082
PLAYWRIGHT_REPORT_PORT ?= 9323
PLAYWRIGHT_ENVIRONMENT ?= integration
DEMO_PROJECT ?= devflow-local
DEMO_SLOW_MO ?= 1000
DEMO_PAUSE_MS ?= 2500
DEMO_LIVE ?= 1

ifneq ($(DEMO_LIVE),0)
ifneq ($(DEMO_LIVE),1)
$(error DEMO_LIVE must be 0 or 1)
endif
endif
DEMO_LIVE_FLAG := $(if $(filter 1,$(DEMO_LIVE)),--live,)

SERVICES_dependencies := postgres rabbitmq object-store
SERVICES_business := business-api workflow-worker workspace-worker
SERVICES_ai := ai-api ai-worker ai-sdlc-worker ingestion-worker
SERVICES_web := web
SERVICES_data := db-bootstrap data-tools liquibase business-db-contract
SERVICES_extensions := jira-worker
SERVICES_all := $(SERVICES_dependencies) $(SERVICES_business) $(SERVICES_ai) $(SERVICES_web)
GROUP_SERVICES := $(SERVICES_$(GROUP))

ifneq ($(words $(GROUP)),1)
$(error Select one GROUP from: $(GROUPS))
endif
ifeq ($(filter $(GROUPS),$(GROUP)),)
$(error Unknown GROUP '$(GROUP)'; choose: $(GROUPS))
endif
ifneq ($(ADOPT_LEGACY),0)
ifneq ($(ADOPT_LEGACY),1)
$(error ADOPT_LEGACY must be 0 or 1)
endif
endif
ifeq ($(ADOPT_LEGACY),1)
ADOPTION_FLAG := --adopt-legacy
endif

.PHONY: help env preflight up build stop restart down logs ps config test check smoke data-status data-validate data-preview data-verify
.PHONY: playwright playwright-preflight playwright-ui playwright-ui-integration playwright-report playwright-list playwright-test demo-workflow demo-copilot

help:
	@printf '%s\n' \
	  'Usage: make <command> [GROUP=<group>]' \
	  'Groups: all (default), dependencies, business, ai, web, data, extensions' \
	  '' \
	  '  up            Build/start a group; all prepares data and runs the smoke test' \
	  '                GROUP=data runs ordered bootstrap, migration and seed steps' \
	  '  build         Build images for a group' \
	  '  stop          Stop a group' \
	  '  restart       Restart existing runtime containers in a group' \
	  '  down          Remove group containers; all tears down the stack and network' \
	  '                Persistent volumes are preserved' \
	  '  logs          Follow group logs (TAIL=100)' \
	  '  ps            Show group containers, including stopped containers' \
	  '  env           Prepare local credentials, preserving existing values' \
	  '  preflight     Check Docker and host prerequisites' \
	  '  check         Validate Compose configuration and run boundary tests' \
	  '  smoke         Run the local incident review smoke test' \
	  '  data-status   Show Liquibase migration status' \
	  '  data-validate Validate Liquibase changesets' \
	  '  data-preview  Print pending migration SQL' \
	  '  data-verify   Verify the installed synthetic baseline dataset' \
	  '' \
	  '  playwright-ui Open Playwright UI contract tests, including Copilot end-to-end cases (port 8082)' \
	  '                Starts the local web app on port 4173; Docker is not required' \
	  '  demo-workflow Run live AI assessment → reviewed workflow → review history' \
	  '  demo-copilot  Run live Copilot → ticket → workflow → cited Q&A' \
	  '                OpenAI is default (DEMO_LIVE=1); may be billed; requires live stack' \
	  '                Serialized runs; no service start/restart or port allocation' \
	  '  playwright-ui-integration Open the real-stack test UI; uses exported E2E settings' \
	  '  playwright-report Open the latest HTML report (port 9323)' \
	  '  playwright-list   List the 100 integration cases without running them' \
	  '  playwright-test   Run the integrated P0 release gate' \
	  '  playwright        Alias for playwright-ui' \
	  '' \
	  'Examples: make up | make logs GROUP=ai | make down GROUP=web' \
	  'Legacy adoption: make up ADOPT_LEGACY=1' \
	  '' \
	  'Local Kubernetes: make k8s-tools && make k8s-up' \
	  '  k8s-ui       Forward the Helm web service to 127.0.0.1:8081' \
	  '  k8s-status   Show pods, services, persistent volumes and jobs' \
	  '  k8s-test     Run the in-cluster reviewed workflow smoke check' \
	  '  k8s-k9s      Open K9s in the local namespace (read-only)' \
	  '  k8s-backup   Save a private PostgreSQL dump' \
	  '  k8s-stop     Stop K3s while retaining its local data' \
	  '  k8s-start    Restart the existing K3s cluster'

env:
	@"$(ROOT)/scripts/init-local-env.sh"

preflight:
	@"$(ROOT)/scripts/preflight.sh"

up: env
ifeq ($(GROUP),all)
	@"$(ROOT)/scripts/compose-up.sh" $(ADOPTION_FLAG)
else ifeq ($(GROUP),data)
	@"$(ROOT)/scripts/prepare-data.sh" $(ADOPTION_FLAG)
else
ifneq ($(filter $(GROUP),business ai web),)
	@"$(ROOT)/scripts/prepare-data.sh" $(ADOPTION_FLAG)
endif
	$(COMPOSE) up -d --build --wait --wait-timeout 180 $(GROUP_SERVICES)
endif

build: env
	$(COMPOSE) build $(GROUP_SERVICES)

stop: env
	$(COMPOSE) stop $(GROUP_SERVICES)

restart: env
ifeq ($(GROUP),data)
	@printf '%s\n' 'Use make up GROUP=data to rerun ordered data operations.' >&2
	@exit 2
else
	$(COMPOSE) restart $(GROUP_SERVICES)
endif

down: env
ifeq ($(GROUP),all)
	$(COMPOSE) down
else
	$(COMPOSE) rm --stop --force $(GROUP_SERVICES)
endif

logs: env
	$(COMPOSE) logs --follow --tail "$(TAIL)" $(GROUP_SERVICES)

ps: env
	$(COMPOSE) ps --all $(GROUP_SERVICES)

config: env
	$(COMPOSE) config --quiet

test:
	python3 "$(ROOT)/tests/security/check_baseline.py"
	python3 "$(ROOT)/tests/security/check_data_release.py"

check: config test

smoke:
	@"$(ROOT)/scripts/smoke-test.sh"

data-status: env
	@"$(ROOT)/scripts/data-command.sh" run --rm -T --no-deps liquibase status

data-validate: env
	@"$(ROOT)/scripts/data-command.sh" run --rm -T --no-deps liquibase validate

data-preview: env
	@"$(ROOT)/scripts/data-command.sh" run --rm -T --no-deps liquibase update-sql

data-verify: env
	@"$(ROOT)/scripts/data-command.sh" run --rm -T --no-deps data-tools seed verify --environment local --manifest synthetic-baseline-v1

playwright-preflight:
	@test -f "$(WEB_ROOT)/package.json" || { printf '%s\n' 'devflow-web not found. Set WEB_ROOT to its checkout.' >&2; exit 1; }
	@command -v pnpm >/dev/null || { printf '%s\n' 'Playwright requires Node 24 and pnpm 10.32.1 on PATH.' >&2; exit 1; }
	@node -e "process.exit(Number(process.versions.node.split('.')[0]) === 24 ? 0 : 1)" || { printf '%s\n' 'Select Node 24 before running Playwright.' >&2; exit 1; }
	@test -f "$(WEB_ROOT)/node_modules/@playwright/test/package.json" || { printf '%s\n' 'Install devflow-web dependencies with pnpm install --frozen-lockfile first.' >&2; exit 1; }

playwright: playwright-ui

playwright-ui: playwright-preflight
	@cd "$(WEB_ROOT)" && E2E_ENVIRONMENT=ui-mocked E2E_START_WEB=true E2E_BASE_URL=http://127.0.0.1:4173 E2E_GATE_SCOPE=none pnpm exec playwright test --project="ui-$(PLAYWRIGHT_BROWSER)" --ui --ui-host=127.0.0.1 --ui-port="$(PLAYWRIGHT_UI_PORT)"

demo-workflow demo-copilot: playwright-preflight
	@python3 "$(ROOT)/scripts/run-playwright-demo.py" --scenario "$(patsubst demo-%,%,$@)" --project "$(DEMO_PROJECT)" --web-root "$(WEB_ROOT)" --slow-mo "$(DEMO_SLOW_MO)" --pause-ms "$(DEMO_PAUSE_MS)" $(DEMO_LIVE_FLAG)

playwright-ui-integration: playwright-preflight
	@cd "$(WEB_ROOT)" && E2E_ENVIRONMENT="$(PLAYWRIGHT_ENVIRONMENT)" E2E_START_WEB=false E2E_GATE_SCOPE=none pnpm exec playwright test --project="$(PLAYWRIGHT_BROWSER)" --ui --ui-host=127.0.0.1 --ui-port="$(PLAYWRIGHT_UI_PORT)"

playwright-report: playwright-preflight
	@test -f "$(WEB_ROOT)/playwright-report/index.html" || { printf '%s\n' 'No HTML report found. Run the Playwright tests first.' >&2; exit 1; }
	@cd "$(WEB_ROOT)" && pnpm exec playwright show-report playwright-report --host=127.0.0.1 --port="$(PLAYWRIGHT_REPORT_PORT)"

playwright-list: playwright-preflight
	@cd "$(WEB_ROOT)" && E2E_START_WEB=false E2E_GATE_SCOPE=none pnpm exec playwright test --project="$(PLAYWRIGHT_BROWSER)" --list

playwright-test: playwright-preflight
	@cd "$(WEB_ROOT)" && E2E_ENVIRONMENT="$(PLAYWRIGHT_ENVIRONMENT)" E2E_START_WEB=false E2E_GATE_SCOPE=p0 pnpm exec playwright test --project="$(PLAYWRIGHT_BROWSER)" --grep=@p0

# K3s in Docker; every helper command uses its own kubeconfig and namespace.
K8S_CLUSTER ?= devflow
K8S_NAMESPACE ?= devflow-local
K8S_SERVICE ?= web
K8S_TEST_PYTHON ?= $(if $(wildcard $(ROOT)/../devflow-data-platform/seed/.venv/bin/python),$(ROOT)/../devflow-data-platform/seed/.venv/bin/python,python3)
K8S_LOCAL := python3 "$(ROOT)/scripts/local-k8s.py"
K8S_OPTIONS := --cluster "$(K8S_CLUSTER)" --namespace "$(K8S_NAMESPACE)"
.PHONY: k8s-tools k8s-create k8s-build k8s-load k8s-secrets k8s-deploy k8s-up k8s-status k8s-test k8s-ui k8s-forward k8s-k9s k8s-backup k8s-stop k8s-start k8s-check
k8s-tools:
	python3 "$(ROOT)/scripts/install-local-k8s-tools.py"
k8s-create k8s-build k8s-load k8s-secrets k8s-deploy k8s-up k8s-status k8s-test k8s-backup k8s-stop k8s-start:
	$(K8S_LOCAL) $(patsubst k8s-%,%,$@) $(K8S_OPTIONS)
k8s-ui:
	$(K8S_LOCAL) forward $(K8S_OPTIONS) --service web
k8s-forward:
	$(K8S_LOCAL) forward $(K8S_OPTIONS) --service "$(K8S_SERVICE)"
k8s-k9s:
	$(K8S_LOCAL) k9s $(K8S_OPTIONS)
k8s-check:
	$(K8S_TEST_PYTHON) "$(ROOT)/tests/kubernetes/test_local_kubernetes.py"
