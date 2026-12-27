#!/usr/bin/env bash
# Первичная установка EventSphere на виртуальную машину Oracle Cloud (Ubuntu 22.04/24.04).
#
#   curl -fsSLO https://raw.githubusercontent.com/AmanTugolbekov/EventSphere-/main/scripts/oci-setup.sh
#   bash oci-setup.sh               # установка и запуск
#   bash oci-setup.sh --seed        # то же, плюс демо-данные (СТИРАЕТ базу)
#
# Повторный запуск безопасен: обновит код, пересоберёт и перезапустит,
# .env и данные в базе останутся как есть.
#
# На машине с 1 ГБ памяти (VM.Standard.E2.1.Micro) сборка Next.js не помещается.
# Соберите образ у себя и положите рядом — скрипт возьмёт его вместо сборки:
#   docker build --platform linux/amd64 -t eventsphere-app:latest .
#   docker save eventsphere-app:latest | gzip > app.tar.gz
#   scp app.tar.gz ubuntu@<ip>:~/

set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/AmanTugolbekov/EventSphere-.git}"
APP_DIR="${APP_DIR:-$HOME/eventsphere}"
SEED=0
[[ "${1:-}" == "--seed" ]] && SEED=1

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }

# ---- 0. Подкачка для маленьких машин -----------------------------------------
MEM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
if [[ $MEM_MB -lt 2000 && ! -f /swapfile ]]; then
  say "Памяти ${MEM_MB} МБ — добавляю 2 ГБ подкачки"
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# ---- 1. Docker и git ---------------------------------------------------------
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  say "Ставлю Docker и git из репозиториев Ubuntu"
  sudo apt-get update -y
  sudo apt-get install -y docker.io docker-compose-v2 docker-buildx git
  sudo systemctl enable --now docker
fi
# Группа docker начнёт действовать после перелогина — до тех пор через sudo.
sudo usermod -aG docker "$USER"
DOCKER="sudo docker"

# ---- 2. Файрвол на самой машине ---------------------------------------------
# В образах Ubuntu от Oracle iptables по умолчанию отклоняет всё, кроме SSH.
# Открыть порты в Security List консоли мало — нужно ещё и здесь.
say "Открываю порты 80 и 443 в iptables"
for rule in "-p tcp --dport 80" "-p tcp --dport 443" "-p udp --dport 443"; do
  # shellcheck disable=SC2086
  sudo iptables -C INPUT $rule -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 1 $rule -j ACCEPT
done
if command -v netfilter-persistent >/dev/null; then
  sudo netfilter-persistent save
else
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent
  sudo netfilter-persistent save
fi

# ---- 3. Код ------------------------------------------------------------------
if [[ -d "$APP_DIR/.git" ]]; then
  say "Обновляю код в $APP_DIR"
  git -C "$APP_DIR" pull --ff-only
else
  say "Клонирую $REPO_URL в $APP_DIR"
  git clone "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

# ---- 4. .env -----------------------------------------------------------------
# Секреты генерируются здесь, на сервере, и никуда не уходят.
if [[ ! -f .env ]]; then
  say "Создаю .env"
  ip="$(curl -fsS https://api.ipify.org || true)"
  domain="${DOMAIN:-${ip//./-}.sslip.io}"
  cat > .env <<ENV
DOMAIN=$domain
AUTH_SECRET=$(openssl rand -hex 32)
POSTGRES_USER=eventsphere
POSTGRES_PASSWORD=$(openssl rand -hex 16)
POSTGRES_DB=eventsphere

# Заполните сами и перезапустите (bash oci-setup.sh):
SMTP_USER=
SMTP_PASS=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GEMINI_API_KEY=
ANTHROPIC_API_KEY=
ENV
  chmod 600 .env
  echo "Адрес сайта: https://$domain"
fi
# shellcheck disable=SC1091
DOMAIN="$(grep -E '^DOMAIN=' .env | cut -d= -f2-)"

# ---- 5. Сборка и запуск ------------------------------------------------------
COMPOSE="$DOCKER compose -f docker-compose.yml -f docker-compose.prod.yml"
IMAGE_TAR="${IMAGE_TAR:-$HOME/app.tar.gz}"
if [[ -f "$IMAGE_TAR" ]]; then
  say "Загружаю готовый образ из $IMAGE_TAR"
  $DOCKER load -i "$IMAGE_TAR"
  # Файл больше не нужен: образ уже в Docker.
  rm -f "$IMAGE_TAR"
fi
if [[ $MEM_MB -lt 2000 ]]; then
  if ! $DOCKER image inspect eventsphere-app:latest >/dev/null 2>&1; then
    echo "Памяти мало для сборки, а готового образа нет: положите его в $IMAGE_TAR" >&2
    exit 1
  fi
  say "Запускаю готовый образ без сборки"
  $COMPOSE up -d --no-build
else
  say "Собираю и запускаю (первая сборка — несколько минут)"
  $COMPOSE up -d --build
fi

# До ожидания: пока таблиц нет, главная отвечает 500 и проверка здоровья не проходит.
say "Разворачиваю схему базы (данные не трогаются)"
$COMPOSE exec -T app node scripts/init-db.mjs

say "Жду, пока приложение поднимется"
for _ in $(seq 1 60); do
  status="$($DOCKER inspect -f '{{.State.Health.Status}}' "$($COMPOSE ps -q app)" 2>/dev/null || true)"
  [[ "$status" == "healthy" ]] && break
  sleep 3
done
echo "Состояние приложения: ${status:-неизвестно}"

if [[ $SEED -eq 1 ]]; then
  say "Заливаю демо-данные"
  $COMPOSE exec -T app node scripts/seed.mjs
fi

say "Готово: https://$DOMAIN"
echo "Сертификат Let's Encrypt Caddy получит при первом заходе — это до минуты."
echo "Логи: cd $APP_DIR && sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f"
