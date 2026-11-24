# Harness image for Handoff worker containers (Cloudflare Containers, linux/amd64).
# Pin the vendor CLIs exactly; never let them self-update inside the sandbox.
# Built with --platform linux/amd64 (Alchemy passes it; the platform Cloudflare runs).
FROM node:24-slim

ENV DISABLE_AUTOUPDATER=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    COPILOT_AUTO_UPDATE=false

# Codex (Rust) verifies TLS against the system CA store; node:24-slim has none.
# curl is only used below to fetch the pinned Cursor CLI package; git and zstd
# clone and snapshot repositories (repository sandbox prep); tmux hosts the
# interactive Claude Code of "Continue in Claude" (Remote Control).
# Python, build-essential and pkg-config build native modules (node-gyp, pip);
# jq, ripgrep, unzip, xz-utils, procps, less and openssh-client are everyday
# agent tools; postgresql-client, redis-tools and sqlite3 are database clients.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends \
      ca-certificates curl git tmux zstd \
      python3 python3-venv python3-pip build-essential pkg-config openssh-client \
      jq ripgrep unzip xz-utils procps less postgresql-client redis-tools sqlite3 \
    && (command -v python >/dev/null || ln -s /usr/bin/python3 /usr/local/bin/python) \
    && rm -rf /var/lib/apt/lists/*

# pip install works on Debian's externally-managed Python inside the sandbox.
ENV PIP_BREAK_SYSTEM_PACKAGES=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Claude Code (Claude Agent), Codex (parked) and GitHub Copilot CLI, from npm.
RUN npm install --global --no-fund --no-audit \
      @anthropic-ai/claude-code@2.1.330 \
      @openai/codex@0.171.0 \
      @github/copilot@1.0.114 \
    && npm cache clean --force

# Cursor CLI: the same package `curl https://cursor.com/install | bash`
# downloads, pinned to one version and checked against its SHA-256.
ARG CURSOR_AGENT_VERSION=2026.11.19-f005e9d
ARG CURSOR_AGENT_SHA256=a25986eaf0c9330aeeec599a139711cb9f267c64562d073a72b751edf5161695
RUN curl -fsSL -o /tmp/cursor-agent.tar.gz \
      "https://downloads.cursor.com/lab/${CURSOR_AGENT_VERSION}/linux/x64/agent-cli-package.tar.gz" \
    && echo "${CURSOR_AGENT_SHA256}  /tmp/cursor-agent.tar.gz" | sha256sum -c - \
    && mkdir -p /opt/cursor-agent \
    && tar --strip-components=1 -xzf /tmp/cursor-agent.tar.gz -C /opt/cursor-agent \
    && rm /tmp/cursor-agent.tar.gz \
    && ln -s /opt/cursor-agent/cursor-agent /usr/local/bin/cursor-agent \
    && cursor-agent --version

# Package managers for repository install commands (sandbox prep, agent runs):
# npm ships with Node; Bun is pinned; pnpm and Yarn come from Corepack, which
# resolves the version a repo pins in package.json "packageManager".
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install --global --no-fund --no-audit bun@1.4.5 \
    && npm cache clean --force \
    && corepack enable pnpm yarn \
    && bun --version

ENTRYPOINT ["sleep", "infinity"]
