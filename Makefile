# yuzu: build and deploy the server (which also serves the webapp) and the applications,
# with Docker. The machine needs no other tool: the Dockerfile holds them all.

COMPOSE ?= docker compose
# The build shown on the unlock screen: the last version tag, plus the commits since and the
# commit when there are some, plus "-dirty" with uncommitted changes.
VITE_VERSION ?= $(shell git describe --tags --always --dirty)
# The same for the applications, counted to the last commit that changed what they are made
# of: a change elsewhere leaves it as it is, and Docker does not build them again.
APP_SOURCES = web app Dockerfile
APP_VERSION ?= $(shell git describe --tags --always $$(git log -1 --format=%H -- $(APP_SOURCES)))$(shell \
	git diff --quiet HEAD -- $(APP_SOURCES) 2>/dev/null; [ $$? -ne 1 ] || echo -dirty)

.DEFAULT_GOAL := help
# The name the debug certificate is issued for: YUZU_HTTPS_HOST from .env, else the hostname.
DEBUG_HOST = $$(. ./.env && echo "$${YUZU_HTTPS_HOST:-$$(hostname)}")
DEBUG_COMPOSE = YUZU_HTTPS_HOST="$(DEBUG_HOST)" $(COMPOSE) -f compose.yaml -f compose.debug.yaml

.PHONY: help build image up debug rootca down logs status test \
	apps app-windows app-android app-linux android-key signing

help:  ## Show this help
	@grep -E '^[a-z.-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-18s %s\n", $$1, $$2}'

.env:  ## Create the configuration, with your user as the owner of the files
	@sed -e "s/^YUZU_UID=.*/YUZU_UID=$$(id -u)/" \
	     -e "s/^YUZU_GID=.*/YUZU_GID=$$(id -g)/" .env.example > .env
	@echo ".env created"

data:
	@mkdir -p data

# The applications to build, which the image then carries: APPS="windows linux" picks some,
# APPS= none. Their first build downloads their tools (about 6 GB) and compiles everything;
# the next ones only redo what changed. Android is left out on ARM: its tools are for x86-64.
APPS ?= windows $(if $(filter aarch64 arm64,$(shell uname -m)),,android) linux
# A directory of applications built elsewhere, which the image carries too: the Linux
# application of another architecture, which this machine cannot build.
EXTRA_APPS ?=
# More options for docker buildx build, such as --cache-from and --cache-to.
BUILD_FLAGS ?=
# "debug" turns on the webapp's debug tools (make debug sets it).
WEB_MODE ?= production
# The Android application is built for phones (aarch64). x86_64 is for an emulator on a PC.
ANDROID_ABI ?=

# The key the Android application is signed with. Keep a copy: Android refuses an update
# signed with another key, until the application is uninstalled. Its password is not in the
# repository: it comes from the environment, else from ANDROID_KEYSTORE_PASS in .env. With a
# password, the key is created if there is none, and Docker gets both as secrets: they are
# in no image. Without one, the application is signed with a key thrown away after the build.
ANDROID_KEYSTORE ?= app/android.keystore
ANDROID_KEYSTORE_PASS ?= $(shell [ -f .env ] && . ./.env && printf %s "$$ANDROID_KEYSTORE_PASS")
export ANDROID_KEYSTORE_PASS
comma = ,
SECRETS = $(if $(and $(filter android,$(APPS)),$(ANDROID_KEYSTORE_PASS)), \
	--secret id=android_keystore$(comma)src=$(ANDROID_KEYSTORE) \
	--secret id=android_keystore_pass$(comma)env=ANDROID_KEYSTORE_PASS)
# A mark of the key, which is not the key: Docker builds again when it changes.
ANDROID_KEY_ID = $(if $(SECRETS),$(shell sha256sum $(ANDROID_KEYSTORE) | cut -c 1-16))
# The JDK the Dockerfile builds the Android application with: its keytool makes the key.
JDK_IMAGE = $(shell sed -n 's/^ARG JDK_IMAGE=//p' Dockerfile)

android-key: $(ANDROID_KEYSTORE)  ## Create the key the Android application is signed with, if there is none

