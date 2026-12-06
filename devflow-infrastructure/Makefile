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
.PHONY: playwright playwright-preflight playwright-ui playwright-ui-integration playwright-report playwright-list playwright-test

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
	  '  playwright-ui Open Playwright web UI with mocked UI tests (port 8082)' \
	  '                Starts the local web app on port 4173; Docker is not required' \
	  '  playwright-ui-integration Open the real-stack test UI; uses exported E2E settings' \
	  '  playwright-report Open the latest HTML report (port 9323)' \
	  '  playwright-list   List the 100 integration cases without running them' \
	  '  playwright-test   Run the integrated P0 release gate' \
	  '  playwright        Alias for playwright-ui' \
	  '' \
	  'Examples: make up | make logs GROUP=ai | make down GROUP=web' \
	  'Legacy adoption: make up ADOPT_LEGACY=1'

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

playwright-ui-integration: playwright-preflight
	@cd "$(WEB_ROOT)" && E2E_ENVIRONMENT="$(PLAYWRIGHT_ENVIRONMENT)" E2E_START_WEB=false E2E_GATE_SCOPE=none pnpm exec playwright test --project="$(PLAYWRIGHT_BROWSER)" --ui --ui-host=127.0.0.1 --ui-port="$(PLAYWRIGHT_UI_PORT)"

playwright-report: playwright-preflight
	@test -f "$(WEB_ROOT)/playwright-report/index.html" || { printf '%s\n' 'No HTML report found. Run the Playwright tests first.' >&2; exit 1; }
	@cd "$(WEB_ROOT)" && pnpm exec playwright show-report playwright-report --host=127.0.0.1 --port="$(PLAYWRIGHT_REPORT_PORT)"

playwright-list: playwright-preflight
	@cd "$(WEB_ROOT)" && E2E_START_WEB=false E2E_GATE_SCOPE=none pnpm exec playwright test --project="$(PLAYWRIGHT_BROWSER)" --list

playwright-test: playwright-preflight
	@cd "$(WEB_ROOT)" && E2E_ENVIRONMENT="$(PLAYWRIGHT_ENVIRONMENT)" E2E_START_WEB=false E2E_GATE_SCOPE=p0 pnpm exec playwright test --project="$(PLAYWRIGHT_BROWSER)" --grep=@p0
