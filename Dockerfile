FROM node:22-alpine AS source
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .

FROM source AS seed
CMD ["sh", "scripts/docker-demo.sh", "seed"]

FROM source AS builder
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/data ./data
COPY scripts/docker-demo.sh ./scripts/docker-demo.sh
EXPOSE 3000
CMD ["sh", "scripts/docker-demo.sh", "web"]
