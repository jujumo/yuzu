# yuzu: the server image, and all it is made from. The last stage is the server; the others
# build what it serves and stay out of it:
#
#   web                 the webapp the server serves
#   toolchain[-*]       the tools the applications are built with
#   web-app             the webapp the applications embed
#   build-*             each application, in /out
#   apps                the applications alone: what `make apps` copies to app/dist
#   server              the server, with the webapp and the applications
#
# The stages that build run on the machine's own architecture, whatever the image is for:
# what they give is the same for all. The Makefile passes the arguments and the signing key.

# The applications in the image. `no-app` in place of one leaves it out, and does not build it.
ARG APP_WINDOWS=build-windows
ARG APP_ANDROID=build-android
ARG APP_LINUX=build-linux
# The JDK Gradle builds the Android application with. The Makefile runs its keytool.
ARG JDK_IMAGE=eclipse-temurin:21.0.13.1_2-jdk
# Phones are arm64. x86_64 is for an emulator on a PC.
ARG ANDROID_ABI=aarch64

FROM --platform=$BUILDPLATFORM node:22-slim AS node
FROM --platform=$BUILDPLATFORM $JDK_IMAGE AS jdk

FROM node AS web-sources
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./

FROM web-sources AS web
# "debug" (make debug) turns on the webapp's debug tools
ARG WEB_MODE=production
# The build shown on the unlock screen
ARG VITE_VERSION=
RUN npm run build -- --mode "$WEB_MODE"

# The webapp does not depend on the system: one build per mode serves every application.
FROM web-sources AS web-app
# The build the applications show: the Makefile counts it to the last commit that changed
# them, so that a change elsewhere does not build them again.
ARG APP_VERSION=
RUN export VITE_CLIENT=app VITE_VERSION="$APP_VERSION" && \
    npx vite build --mode production --outDir dist-app-production && \
    npx vite build --mode debug --outDir dist-app-debug

# What every application is built with. The applications run on this system's version or a
# later one: hence an image, and not whatever the machine has.
FROM --platform=$BUILDPLATFORM ubuntu:24.04 AS toolchain
ARG RUST_VERSION=1.99.1
ARG TAURI_CLI_VERSION=2.13.1
ENV DEBIAN_FRONTEND=noninteractive RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
RUN apt-get update -q && \
    apt-get install -y -q --no-install-recommends \
        build-essential ca-certificates curl file pkg-config unzip wget zip && \
    rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/ /usr/local/
RUN curl -fsSL https://sh.rustup.rs | \
        sh -s -- -y --no-modify-path --profile minimal --default-toolchain "$RUST_VERSION"
# The Tauri CLI builds the Android and Linux applications.
RUN cargo install tauri-cli --version "$TAURI_CLI_VERSION" --locked && rm -rf "$CARGO_HOME/registry"

