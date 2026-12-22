# yuzu: build and deploy the server (which also serves the webapp) with Docker.

COMPOSE ?= docker compose

.DEFAULT_GOAL := help
# The name the debug certificate is issued for: YUZU_HTTPS_HOST from .env, else the hostname.
DEBUG_HOST = $$(. ./.env && echo "$${YUZU_HTTPS_HOST:-$$(hostname)}")
DEBUG_COMPOSE = YUZU_HTTPS_HOST="$(DEBUG_HOST)" $(COMPOSE) -f compose.yaml -f compose.debug.yaml

.PHONY: help build up debug rootca down logs status test

help:  ## Show this help
	@grep -E '^[a-z.]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-8s %s\n", $$1, $$2}'

.env:  ## Create the configuration, with your user as the owner of the files
	@sed -e "s/^YUZU_UID=.*/YUZU_UID=$$(id -u)/" \
	     -e "s/^YUZU_GID=.*/YUZU_GID=$$(id -g)/" .env.example > .env
	@echo ".env created"

data:
	@mkdir -p data

build: .env  ## Build the Docker image (webapp + server)
	$(COMPOSE) build

up: .env data  ## Build the image and (re)start the container
	$(COMPOSE) up -d --build --remove-orphans
	@$(COMPOSE) ps
	@port=$$($(COMPOSE) port yuzu 8000) && echo "yuzu: http://$$(hostname):$${port##*:}"

debug: .env data  ## Like up, plus HTTPS on the local network (self-signed, debug only)
	$(DEBUG_COMPOSE) up -d --build
	@$(DEBUG_COMPOSE) ps
	@port=$$($(DEBUG_COMPOSE) port caddy 443) && echo "yuzu: https://$(DEBUG_HOST):$${port##*:}"
	@echo "first time on a client: make rootca, then install yuzu-debug-root.crt on it"

rootca:  ## Export the debug authority's certificate, to install on each client
	$(DEBUG_COMPOSE) cp caddy:/data/caddy/pki/authorities/local/root.crt yuzu-debug-root.crt

down:  ## Stop and remove the containers; ./data is left untouched
	$(COMPOSE) down --remove-orphans

logs:  ## Follow the server logs
	$(COMPOSE) logs -f

status:  ## Show the container status
	@$(COMPOSE) ps

test:  ## Run the server and webapp tests (outside Docker)
	cd server && { [ -x .venv/bin/pytest ] || { python3 -m venv .venv && .venv/bin/pip install -q -e '.[test]'; }; } && .venv/bin/pytest -q
	cd web && { [ -d node_modules ] || npm ci; } && npm test && npm run check
