# yuzu: build and deploy the server (which also serves the webapp) with Docker.

COMPOSE ?= docker compose
# The build shown on the unlock screen: the last version tag, plus the commits since and the
# commit when there are some, plus "-dirty" with uncommitted changes. Vite and compose.yaml read it.
VITE_VERSION ?= $(shell git describe --tags --always --dirty)
export VITE_VERSION

.DEFAULT_GOAL := help
# The name the debug certificate is issued for: YUZU_HTTPS_HOST from .env, else the hostname.
DEBUG_HOST = $$(. ./.env && echo "$${YUZU_HTTPS_HOST:-$$(hostname)}")
DEBUG_COMPOSE = YUZU_HTTPS_HOST="$(DEBUG_HOST)" $(COMPOSE) -f compose.yaml -f compose.debug.yaml

.PHONY: help build image up debug rootca down logs status test apps mingw app-windows app-windows-debug \
	tauri-cli android-sdk android-toolchain-id app-android app-android-debug \
	linux-deps app-linux app-linux-debug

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

# The image for several architectures, with the applications found in app/dist. It needs docker
# buildx with a builder for these platforms (QEMU for the foreign ones). Several platforms do
# not fit in the local Docker: without PUSH=1 this only checks that the image builds.
IMAGE ?= yuzu
PLATFORMS ?= linux/amd64,linux/arm64
image:  ## Build the image for x86-64 and ARM; PUSH=1 pushes it to IMAGE, tagged with the build and latest
	docker buildx build --platform $(PLATFORMS) --build-arg VITE_VERSION=$(VITE_VERSION) \
		-t $(IMAGE):$(VITE_VERSION) -t $(IMAGE):latest $(if $(PUSH),--push) .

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
WIN_VARIANTS = windows windows-debug
ANDROID_VARIANTS = android android-debug
# The Linux application is built for the machine it is built on: on ARM its files are named
# yuzu-linux-arm64, so that a server can offer both architectures.
LINUX = linux$(if $(filter aarch64 arm64,$(shell uname -m)),-arm64)
LINUX_VARIANTS = $(LINUX) $(LINUX)-debug
VARIANTS = $(WIN_VARIANTS) $(ANDROID_VARIANTS) $(LINUX_VARIANTS)
WEB_MODE_windows = production
FEATURES_windows = custom-protocol
WEB_MODE_windows-debug = debug
FEATURES_windows-debug = custom-protocol,allow-http
WEB_MODE_android = production
FEATURES_android =
WEB_MODE_android-debug = debug
FEATURES_android-debug = allow-http
WEB_MODE_$(LINUX) = production
FEATURES_$(LINUX) =
WEB_MODE_$(LINUX)-debug = debug
FEATURES_$(LINUX)-debug = allow-http

# What each variant is made from: it is built again only when one of these files changes.
WEB_SOURCES := $(shell find web/src -type f) web/index.html web/package.json web/package-lock.json \
	web/vite.config.ts web/svelte.config.js web/tsconfig.json
APP_SOURCES := app/Cargo.toml app/Cargo.lock \
	$(shell find app/native app/src-tauri -type f -not -path 'app/src-tauri/gen/*') \
	$(shell git ls-files app/src-tauri/gen/android 2>/dev/null)

# Part of up and debug. Both variants of each application: the webapp links to one or the
# other, depending on whether it is opened in HTTPS or in plain HTTP. Without the tools to
# build an application, the server starts all the same and the webapp does not link to it.
apps: app/dist
	@if command -v cargo >/dev/null && { command -v x86_64-w64-mingw32-gcc >/dev/null || command -v apt-get >/dev/null; }; then \
		$(MAKE) --no-print-directory app-windows app-windows-debug; \
	else \
		echo "Windows application not built: it needs Rust and MinGW (see the Makefile). The webapp will not link to it."; \
	fi
	@if command -v cargo >/dev/null && [ -x $(TAURI) ] && [ -x $(ANDROID_SDKMANAGER) ]; then \
		$(MAKE) --no-print-directory app-android app-android-debug; \
	else \
		echo "Android application not built: run make android-sdk first. The webapp will not link to it."; \
	fi
	@if command -v cargo >/dev/null && [ -x $(TAURI) ] && $(LINUX_HAS_DEPS); then \
		$(MAKE) --no-print-directory app-linux app-linux-debug; \
	else \
		echo "Linux application not built: run make linux-deps and make tauri-cli first. The webapp will not link to it."; \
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
$(WIN_VARIANTS:%=app/dist/yuzu-%.zip): app/dist/yuzu-%.zip: web/dist-app-%/index.html $(APP_SOURCES) Makefile | app/dist mingw
	cd app && TAURI_CONFIG='{"build":{"frontendDist":"../../web/dist-app-$*"}}' \
		cargo build -p yuzu --release --target $(WIN_TARGET) --features $(FEATURES_$*)
	@mkdir -p app/dist/yuzu-$*
	@cp $(WIN_RELEASE)/yuzu.exe $(WIN_RELEASE)/WebView2Loader.dll app/dist/yuzu-$*/
	@cd app/dist && rm -f yuzu-$*.zip && zip -qr yuzu-$*.zip yuzu-$*
	@echo "built: $@, which the webapp links to on its unlock screen"

