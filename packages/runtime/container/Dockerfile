# Harness image for Handoff worker containers (Cloudflare Containers, linux/amd64).
# Pin the vendor CLIs exactly; never let them self-update inside the sandbox.
# Built with --platform linux/amd64 (Alchemy passes it; the platform Cloudflare runs).
FROM node:24-slim

ENV DISABLE_AUTOUPDATER=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

RUN npm install --global --no-fund --no-audit \
      @anthropic-ai/claude-code@2.1.329 \
      @openai/codex@0.171.0 \
    && npm cache clean --force

ENTRYPOINT ["sleep", "infinity"]