$(ANDROID_KEYSTORE):
	@[ -n "$$ANDROID_KEYSTORE_PASS" ] || { \
		echo "ANDROID_KEYSTORE_PASS is not set: choose a password (6 characters or more) and put it in .env"; exit 1; }
	docker run --rm --user $$(id -u):$$(id -g) -e ANDROID_KEYSTORE_PASS -v "$(abspath $(dir $@)):/key" $(JDK_IMAGE) \
		keytool -genkeypair -keystore /key/$(notdir $@) -storepass:env ANDROID_KEYSTORE_PASS -alias yuzu \
		-keyalg RSA -keysize 3072 -validity 36500 -dname "CN=yuzu"
	@echo "signing key created: $@ (keep a copy of it, and of its password)"

# Before each build that may hold the Android application.
signing:
	@[ -z "$(filter android,$(APPS))" ] || \
	if [ -n "$$ANDROID_KEYSTORE_PASS" ]; then \
		$(MAKE) -s $(ANDROID_KEYSTORE); \
	elif [ -f $(ANDROID_KEYSTORE) ]; then \
		echo "ANDROID_KEYSTORE_PASS is not set: it is the password of $(ANDROID_KEYSTORE)"; exit 1; \
	else \
		echo "ANDROID_KEYSTORE_PASS is not set: the Android application is signed with a throwaway key"; \
	fi

# One Docker build gives everything: the targets below ask for a part of it (--target) or
# for another place to put it. The Dockerfile says what each argument is for.
no_app = $(if $(filter $(1),$(APPS)),,--build-arg $(2)=no-app)
DOCKER_BUILD = docker buildx build \
	--build-arg VITE_VERSION=$(VITE_VERSION) --build-arg APP_VERSION=$(APP_VERSION) --build-arg WEB_MODE=$(WEB_MODE) \
	$(call no_app,windows,APP_WINDOWS) $(call no_app,android,APP_ANDROID) $(call no_app,linux,APP_LINUX) \
	$(if $(ANDROID_ABI),--build-arg ANDROID_ABI=$(ANDROID_ABI)) \
	$(SECRETS) $(if $(ANDROID_KEY_ID),--build-arg ANDROID_KEY_ID=$(ANDROID_KEY_ID)) \
	$(if $(EXTRA_APPS),--build-context apps-extra=$(EXTRA_APPS)) $(BUILD_FLAGS)

# The image that compose.yaml starts. It carries both variants of each application: the
# webapp links to one or the other, depending on whether it is opened in HTTPS or in plain HTTP.
LOCAL_IMAGE = yuzu:local

build: signing  ## Build the Docker image: webapp, server and applications
	$(DOCKER_BUILD) --build-arg DEBUG_APPS=1 --load -t $(LOCAL_IMAGE) .

# The image for several architectures, without the debug variants of the applications. It
# needs docker buildx with a builder for these platforms (QEMU for the foreign ones). Several
# platforms do not fit in the local Docker: without PUSH=1 this only checks that the image builds.
IMAGE ?= yuzu
PLATFORMS ?= linux/amd64,linux/arm64
image: signing  ## Build the image for x86-64 and ARM; PUSH=1 pushes it to IMAGE, tagged with the build and latest
	$(DOCKER_BUILD) --platform $(PLATFORMS) -t $(IMAGE):$(VITE_VERSION) -t $(IMAGE):latest $(if $(PUSH),--push) .

up: .env data build  ## Build the image and (re)start the container
	$(COMPOSE) up -d --remove-orphans
	@$(COMPOSE) ps
	@port=$$($(COMPOSE) port yuzu 8000) && echo "yuzu: http://$$(hostname):$${port##*:}"

debug: WEB_MODE = debug
debug: .env data build  ## Like up, plus HTTPS on the local network (self-signed, debug only)
	$(DEBUG_COMPOSE) up -d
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

# The applications are in the image, where the webapp links to them. These targets copy them
# to app/dist as well, each in its two variants: for an HTTPS server, and "debug", which also
# accepts a server in plain HTTP.
apps: signing  ## Build the applications and copy them to app/dist
	$(DOCKER_BUILD) --target apps --output type=local,dest=app/dist .

app-windows:  ## Build the Windows application alone, and copy it to app/dist
app-android:  ## Same for the Android application
app-linux:  ## Same for the Linux application (program and AppImage), for this machine's architecture
app-windows app-android app-linux: app-%:
	@$(MAKE) --no-print-directory apps APPS=$*
