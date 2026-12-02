FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig.json playwright.config.ts ./
COPY src ./src
COPY studio ./studio
COPY public ./public
COPY e2e ./e2e
RUN VITE_LOCAL_TTS=true npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine AS web
COPY docker/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

FROM python:3.12-slim-bookworm AS voice
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8080 ISAI_VOICE_DIR=/app/voices PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY server/requirements.txt ./server/requirements.txt
RUN pip install --no-cache-dir -r server/requirements.txt
COPY server/fetch_voice.py ./server/fetch_voice.py
RUN python server/fetch_voice.py /app/voices && chown -R 10001:10001 /app/voices
COPY server/guru.py ./server/guru.py
USER 10001:10001
EXPOSE 8080
CMD ["python", "server/guru.py"]

FROM voice AS deployment
ENV ISAI_STATIC_DIR=/app/dist
COPY --from=build /app/dist /app/dist
