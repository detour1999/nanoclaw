# NanoClaw Agent Container
# Runs Claude Agent SDK in isolated Linux VM with browser automation

FROM node:22-slim

# Install system dependencies for Chromium
RUN apt-get update && apt-get install -y \
    chromium \
    fonts-liberation \
    fonts-noto-cjk \
    fonts-noto-color-emoji \
    libgbm1 \
    libnss3 \
    libatk-bridge2.0-0 \
    libgtk-3-0 \
    libx11-xcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxrandr2 \
    libasound2 \
    libpangocairo-1.0-0 \
    libcups2 \
    libdrm2 \
    libxshmfence1 \
    curl \
    git \
    && rm -rf /var/lib/apt/lists/*

# Set Chromium path for agent-browser
ENV AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium

# Install agent-browser and claude-code globally
RUN npm install -g agent-browser @anthropic-ai/claude-code netlify-cli

# Install artifact-host CLI
RUN ARCH=$(uname -m) && \
    if [ "$ARCH" = "x86_64" ]; then AH_ARCH="linux-amd64"; else AH_ARCH="linux-arm64"; fi && \
    curl -fsSL "https://artifacts.koala-skate.ts.net/download/artifact-host-${AH_ARCH}" -o /usr/local/bin/artifact-host && \
    chmod +x /usr/local/bin/artifact-host

# artifact-host server URL
ENV ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net

# mise: per-project toolchain manager. Needed by repos that pin tool versions in
# mise.toml — the blog upgrade script bumps its Hugo pin and must verify the
# build against that exact version, which a fixed vendored binary cannot do.
# Installed to /usr/local/bin so it is on PATH for every agent, not just under
# the installer's default ~/.local/bin.
RUN curl -sfL https://mise.run | MISE_INSTALL_PATH=/usr/local/bin/mise sh \
    && mise --version

# Create app directory
WORKDIR /app

# Copy package files first for better caching
COPY agent-runner/package*.json ./

# Install dependencies
RUN npm install

# Copy source code
COPY agent-runner/ ./

# Build TypeScript
RUN npm run build

# Create workspace directories
RUN mkdir -p /workspace/group /workspace/global /workspace/extra /workspace/ipc/messages /workspace/ipc/tasks /workspace/ipc/input

# Create entrypoint script
# Container input (prompt, group info) is passed via stdin JSON.
# Credentials are injected by the host's credential proxy — never passed here.
# Follow-up messages arrive via IPC files in /workspace/ipc/input/
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

# Set ownership to node user (non-root) for writable directories
RUN chown -R node:node /workspace && chmod 777 /home/node

# The container runs as the host's UID, which has no passwd entry; the
# entrypoint adds one so ssh and other getpwuid() callers work. That UID is not
# in any group that can write /etc/passwd, so widen it here. Safe in this
# image: it is a single-tenant sandbox already executing agent code as that
# UID, and no setuid binary or shadow write is reachable from it.
RUN chmod 0666 /etc/passwd

# Switch to non-root user (required for --dangerously-skip-permissions)
USER node

# Set working directory to group workspace
WORKDIR /workspace/group

# Entry point reads JSON from stdin, outputs JSON to stdout
ENTRYPOINT ["/app/entrypoint.sh"]