# The Tauri CLI builds the Android and Linux applications. TAURI_ROOT may point at a copy
# shared by several working copies.
TAURI_ROOT ?= $(CURDIR)/app/toolchain/tauri
TAURI = $(TAURI_ROOT)/bin/cargo-tauri

tauri-cli:  ## Install the Tauri CLI, which builds the Android and Linux applications (no root needed)
	@[ -x $(TAURI) ] || cargo install tauri-cli --version '^2' --locked --root $(TAURI_ROOT)

# The Android application is built with the Android SDK and NDK, a JDK that Gradle accepts
# and the Tauri CLI. None of them is installed by `make up`: `make android-sdk` downloads
# them, once (about 3.5 GB), without root. ANDROID_TOOLCHAIN may point at a copy shared by
# several working copies.
ANDROID_TOOLCHAIN ?= $(CURDIR)/app/toolchain/android
ANDROID_JDK_URL = https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_linux_hotspot_21.0.13.1_2.tar.gz
ANDROID_CMDLINE_URL = https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip
ANDROID_NDK_VERSION = 28.2.13676358
ANDROID_PACKAGES = platform-tools platforms;android-37.0 build-tools;37.0.0 ndk;$(ANDROID_NDK_VERSION)
ANDROID_SDK = $(ANDROID_TOOLCHAIN)/sdk
ANDROID_SDKMANAGER = $(ANDROID_SDK)/cmdline-tools/latest/bin/sdkmanager
# Every name a machine may already point at another SDK with: Gradle refuses two different ones.
ANDROID_NDK = $(ANDROID_SDK)/ndk/$(ANDROID_NDK_VERSION)
ANDROID_ENV = JAVA_HOME=$(ANDROID_TOOLCHAIN)/jdk ANDROID_HOME=$(ANDROID_SDK) ANDROID_SDK_ROOT=$(ANDROID_SDK) \
	NDK_HOME=$(ANDROID_NDK) ANDROID_NDK_HOME=$(ANDROID_NDK) ANDROID_NDK_ROOT=$(ANDROID_NDK) \
	PATH="$(TAURI_ROOT)/bin:$$PATH"

# Changes when what android-sdk downloads does: what a cache of ANDROID_TOOLCHAIN is named after.
android-toolchain-id:
	@echo '$(ANDROID_JDK_URL) $(ANDROID_CMDLINE_URL) $(ANDROID_PACKAGES)' | sha256sum | cut -c 1-16

android-sdk: tauri-cli  ## Download what the Android application is built with (about 3.5 GB); accepts the Android SDK licenses
	@mkdir -p $(ANDROID_TOOLCHAIN)/jdk $(ANDROID_SDK)/cmdline-tools
	@[ -x $(ANDROID_TOOLCHAIN)/jdk/bin/java ] || { echo "downloading the JDK"; \
		curl -fsSL "$(ANDROID_JDK_URL)" | tar -xz -C $(ANDROID_TOOLCHAIN)/jdk --strip-components 1; }
	@[ -x $(ANDROID_SDKMANAGER) ] || { echo "downloading the Android command-line tools"; \
		curl -fsSL -o $(ANDROID_TOOLCHAIN)/cmdline-tools.zip "$(ANDROID_CMDLINE_URL)" && \
		unzip -q -o $(ANDROID_TOOLCHAIN)/cmdline-tools.zip -d $(ANDROID_SDK)/cmdline-tools && \
		rm -rf $(ANDROID_SDK)/cmdline-tools/latest $(ANDROID_TOOLCHAIN)/cmdline-tools.zip && \
		mv $(ANDROID_SDK)/cmdline-tools/cmdline-tools $(ANDROID_SDK)/cmdline-tools/latest; }
	@yes | $(ANDROID_ENV) $(ANDROID_SDKMANAGER) --licenses >/dev/null
	$(ANDROID_ENV) $(ANDROID_SDKMANAGER) --install $(ANDROID_PACKAGES:%="%") | grep -v '^\[' || true
	rustup target add aarch64-linux-android
	@echo "ready: make app-android, make app-android-debug"

app-android: app/dist/yuzu-android.apk  ## Build the Android application, for an HTTPS server; the webapp then links to it
app-android-debug: app/dist/yuzu-android-debug.apk  ## Same, for a server in plain HTTP

