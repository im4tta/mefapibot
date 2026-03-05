# Docker Setup Instructions

## Prerequisites
- Docker and Docker Compose installed on your system
- Telegram Bot Token (get from @BotFather on Telegram)

## Quick Start

1. **Copy environment file:**
   ```bash
   cp .env.docker .env
   ```

2. **Edit the .env file with your actual values:**
   - Set your `BOT_TOKEN` from @BotFather
   - Update `ADMIN_USER_IDS` with your Telegram user ID
   - Modify other settings as needed

3. **Build and run with Docker Compose:**
   ```bash
   docker-compose up --build
   ```

4. **Run in background (detached mode):**
   ```bash
   docker-compose up -d --build
   ```

## Docker Commands

### Build and Start
```bash
# Build and start all services
docker-compose up --build

# Start in background
docker-compose up -d --build

# Start only the bot (if database is already running)
docker-compose up bot
```

### Management
```bash
# Stop all services
docker-compose down

# Stop and remove volumes (clears database)
docker-compose down -v

# View logs
docker-compose logs -f bot
docker-compose logs -f db

# Restart services
docker-compose restart

# Rebuild without cache
docker-compose build --no-cache
```

### Database Management
```bash
# Access PostgreSQL database
docker-compose exec db psql -U botuser -d nooootifybot

# Initialize database manually (if needed)
docker-compose exec bot node init-db.js

# Backup database
docker-compose exec db pg_dump -U botuser nooootifybot > backup.sql

# Restore database
docker-compose exec -T db psql -U botuser nooootifybot < backup.sql
```

## Alternative: Docker Run (without compose)

If you prefer to run without docker-compose:

1. **Create a network:**
   ```bash
   docker network create bot-network
   ```

2. **Run PostgreSQL:**
   ```bash
   docker run -d \
     --name nooootifybot-db \
     --network bot-network \
     -e POSTGRES_DB=nooootifybot \
     -e POSTGRES_USER=botuser \
     -e POSTGRES_PASSWORD=botpassword \
     -v postgres_data:/var/lib/postgresql/data \
     -p 5432:5432 \
     postgres:15-alpine
   ```

3. **Build and run the bot:**
   ```bash
   docker build -t nooootifybot .
   
   docker run -d \
     --name nooootifybot \
     --network bot-network \
     --env-file .env \
     -e DATABASE_URL=postgres://botuser:botpassword@nooootifybot-db:5432/nooootifybot \
     -p 3000:3000 \
     nooootifybot
   ```

## Troubleshooting

### Check container status
```bash
docker-compose ps
```

### View container logs
```bash
docker-compose logs bot
docker-compose logs db
```

### Access container shell
```bash
docker-compose exec bot sh
docker-compose exec db sh
```

### Database connection issues
- Ensure the database container is healthy: `docker-compose ps`
- Check database logs: `docker-compose logs db`
- Verify environment variables in .env file

### Bot not responding
- Check bot logs: `docker-compose logs bot`
- Verify BOT_TOKEN is correct
- Ensure webhook URL is properly configured (if using webhooks)

## Production Deployment

For production deployment:
1. Set `NODE_ENV=production` in .env
2. Configure proper `WEBHOOK_URL` if using webhooks
3. Use proper secrets management instead of .env files
4. Set up proper logging and monitoring
5. Configure reverse proxy (nginx) if needed
6. Set up SSL certificates for HTTPS