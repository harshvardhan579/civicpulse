# CivicPulse frontend — local development image running the Vite dev server.
# A production build stage (static output served by a web server) is deferred
# to a later phase.
FROM node:22-slim

# NODE_ENV is deliberately left unset: `npm ci` installs devDependencies by
# default, and pinning it to "development" would make `npm run build` emit a
# development React bundle instead of a production one.
ENV CI=true

WORKDIR /app

# Install from the lockfile first so dependency layers cache independently of
# source changes. Compose mounts an anonymous volume over /app/node_modules so
# these container-built dependencies are never shadowed by the host's.
COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .

EXPOSE 5173

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
    CMD node -e "fetch('http://127.0.0.1:5173/').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
