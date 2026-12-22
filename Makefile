# yuzu: build and deploy the server (which also serves the webapp) with Docker.

COMPOSE ?= docker compose

.DEFAULT_GOAL := help
# The name the debug certificate is issued for: YUZU_HTTPS_HOST from .env, else the hostname.
DEBUG_HOST = $$(. ./.env && echo "$${YUZU_HTTPS_HOST:-$$(hostname)}")
DEBUG_COMPOSE = YUZU_HTTPS_HOST="$(DEBUG_HOST)" $(COMPOSE) -f compose.yaml -f compose.debug.yaml

.PHONY: help build up debug rootca down logs status test apps mingw app-windows app-windows-debug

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

up: .env data apps  ## Build the image and the applications, and (re)start the container
	$(COMPOSE) up -d --build --remove-orphans
	@$(COMPOSE) ps
	@port=$$($(COMPOSE) port yuzu 8000) && echo "yuzu: http://$$(hostname):$${port##*:}"

debug: .env data apps  ## Like up, plus HTTPS on the local network (self-signed, debug only)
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

# The Windows application is cross-compiled from Linux. It needs Rust with the Windows
# target (rustup target add x86_64-pc-windows-gnu) and the MinGW compiler. When that one
# is not installed (sudo apt install gcc-mingw-w64-x86-64), its Debian packages are
# downloaded and unpacked in app/toolchain: no root needed.
MINGW = app/toolchain/mingw
MINGW_GCC = $(MINGW)/bin/x86_64-w64-mingw32-gcc
MINGW_PACKAGES = gcc-mingw-w64-x86-64-win32 gcc-mingw-w64-x86-64-win32-runtime gcc-mingw-w64-base \
	mingw-w64-x86-64-dev mingw-w64-common binutils-mingw-w64-x86-64
export PATH := $(CURDIR)/$(MINGW)/bin:$(PATH)

$(MINGW_GCC):
	@echo "MinGW is not installed: unpacking its packages in $(MINGW)"
	@mkdir -p $(MINGW)/debs $(MINGW)/bin
	cd $(MINGW)/debs && apt-get download -q $(MINGW_PACKAGES)
	@for deb in $(MINGW)/debs/*.deb; do dpkg -x $$deb $(MINGW)/root; done
	@# the packaged tools are named ...-gcc-win32: link them under the names cargo looks for
	@cd $(MINGW)/bin && for tool in ../root/usr/bin/x86_64-w64-mingw32-*; do \
		name=$$(basename $$tool); ln -sf $$tool $${name%-win32}; \
	done

mingw:
	@command -v x86_64-w64-mingw32-gcc >/dev/null || $(MAKE) --no-print-directory $(MINGW_GCC)

WIN_TARGET = x86_64-pc-windows-gnu
WIN_RELEASE = app/target/$(WIN_TARGET)/release
# The two variants: the webapp is built in WEB_MODE, the shell with FEATURES.
VARIANTS = windows windows-debug
WEB_MODE_windows = production
FEATURES_windows = custom-protocol
WEB_MODE_windows-debug = debug
FEATURES_windows-debug = custom-protocol,allow-http

# What each variant is made from: it is built again only when one of these files changes.
WEB_SOURCES := $(shell find web/src -type f) web/index.html web/package.json web/package-lock.json \
	web/vite.config.ts web/svelte.config.js web/tsconfig.json
APP_SOURCES := app/Cargo.toml app/Cargo.lock \
	$(shell find app/native app/src-tauri -type f -not -path 'app/src-tauri/gen/*')

# Part of up and debug. Both variants: the webapp links to one or the other, depending on
# whether it is opened in HTTPS or in plain HTTP. Without the tools to build them, the
# server starts all the same and the webapp shows no link.
apps: app/dist
	@if command -v cargo >/dev/null && { command -v x86_64-w64-mingw32-gcc >/dev/null || command -v apt-get >/dev/null; }; then \
		$(MAKE) --no-print-directory app-windows app-windows-debug; \
	else \
		echo "Windows application not built: it needs Rust and MinGW (see the Makefile). The webapp will not link to it."; \
	fi

app-windows: app/dist/yuzu-windows.zip  ## Build the Windows application, for an HTTPS server; the webapp then links to it
app-windows-debug: app/dist/yuzu-windows-debug.zip  ## Same, for the webapp served in plain HTTP

# The webapp of each variant, in its own directory: the application embeds it, so one
# shared by both variants would make each build of one rebuild the other.
$(VARIANTS:%=web/dist-app-%/index.html): web/dist-app-%/index.html: $(WEB_SOURCES)
	cd web && { [ -d node_modules ] || npm ci; } && \
		VITE_CLIENT=app npx vite build --mode $(WEB_MODE_$*) --outDir dist-app-$*
	@touch $@

# TAURI_CONFIG is merged into tauri.conf.json: it points the shell at its variant's webapp.
$(VARIANTS:%=app/dist/yuzu-%.zip): app/dist/yuzu-%.zip: web/dist-app-%/index.html $(APP_SOURCES) Makefile | app/dist mingw
	cd app && TAURI_CONFIG='{"build":{"frontendDist":"../../web/dist-app-$*"}}' \
		cargo build -p yuzu --release --target $(WIN_TARGET) --features $(FEATURES_$*)
	@mkdir -p app/dist/yuzu-$*
	@cp $(WIN_RELEASE)/yuzu.exe $(WIN_RELEASE)/WebView2Loader.dll app/dist/yuzu-$*/
	@cd app/dist && rm -f yuzu-$*.zip && zip -qr yuzu-$*.zip yuzu-$*
	@echo "built: $@, which the webapp links to on its unlock screen"
