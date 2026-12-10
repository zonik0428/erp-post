FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    php-cli php-xml php-soap php-zip php-mbstring php-curl php-gd openssl unzip ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /app

# Node dependencies (devDependencies are needed for vite build and tsx)
COPY package.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

# PHP dependencies (Greenter)
COPY sunat/composer.json ./sunat/composer.json
RUN cd sunat && composer install --no-dev --optimize-autoloader --no-interaction

COPY . .

RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000
CMD ["npx", "tsx", "server.ts"]