# The key the applications are signed with. Keep a copy: Android refuses an update signed
# with another key, until the application is uninstalled. Its password is not in the
# repository: it comes from the environment, else from ANDROID_KEYSTORE_PASS in .env.
ANDROID_KEYSTORE ?= $(CURDIR)/app/android.keystore
ANDROID_KEYSTORE_PASS ?= $(shell [ -f .env ] && . ./.env && printf %s "$$ANDROID_KEYSTORE_PASS")
export ANDROID_KEYSTORE_PASS
ANDROID_NEEDS_PASS = [ -n "$$ANDROID_KEYSTORE_PASS" ] || { \
	echo "ANDROID_KEYSTORE_PASS is not set: choose a password (6 characters or more) and put it in .env"; exit 1; }
$(ANDROID_KEYSTORE):
	@$(ANDROID_NEEDS_PASS)
	$(ANDROID_TOOLCHAIN)/jdk/bin/keytool -genkeypair -keystore $@ -storepass:env ANDROID_KEYSTORE_PASS -alias yuzu \
		-keyalg RSA -keysize 3072 -validity 36500 -dname "CN=yuzu"
	@echo "signing key created: $@ (keep a copy of it, and of its password)"

# Phones are arm64. x86_64 is for an emulator on a PC.
ANDROID_ABI ?= aarch64
ANDROID_APK = app/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk

# Both variants are built in the same place, one after the other.
$(ANDROID_VARIANTS:%=app/dist/yuzu-%.apk): app/dist/yuzu-%.apk: web/dist-app-%/index.html $(APP_SOURCES) Makefile | app/dist $(ANDROID_KEYSTORE)
	@[ -x $(TAURI) ] && [ -x $(ANDROID_SDKMANAGER) ] || { echo "the Android tools are missing: run make android-sdk first"; exit 1; }
	@$(ANDROID_NEEDS_PASS)
	cd app && $(ANDROID_ENV) YUZU_KEYSTORE=$(ANDROID_KEYSTORE) cargo tauri android build --ci --apk --target $(ANDROID_ABI) \
		--config '{"build":{"frontendDist":"../../web/dist-app-$*"}}' $(if $(FEATURES_$*),--features $(FEATURES_$*))
	@cp $(ANDROID_APK) $@
	@echo "built: $@, which the webapp links to on its unlock screen"

# The Linux application is built on Linux, for the same architecture, with the Tauri CLI
# and the development files of the system's webview (make linux-deps, which needs root).
# It comes in two forms: the program alone, which uses the webview installed on the
# machine, and an AppImage, which carries its own. Both are tied to the system they are
# built on: they run on that version of the distribution or a later one.
LINUX_PACKAGES = libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev \
	libayatana-appindicator3-dev librsvg2-dev patchelf
LINUX_HAS_DEPS = pkg-config --exists webkit2gtk-4.1 2>/dev/null
LINUX_RELEASE = app/target/release

linux-deps:  ## Install the system packages the Linux application is built with (Debian, Ubuntu; uses sudo)
	sudo apt-get update -q
	sudo apt-get install -y -q --no-install-recommends $(LINUX_PACKAGES)

app-linux: app/dist/yuzu-$(LINUX).tar.gz  ## Build the Linux application (program and AppImage), for an HTTPS server; the webapp then links to it
app-linux-debug: app/dist/yuzu-$(LINUX)-debug.tar.gz  ## Same, for a server in plain HTTP

# One build gives the program and its AppImage. The tools that assemble the AppImage are
# AppImages themselves: APPIMAGE_EXTRACT_AND_RUN lets them run where FUSE is missing.
$(LINUX_VARIANTS:%=app/dist/yuzu-%.tar.gz): app/dist/yuzu-%.tar.gz: web/dist-app-%/index.html $(APP_SOURCES) Makefile | app/dist
	@[ -x $(TAURI) ] || { echo "the Tauri CLI is missing: run make tauri-cli first"; exit 1; }
	@$(LINUX_HAS_DEPS) || { echo "the webview's development files are missing: run make linux-deps first"; exit 1; }
	@rm -rf $(LINUX_RELEASE)/bundle/appimage
	cd app && PATH="$(TAURI_ROOT)/bin:$$PATH" APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true \
		cargo tauri build --ci --bundles appimage \
		--config '{"build":{"frontendDist":"../../web/dist-app-$*"},"bundle":{"active":true}}' \
		$(if $(FEATURES_$*),--features $(FEATURES_$*))
	@rm -rf app/dist/yuzu-$* && mkdir -p app/dist/yuzu-$*
	@cp $(LINUX_RELEASE)/yuzu app/dist/yuzu-$*/
	@tar -czf $@ -C app/dist yuzu-$*
	@cp $(LINUX_RELEASE)/bundle/appimage/*.AppImage app/dist/yuzu-$*.AppImage
	@echo "built: $@ and app/dist/yuzu-$*.AppImage, which the webapp links to on its unlock screen"
