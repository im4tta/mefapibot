# Manual Docker Setup (Without Docker Compose)

Since Docker Compose isn't working, here are the manual Docker commands to run your bot:

## Prerequisites
1. Make sure you have your `.env` file set up:
   ```bash
   copy .env.docker .env
   ```
   Then edit `.env` with your actual bot token.

## Step 1: Create Docker Network
```bash
docker network create bot-network
```

## Step 2: Create Volume for Database
```bash
docker volume create postgres_data
```

## Step 3: Run PostgreSQL Database
```bash
docker run -d ^
  --name nooootifybot-db ^
  --network bot-network ^
  -e POSTGRES_DB=nooootifybot ^
  -e POSTGRES_USER=botuser ^
  -e POSTGRES_PASSWORD=botpassword ^
  -v postgres_data:/var/lib/postgresql/data ^
  -p 5432:5432 ^
  postgres:15-alpine
```

## Step 4: Wait for Database to Start
Wait about 10-15 seconds for the database to fully initialize, then check if it's running:
```bash
docker ps
```

## Step 5: Build Your Bot Image
```bash
docker build -t nooootifybot .
```

## Step 6: Create Logs Directory
```bash
mkdir logs
```

## Step 7: Run Your Bot
```bash
docker run -d ^
  --name nooootifybot ^
  --network bot-network ^
  --env-file .env ^
  -e DATABASE_URL=postgres://botuser:botpassword@nooootifybot-db:5432/nooootifybot?sslmode=disable ^
  -e NODE_ENV=production ^
  -e PORT=3000 ^
  -v "%cd%\logs:/usr/src/app/logs" ^
  -p 3000:3000 ^
  nooootifybot
```

## Management Commands

### View Logs
```bash
# Bot logs
docker logs -f nooootifybot

# Database logs
docker logs -f nooootifybot-db
```

### Stop Containers
```bash
docker stop nooootifybot nooootifybot-db
```

### Remove Containers
```bash
docker rm nooootifybot nooootifybot-db
```

### Restart Bot (after code changes)
```bash
# Stop and remove old container
docker stop nooootifybot
docker rm nooootifybot

# Rebuild image
docker build -t nooootifybot .

# Run new container
docker run -d ^
  --name nooootifybot ^
  --network bot-network ^
  --env-file .env ^
  -e DATABASE_URL=postgres://botuser:botpassword@nooootifybot-db:5432/nooootifybot?sslmode=disable ^
  -e NODE_ENV=production ^
  -e PORT=3000 ^
  -v "%cd%\logs:/usr/src/app/logs" ^
  -p 3000:3000 ^
  nooootifybot
```

### Clean Up Everything
```bash
# Stop all containers
docker stop nooootifybot nooootifybot-db

# Remove containers
docker rm nooootifybot nooootifybot-db

# Remove network
docker network rm bot-network

# Remove volume (this will delete database data!)
docker volume rm postgres_data

# Remove image
docker rmi nooootifybot
```

## Troubleshooting

### Check Container Status
```bash
docker ps -a
```

### Access Database Directly
```bash
docker exec -it nooootifybot-db psql -U botuser -d nooootifybot
```

### Access Bot Container Shell
```bash
docker exec -it nooootifybot sh
```

### Check Network
```bash
docker network ls
docker network inspect bot-network
```