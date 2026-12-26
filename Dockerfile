FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY src ./src
COPY README.md LICENSE ./

ENTRYPOINT ["node", "src/index.js"]
