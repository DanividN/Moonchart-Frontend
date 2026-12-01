# Stage 1: Build TypeScript + Vite bundle
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_API_URL=http://localhost:8000/api/v1
ARG VITE_HEALTH_URL=
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_HEALTH_URL=${VITE_HEALTH_URL}

RUN npm run build

# Stage 2: Serve static assets with Nginx
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
