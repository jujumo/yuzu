# yuzu: build and deploy the server (which also serves the webapp) with Docker.

COMPOSE ?= docker compose

.DEFAULT_GOAL := help
# The name the debug certificate is issued for: YUZU_HTTPS_HOST from .env, else the hostname.
DEBUG_HOST = $$(. ./.env && echo "$${YUZU_HTTPS_HOST:-$$(hostname)}")
DEBUG_COMPOSE = YUZU_HTTPS_HOST="$(DEBUG_HOST)" $(COMPOSE) -f compose.yaml -f compose.debug.yaml

.PHONY: help build up debug rootca down logs status test app-windows app-windows-debug

help:  ## Show this help
	@grep -E '^[a-z.-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-18s %s\n", $$1, $$2}'

.env:  ## Create the configuration, with your user as the owner of the files
	@sed -e "s/^YUZU_UID=.*/YUZU_UID=$$(id -u)/" \
	     -e "s/^YUZU_GID=.*/YUZU_GID=$$(id -g)/" .env.example > .env
	@echo ".env created"

data:
	@mkdir -p data

# Mounted in the container: created here, so that it belongs to you and not to root.
app/dist:
	@mkdir -p app/dist

build: .env  ## Build the Docker image (webapp + server)
	$(COMPOSE) build

up: .env data app/dist  ## Build the image and (re)start the container
	$(COMPOSE) up -d --build --remove-orphans
	@$(COMPOSE) ps
	@port=$$($(COMPOSE) port yuzu 8000) && echo "yuzu: http://$$(hostname):$${port##*:}"

debug: .env data app/dist  ## Like up, plus HTTPS on the local network (self-signed, debug only)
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

test:  ## Run the server, webapp and application tests (outside Docker)
	cd server && { [ -x .venv/bin/pytest ] || { python3 -m venv .venv && .venv/bin/pip install -q -e '.[test]'; }; } && .venv/bin/pytest -q
	cd web && { [ -d node_modules ] || npm ci; } && npm test && npm run check
	cd app && cargo test -q -p yuzu_native

# The Windows application is cross-compiled from Linux, once:
#   sudo apt install gcc-mingw-w64-x86-64 && rustup target add x86_64-pc-windows-gnu
WIN_TARGET = x86_64-pc-windows-gnu
WIN_RELEASE = app/target/$(WIN_TARGET)/release
app-windows: WEB_MODE = production
app-windows: FEATURES = custom-protocol
app-windows-debug: WEB_MODE = debug
app-windows-debug: FEATURES = custom-protocol,allow-http

app-windows:  ## Build the Windows application, for an HTTPS server; the webapp then links to it
app-windows-debug:  ## Same, for the webapp served in plain HTTP
app-windows app-windows-debug:
	@command -v x86_64-w64-mingw32-gcc >/dev/null || { echo "missing compiler: sudo apt install gcc-mingw-w64-x86-64"; exit 1; }
	cd web && { [ -d node_modules ] || npm ci; } && npm run build:app -- --mode $(WEB_MODE)
	cd app && cargo build -p yuzu --release --target $(WIN_TARGET) --features $(FEATURES)
	@mkdir -p app/dist/$(@:app-%=yuzu-%)
	@cp $(WIN_RELEASE)/yuzu.exe $(WIN_RELEASE)/WebView2Loader.dll app/dist/$(@:app-%=yuzu-%)/
	@cd app/dist && rm -f $(@:app-%=yuzu-%).zip && zip -qr $(@:app-%=yuzu-%).zip $(@:app-%=yuzu-%)
	@echo "built: app/dist/$(@:app-%=yuzu-%).zip, which the webapp links to on its unlock screen"
