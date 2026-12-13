FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates coreutils curl findutils git grep python3 python3-pip util-linux sed tar unzip \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /workspace/users \
    && chown -R node:node /workspace

WORKDIR /app
COPY --chown=node:node shell-service/server.js ./server.js
COPY --chown=node:node shell-service/python-runner.py ./python-runner.py
ENV NODE_ENV=production
ENV PORT=10000
ENV WORKSPACE_ROOT=/workspace/users
USER node
EXPOSE 10000
CMD ["node", "server.js"]
