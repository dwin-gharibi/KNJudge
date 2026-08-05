# ---------------------------------------------------------------------------
# A thin Makefile for people who reach for `make` before anything else.
#
# Everything here delegates to the Taskfile or to npm, so there is exactly one
# definition of each command and the two entry points cannot drift apart.
#
#   make help       list the targets
#   make up         bring the stack up
#   make check      everything CI runs
# ---------------------------------------------------------------------------

.DEFAULT_GOAL := help
.PHONY: help install dev worker test test-unit test-e2e lint verify check \
        migrate provision up down logs clean media diagrams smoke

COMPOSE := docker compose -f infra/docker/compose.yaml
SCALE    ?= lab
WORKERS  ?= 2

help: ## List the available targets
	@grep -hE '^[a-z][a-z-]*:.*?## ' $(MAKEFILE_LIST) \
	  | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[1m%-14s\033[0m %s\n", $$1, $$2}'

install: ## Install dependencies exactly as the lockfile pins them
	npm ci

dev: ## Run the API with a file watcher
	npm run dev

worker: ## Run a judge worker against a local API
	npm run worker

lint: ## ESLint and Stylelint
	npm run lint

verify: ## Check routes, docs and the assertion catalogue agree
	npm run verify

test-unit: ## Unit tests — no database needed
	npm run test:unit

test: ## Unit and integration tests
	npm test

test-e2e: ## End-to-end tests in a real browser
	npm run test:e2e

check: lint verify test test-e2e ## Everything CI runs

migrate: ## Apply pending migrations
	npm run migrate

provision: ## Fill the database with the catalogue and a cohort
	./scripts/provision.sh --scale $(SCALE)

up: ## Bring the whole stack up
	$(COMPOSE) up -d --build --scale worker=$(WORKERS)
	@for i in $$(seq 1 90); do \
	  curl -fsS http://localhost:4000/api/health >/dev/null 2>&1 && \
	    { echo "KNJudge is on http://localhost:4000"; exit 0; }; \
	  sleep 1; \
	done; \
	echo "the API did not become healthy" >&2; $(COMPOSE) logs --tail 40 api; exit 1

down: ## Tear the stack down, keeping the database volume
	$(COMPOSE) down

logs: ## Follow the stack's logs
	$(COMPOSE) logs -f --tail 100

clean: ## Tear the stack down and delete the database volume
	$(COMPOSE) down -v

smoke: ## Probe a running deployment
	npm run smoke

media: ## Recapture every screenshot and demo recording
	node scripts/capture-demo.js