# Windows: cross-compiled with MinGW.
FROM toolchain AS toolchain-windows
RUN apt-get update -q && \
    apt-get install -y -q --no-install-recommends gcc-mingw-w64-x86-64-win32 && \
    rm -rf /var/lib/apt/lists/* && \
    rustup target add x86_64-pc-windows-gnu

# Android: the SDK and NDK (about 3.5 GB), which only exist for x86-64 machines. Building
# this stage accepts the Android SDK licenses.
FROM toolchain AS toolchain-android
ARG ANDROID_CMDLINE_URL=https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip
ARG ANDROID_NDK_VERSION=28.2.13676358
# The last two are what the Android Gradle plugin asks for by itself: without them here, it
# downloads them again at each build.
ARG ANDROID_PACKAGES="platform-tools platforms;android-37.0 build-tools;37.0.0 platforms;android-36 build-tools;36.0.0"
ARG ANDROID_ABI
# Every name a build may look for the SDK and the NDK under. Gradle leaves no daemon behind.
ENV JAVA_HOME=/opt/android/jdk ANDROID_HOME=/opt/android/sdk ANDROID_SDK_ROOT=/opt/android/sdk \
    NDK_HOME=/opt/android/sdk/ndk/$ANDROID_NDK_VERSION \
    ANDROID_NDK_HOME=/opt/android/sdk/ndk/$ANDROID_NDK_VERSION \
    ANDROID_NDK_ROOT=/opt/android/sdk/ndk/$ANDROID_NDK_VERSION \
    GRADLE_OPTS=-Dorg.gradle.daemon=false
ENV PATH=$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH
COPY --from=jdk /opt/java/openjdk $JAVA_HOME
RUN mkdir -p $ANDROID_HOME/cmdline-tools && \
    curl -fsSL -o /tmp/cmdline-tools.zip "$ANDROID_CMDLINE_URL" && \
    unzip -q /tmp/cmdline-tools.zip -d $ANDROID_HOME/cmdline-tools && \
    mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest && \
    rm /tmp/cmdline-tools.zip && \
    yes | sdkmanager --licenses >/dev/null && \
    sdkmanager --install $ANDROID_PACKAGES "ndk;$ANDROID_NDK_VERSION" >/dev/null && \
    rustup target add "$ANDROID_ABI-linux-android"

# Linux: the development files of the system's webview. Not cross-compiled: the application
# is for the architecture of the machine that builds it.
FROM toolchain AS toolchain-linux
RUN apt-get update -q && \
    apt-get install -y -q --no-install-recommends \
        libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
        patchelf xdg-utils && \
    rm -rf /var/lib/apt/lists/*

# Each application comes in two variants: for an HTTPS server, and "debug", which also accepts
# plain HTTP. Both are built in the same place, one after the other. What cargo and Gradle
# download and compile is kept from one build to the next (the cache mounts), outside the
# image. The three builds run at the same time and share cargo's downloads: its home is
# wholly in the cache, lock included, so that they wait for each other there. Each leaves
# its files in /out and little else, its temporary files being in memory: Docker keeps a
# layer for every build.
FROM toolchain-windows AS build-windows
ENV CARGO_HOME=/cache/cargo
WORKDIR /src
COPY app/ app/
COPY --from=web-app /web/dist-app-production web/dist-app-production
COPY --from=web-app /web/dist-app-debug web/dist-app-debug
RUN --mount=type=cache,id=yuzu-target-windows,target=/src/app/target,sharing=locked \
    --mount=type=cache,id=yuzu-cargo,target=/cache/cargo \
    --mount=type=tmpfs,target=/tmp <<'EOF'
set -eu
cd app
build() {  # name, mode of the webapp, features
    # TAURI_CONFIG is merged into tauri.conf.json: it points the shell at its variant's webapp.
    TAURI_CONFIG="{\"build\":{\"frontendDist\":\"../../web/dist-app-$2\"}}" \
        cargo build -p yuzu --release --target x86_64-pc-windows-gnu --features "$3"
    mkdir -p "/tmp/$1" /out
    cp target/x86_64-pc-windows-gnu/release/yuzu.exe \
        target/x86_64-pc-windows-gnu/release/WebView2Loader.dll "/tmp/$1/"
    (cd /tmp && zip -qr "/out/$1.zip" "$1")
}
build yuzu-windows production custom-protocol
build yuzu-windows-debug debug custom-protocol,allow-http
EOF

FROM toolchain-android AS build-android
ENV CARGO_HOME=/cache/cargo
ARG ANDROID_ABI
# A mark of the signing key, not the key: Docker does not see a secret change, and would keep
# the application signed with the previous key.
ARG ANDROID_KEY_ID=
WORKDIR /src
COPY app/ app/
COPY --from=web-app /web/dist-app-production web/dist-app-production
COPY --from=web-app /web/dist-app-debug web/dist-app-debug
# The signing key and its password are secrets: they are in no layer of any stage.
RUN --mount=type=cache,id=yuzu-target-android,target=/src/app/target,sharing=locked \
    --mount=type=cache,id=yuzu-cargo,target=/cache/cargo \
    --mount=type=cache,id=yuzu-gradle,target=/root/.gradle,sharing=locked \
    --mount=type=cache,id=yuzu-android-build,target=/src/app/src-tauri/gen/android/app/build,sharing=locked \
    --mount=type=tmpfs,target=/tmp \
    --mount=type=secret,id=android_keystore \
    --mount=type=secret,id=android_keystore_pass <<'EOF'
set -eu
if [ -s /run/secrets/android_keystore ]; then
    [ -s /run/secrets/android_keystore_pass ] || { echo "the signing key has no password"; exit 1; }
    echo "signing key: $ANDROID_KEY_ID"
    export YUZU_KEYSTORE=/run/secrets/android_keystore
    ANDROID_KEYSTORE_PASS=$(cat /run/secrets/android_keystore_pass)
else
    # Android refuses an update signed with another key: fine for a test, not for a release.
    echo "no signing key: the Android application is signed with a throwaway key"
    export YUZU_KEYSTORE=/tmp/throwaway.keystore
    ANDROID_KEYSTORE_PASS=throwaway-key
    keytool -genkeypair -keystore "$YUZU_KEYSTORE" -storepass "$ANDROID_KEYSTORE_PASS" \
        -alias yuzu -keyalg RSA -keysize 3072 -validity 36500 -dname CN=yuzu
fi
export ANDROID_KEYSTORE_PASS
cd app
build() {  # name, mode of the webapp, features
    cargo tauri android build --ci --apk --target "$ANDROID_ABI" \
        --config "{\"build\":{\"frontendDist\":\"../../web/dist-app-$2\"}}" ${3:+--features "$3"}
    mkdir -p /out
    cp src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk "/out/$1.apk"
}
build yuzu-android production ""
build yuzu-android-debug debug allow-http
EOF

# One build gives the program, which uses the webview installed on the machine, and an
# AppImage, which carries its own. The tools that assemble the AppImage are AppImages
# themselves: APPIMAGE_EXTRACT_AND_RUN lets them run without FUSE.
FROM toolchain-linux AS build-linux
ENV CARGO_HOME=/cache/cargo
WORKDIR /src
COPY app/ app/
COPY --from=web-app /web/dist-app-production web/dist-app-production
COPY --from=web-app /web/dist-app-debug web/dist-app-debug
RUN --mount=type=cache,id=yuzu-target-linux,target=/src/app/target,sharing=locked \
    --mount=type=cache,id=yuzu-cargo,target=/cache/cargo \
    --mount=type=cache,id=yuzu-tauri-tools,target=/root/.cache/tauri,sharing=locked \
    --mount=type=tmpfs,target=/tmp <<'EOF'
set -eu
# On ARM the files are named yuzu-linux-arm64, so that a server can offer both architectures.
case "$(uname -m)" in aarch64 | arm64) name=yuzu-linux-arm64 ;; *) name=yuzu-linux ;; esac
cd app
build() {  # name, mode of the webapp, features
    rm -rf target/release/bundle/appimage
    APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true cargo tauri build --ci --bundles appimage \
        --config "{\"build\":{\"frontendDist\":\"../../web/dist-app-$2\"},\"bundle\":{\"active\":true}}" \
        ${3:+--features "$3"}
    mkdir -p "/tmp/$1" /out
    cp target/release/yuzu "/tmp/$1/"
    tar -czf "/out/$1.tar.gz" -C /tmp "$1"
    cp target/release/bundle/appimage/*.AppImage "/out/$1.AppImage"
}
build "$name" production ""
build "$name-debug" debug allow-http
EOF

# Nothing, in place of an application that is left out.
FROM scratch AS no-app
WORKDIR /out

# Applications built elsewhere, such as the Linux one of another architecture: empty, unless
# the build is given a directory under this name (--build-context apps-extra=<directory>).
FROM scratch AS apps-extra

FROM $APP_WINDOWS AS chosen-windows
FROM $APP_ANDROID AS chosen-android
FROM $APP_LINUX AS chosen-linux

FROM scratch AS apps
COPY --from=chosen-windows /out/ /
COPY --from=chosen-android /out/ /
COPY --from=chosen-linux /out/ /
COPY --from=apps-extra / /

# The server, which also serves the webapp and the applications
FROM python:3.13-slim AS server
COPY server/pyproject.toml /app/
COPY server/yuzu_server /app/yuzu_server
RUN pip install --no-cache-dir /app
COPY --from=web /web/dist /srv/web
VOLUME /data
# The installed applications the webapp links to, maybe none. Their debug variants are for
# plain HTTP and the self-signed HTTPS of make debug: only make up and make debug ask for them.
ARG DEBUG_APPS=
RUN --mount=type=bind,from=apps,target=/apps mkdir /downloads && \
    for file in /apps/yuzu-*; do \
        case "$file" in *-debug.*) [ -n "$DEBUG_APPS" ] || continue ;; esac; \
        [ ! -e "$file" ] || cp "$file" /downloads/; \
    done
EXPOSE 8000
CMD ["yuzu_server", "--data_dir", "/data", "--static_dir", "/srv/web", "--downloads_dir", "/downloads"]
