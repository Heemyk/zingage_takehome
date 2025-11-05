# Setup Guide

Complete guide for setting up and running the ETL system.

---

## Setup Options

Choose your setup path:

### Option A: With Frontend (Interactive UI)

**Best for**: Visual exploration, running SQL queries, monitoring ETL pipeline

**Includes**:
- Web-based frontend at `http://localhost:5173`
- Backend API server at `http://localhost:4000`
- Interactive SQL query interface
- ETL pipeline visualizer
- Analytics dashboard

**Setup Steps**: See [Frontend Setup](#frontend-setup) section below

---

### Option B: Without Frontend (Command-Line Only)

**Best for**: Automated pipelines, server deployments, CLI-only workflows

**Includes**:
- Direct database access via PostgreSQL or pgAdmin
- Command-line ETL execution
- SQL queries via `psql` or pgAdmin

**Setup Steps**: See [Backend-Only Setup](#backend-only-setup) section below

---

## Quick Start

### One-Command Backend Setup (Copy-Paste)

**Windows (Git Bash):**
```bash
npm install && npm run build && docker-compose down -v && docker-compose up -d --build && sleep 10 && npm run migrate && npm run etl:full
```

**PowerShell:**
```powershell
npm install; npm run build; docker-compose down -v; docker-compose up -d --build; Start-Sleep -Seconds 10; npm run migrate; npm run etl:full
```

---

## Frontend Setup

### Prerequisites

Complete the [Backend-Only Setup](#backend-only-setup) steps first (Steps 1-7), then continue with frontend setup.

### Step 8: Start Backend API Server

From the project root directory:

```bash
npm run start:server
```

Backend API runs on `http://localhost:4000`. Keep this terminal running.

### Step 9: Setup Frontend

1. **Navigate to frontend directory:**
```bash
   cd frontend/frontend
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure API endpoint** (if needed):
   - Create `frontend/frontend/.env` file (if it doesn't exist):
     ```
     VITE_API_BASE_URL=http://localhost:4000
     ```

4. **Start frontend dev server:**
```bash
   npm run dev
   ```

   Frontend runs on `http://localhost:5173`

### Step 10: Access Frontend

Open your browser and navigate to:
- **Frontend**: `http://localhost:5173`
- **Backend API**: `http://localhost:4000` (API endpoints)

The frontend provides:
- Interactive SQL query interface
- ETL pipeline visualizer and runner
- Analytics dashboard with preset queries
- System cleanup tools

---

## Backend-Only Setup

Complete these steps for command-line or server-only usage:

## Step-by-Step Setup

### Step 1: Install Dependencies

```bash
npm install
```

### Step 2: Build TypeScript

```bash
npm run build
```

### Step 3: Start Docker Services

```bash
docker-compose up -d --build
```

Wait 10-15 seconds for services to be healthy. Verify with:
```bash
docker-compose ps
```

All services should show "healthy" or "Up" status.

### Step 4: Verify PostgreSQL is Ready

```bash
docker-compose exec postgres pg_isready -U postgres
```

Should return "accepting connections".

### Step 5: Run Database Migrations

```bash
npm run migrate
```

This creates all necessary tables:
- Staging tables (`caregivers_staging`, `visits_staging`)
- Warehouse tables (`caregivers`, `visits`)
- Derived tables (`caregiver_daily_hours`)
- Metadata tables (`anomaly_log`, `freshness_metadata`, `visit_duplicates`, `caregiver_duplicates`, `orphaned_visit_resolutions`, `unresolved_anomalies`)

### Step 6: Place CSV Files

Place your CSV files in the project root directory or `data/` directory:
- `caregiver_data_20250415_sanitized.csv` (or similar)
- `carelog_data_20250415_sanitized.csv` (or similar)

### Step 7: Run Full ETL Pipeline

```bash
npm run etl:full
```

This executes the complete ETL DAG (10 steps):
1. CSV ingestion to staging
2. Detect duplicate caregivers
3. Detect duplicate visits
4. Merge caregivers
5. Merge visits (first pass)
6. Resolve orphaned visits
7. Re-merge visits (with resolutions)
8. Compute daily hours
9. Anomaly checks
10. Freshness status update

### Step 8: Verify Data Loaded Successfully

```bash
docker-compose exec -T postgres psql -U postgres -d zingage_etl -c "
SELECT 
  'caregivers' as table_name, COUNT(*) as count FROM caregivers
UNION ALL SELECT 'visits', COUNT(*) FROM visits
UNION ALL SELECT 'caregiver_daily_hours', COUNT(*) FROM caregiver_daily_hours
UNION ALL SELECT 'anomaly_log', COUNT(*) FROM anomaly_log
UNION ALL SELECT 'visit_duplicates', COUNT(*) FROM visit_duplicates
UNION ALL SELECT 'orphaned_visit_resolutions', COUNT(*) FROM orphaned_visit_resolutions
ORDER BY table_name;
"
```

**Expected Output**: After successful run, you should see:
- ✅ Caregivers loaded (e.g., ~695k records)
- ✅ Visits loaded (e.g., ~116k records)
- ✅ Daily hours computed (e.g., ~86k records)
- ✅ Anomalies logged
- ✅ Duplicates detected (if any)
- ✅ Orphaned visits resolved (if any)

---

## Access Points

After completing the backend setup, you can access the system via:

### Database Access

**PostgreSQL (Direct Connection):**
- Host: `localhost` (from host) or `postgres` (from Docker network)
- Port: `5432`
- Database: `zingage_etl`
- User: `postgres`
- Password: `postgres`

**pgAdmin (Web Interface):**
- URL: `http://localhost:5050`
- Email: `admin@zingage.com`
- Password: `admin`

### Frontend & Backend (If Using Option A)

**Frontend (Interactive UI):**
- URL: `http://localhost:5173`
- Features: SQL queries, ETL pipeline visualizer, analytics dashboard

**Backend API Server:**
- URL: `http://localhost:4000`
- Endpoints:
  - `GET /api/health` - Health check
  - `POST /api/sql/execute` - Execute SQL queries
  - `POST /api/etl/run` - Run ETL jobs
  - `POST /api/system/cleanup` - System cleanup

---

## Quick Reference

### Common Commands

```bash
# Setup
npm install
npm run build
docker-compose up -d
npm run migrate

# Run ETL
npm run etl:full                    # Full pipeline
npm run etl:ingest                  # CSV ingestion only
npm run etl:merge-caregivers       # Merge caregivers only
npm run etl:merge-visits           # Merge visits only
npm run etl:daily-hours            # Compute daily hours only
npm run etl:anomalies              # Anomaly checks only
npm run etl:freshness              # Freshness update only

# Testing
npm run test:etl                   # Test full pipeline
npm run test:idempotency           # Test idempotency

# Database
npm run migrate                    # Run migrations
npm run migrate:rollback           # Rollback last migration

# Development
npm run dev                       # Run in development mode

# Frontend (if using Option A)
npm run start:server              # Start backend API server
# Then in frontend/frontend: npm run dev
```

### Key Tables

**Staging (Temporary):**
- `caregivers_staging` - Raw caregiver data
- `visits_staging` - Raw visit data

**Warehouse (Source of Truth):**
- `caregivers` - Source of truth for caregivers
- `visits` - Source of truth for visits with derived fields

**Derived (Computed):**
- `caregiver_daily_hours` - Aggregated hours per caregiver per date

**Metadata:**
- `anomaly_log` - Data quality issues
- `freshness_metadata` - Freshness tracking
- `visit_duplicates` - Duplicate detection audit trail
- `caregiver_duplicates` - Duplicate detection audit trail
- `orphaned_visit_resolutions` - Resolution tracking
- `unresolved_anomalies` - Manual review queue

### File Locations

- CSV Input: `data/` directory or project root
- ETL Jobs: `src/etl/jobs/`
- Migrations: `migrations/`
- Tests: `tests/`
- Config: `docker-compose.yml`, `knexfile.js`

---

## pgAdmin Setup

### Access pgAdmin

1. Open your browser and navigate to: `http://localhost:5050`
2. Login with:
   - Email: `admin@zingage.com`
   - Password: `admin`

### Connect to PostgreSQL

1. Right-click on "Servers" in the left sidebar
2. Select "Create" → "Server"
3. Fill in the **General** tab:
   - Name: `Zingage ETL` (or any name you prefer)
4. Fill in the **Connection** tab:
   - Host name/address: `postgres` (use the Docker service name)
   - Port: `5432`
   - Maintenance database: `postgres`
   - Username: `postgres`
   - Password: `postgres`
   - Save password: Check this box
5. Click "Save"

### Navigate to Your Database

1. Expand **Servers** → **Zingage ETL** → **Databases**
2. Expand **`zingage_etl`** database
3. Expand **Schemas** → **`public`** → **Tables**

You should now see all your tables.

### Viewing Data

**Method 1: Quick View (Right-Click)**
1. Right-click on any table name (e.g., `visits`)
2. Select "View/Edit Data" → "All Rows" or "First 100 Rows"

**Method 2: Query Tool (Recommended)**
1. Right-click on the `zingage_etl` database
2. Select "Query Tool"
3. Type your SQL query
4. Click "Execute" (or press `F5`)

### Useful Queries

**View Warehouse Data:**
   ```sql
-- Count records in each table
SELECT 'caregivers' as table_name, COUNT(*) as count FROM caregivers
UNION ALL SELECT 'visits', COUNT(*) FROM visits
UNION ALL SELECT 'caregiver_daily_hours', COUNT(*) FROM caregiver_daily_hours;
```

**View Recent Visits:**
```sql
SELECT 
  carelog_id,
  caregiver_id,
  start_datetime,
  duration_minutes,
  is_late_start,
  is_missing_clock_out
FROM visits
ORDER BY start_datetime DESC
LIMIT 100;
```

**View Anomalies:**
```sql
SELECT 
  issue_type,
  severity,
  COUNT(*) as count
FROM anomaly_log
GROUP BY issue_type, severity
ORDER BY count DESC;
```

**View Overtime Caregivers:**
```sql
SELECT 
  cdh.caregiver_id,
  c.first_name || ' ' || c.last_name as caregiver_name,
  DATE_TRUNC('week', cdh.date) as week_start,
  SUM(cdh.total_minutes) / 60.0 as weekly_hours
FROM caregiver_daily_hours cdh
JOIN caregivers c ON cdh.caregiver_id = c.caregiver_id
WHERE cdh.date >= NOW() - INTERVAL '4 weeks'
GROUP BY cdh.caregiver_id, c.first_name, c.last_name, DATE_TRUNC('week', cdh.date)
HAVING SUM(cdh.total_minutes) > 40 * 60
ORDER BY weekly_hours DESC;
```

**View Orphaned Visit Resolutions:**
```sql
SELECT 
  carelog_id,
  resolution_strategy,
  confidence_score,
  resolution_status,
  resolved_at
FROM orphaned_visit_resolutions
ORDER BY confidence_score DESC, resolved_at DESC
LIMIT 100;
```

**View Duplicate Detections:**
```sql
-- Visit duplicates
SELECT 
  carelog_id_1,
  carelog_id_2,
  duplicate_type,
  confidence_score,
  resolution_status
FROM visit_duplicates
ORDER BY confidence_score DESC
LIMIT 50;

-- Caregiver duplicates
SELECT 
  caregiver_id_1,
  caregiver_id_2,
  duplicate_type,
  confidence_score,
  resolution_status
FROM caregiver_duplicates
ORDER BY confidence_score DESC
LIMIT 50;
```

**View Freshness Status:**
```sql
SELECT 
  entity_type,
  entity_id,
  last_ingested_at,
  last_transformed_at,
  source_max_timestamp,
  freshness_status,
  freshness_age_hours
FROM freshness_metadata
ORDER BY freshness_age_hours DESC;
```

**Check Pipeline Status:**
```sql
SELECT * FROM freshness_metadata ORDER BY created_at DESC LIMIT 1;

-- Check duplicate detection results
SELECT resolution_status, COUNT(*) 
FROM visit_duplicates 
GROUP BY resolution_status;

-- Check orphaned visit resolutions
SELECT resolution_strategy, resolution_status, COUNT(*) 
FROM orphaned_visit_resolutions 
GROUP BY resolution_strategy, resolution_status;
```

### Exporting Data

**Export Query Results to CSV:**
1. Run your query in the Query Tool
2. Right-click on the results grid
3. Select "Download as CSV"

**Export Table Data:**
1. Right-click on the table
2. Select "Backup..."
3. Choose format: "Plain" or "Custom"
4. Configure options and click "Backup"

### Tips & Tricks

- **Refresh Data**: Right-click on table → "Refresh" to reload table metadata
- **Auto-complete**: Press `Ctrl+Space` in Query Tool for SQL auto-completion
- **Explain Query Performance**: Use `EXPLAIN ANALYZE` before your query
- **View Table Structure**: Right-click on table → "Properties" → "Columns" tab

---

## Troubleshooting

### Common Issues

#### "Invalid Version" Error

**Symptom**: `npm ERR! Invalid Version:` when running `npm install`

**Solution**:
```powershell
# Clean up corrupted files
Remove-Item -Recurse -Force node_modules
Remove-Item -Force package-lock.json

# Clear npm cache
npm cache clean --force

# Reinstall
npm install
```

#### "Cannot find module 'resolve'"

**Symptom**: `Error: Cannot find module 'resolve'` when running `npm run migrate`

**Solution**:
```powershell
# Clean and reinstall
Remove-Item -Recurse -Force node_modules
npm install

# Or install resolve explicitly
npm install resolve
```

#### "ENOSPC: no space left on device"

**Symptom**: `npm ERR! nospc ENOSPC: no space left on device`

**Solution**:
1. Free up disk space
2. Clean npm cache: `npm cache clean --force`
3. Remove old node_modules: `Remove-Item -Recurse -Force node_modules`
4. Try installing again: `npm install`

#### Database Connection Errors

**Symptom**: Connection refused or authentication failed

**Solution**:
1. Ensure Docker is running: `docker-compose ps`
2. Check if PostgreSQL is healthy: `docker-compose logs postgres`
3. Verify environment variables in `.env` file (if used):
   ```env
   DB_HOST=localhost
   DB_PORT=5432
   DB_NAME=zingage_etl
   DB_USER=postgres
   DB_PASSWORD=postgres
   ```
4. Restart services: `docker-compose restart`

#### Migration Errors

**Symptom**: `knex migrate:latest` fails

**Solution**:
```bash
# Rollback last migration
npm run migrate:rollback

# Check migration status
npx knex migrate:status

# Re-run migrations
npm run migrate
```

#### PostgreSQL Not Ready

**Symptom**: Services start but PostgreSQL isn't accepting connections

**Solution**:
   ```bash
# Wait longer and check logs
docker-compose logs postgres

# Check health status
   docker-compose ps

# Verify PostgreSQL is ready
   docker-compose exec postgres pg_isready -U postgres
   ```

#### CSV Files Not Found

**Symptom**: `Caregivers CSV not found` or `Visits CSV not found`

**Solution**:
1. Ensure CSV files are in the project root directory or `data/` directory:
   - `caregiver_data_20250415_sanitized.csv`
   - `carelog_data_20250415_sanitized.csv`
2. Or set `CSV_DATA_DIR` environment variable

#### ETL Fails

**Symptom**: ETL pipeline fails during execution

**Solution**:
   ```bash
# Check ETL container logs
docker-compose logs etl

# Check if CSV files are accessible
   docker-compose exec etl ls -la /app/data/
   docker-compose exec etl ls -la /app/
   ```

#### TypeScript Compilation Errors

**Symptom**: Type errors when building

**Solution**:
```bash
# Ensure dependencies are installed
npm install

# Rebuild TypeScript
npm run build
```

Most type errors resolve after `npm install` completes successfully.

#### pgAdmin Connection Issues

**Error**: "could not connect to server" or "Connection refused"

**Solution**:
1. Make sure Docker containers are running: `docker-compose ps`
2. Check that `postgres` service is healthy: `docker-compose logs postgres`
3. In pgAdmin connection settings, use `postgres` as hostname (not `localhost`)
4. Port should be `5432`

**Error**: "relation does not exist"

**Solution**:
1. Make sure migrations have run: `npm run migrate`
2. Refresh the table list in pgAdmin (right-click → Refresh)
3. Check you're in the correct database (`zingage_etl`)

**Error**: "permission denied"

**Solution**:
- Make sure you're using the correct credentials:
  - Username: `postgres`
  - Password: `postgres`

### Quick Fixes

#### Complete Clean Reinstall

```powershell
# 1. Remove all generated files
Remove-Item -Recurse -Force node_modules
Remove-Item -Force package-lock.json
Remove-Item -Recurse -Force dist

# 2. Clear cache
npm cache clean --force

# 3. Reinstall
npm install

# 4. Rebuild
npm run build
```

#### Reset Database

```bash
# Stop and remove containers with volumes
docker-compose down -v

# Start fresh
docker-compose up -d

# Run migrations
npm run migrate
```

#### Complete System Reset (Nuclear Option)

```bash
# Stop and remove everything
docker-compose down -v

# Remove images
docker-compose rm -f

# Remove volumes (be careful!)
docker volume prune -f

# Then start fresh from Step 2
```

#### Clear Staging Tables

```sql
TRUNCATE caregivers_staging;
TRUNCATE visits_staging;
```

#### Services Not Starting

```bash
# Check logs
docker-compose logs
docker-compose logs postgres
docker-compose logs etl

# Restart services
docker-compose restart
```

### Getting Help

If issues persist:

1. Check Docker logs: `docker-compose logs`
2. Check npm logs: Located in `C:\Users\<username>\AppData\Local\npm-cache\_logs\` (Windows)
3. Verify all prerequisites are installed:
   - Node.js 20+
   - Docker Desktop
   - npm

---

## Verification

### Verify Migrations Ran Successfully

```bash
docker-compose exec -T postgres psql -U postgres -d zingage_etl -c "SELECT name, batch FROM knex_migrations ORDER BY batch, id;"
```

### Verify Database Connection

```bash
docker-compose exec postgres psql -U postgres -d zingage_etl -c "SELECT 1;"
```

### Verify Data Loaded

See [Step 8](#step-8-verify-data-loaded-successfully) above.

### Connect to PostgreSQL Directly

```bash
docker exec -it zingage_postgres psql -U postgres -d zingage_etl
```

Or use the container name from `docker-compose ps`:
```bash
docker-compose exec postgres psql -U postgres -d zingage_etl
```

---

## Run Individual Jobs

Test individual ETL jobs:

```bash
# Ingest CSV
npm run etl:ingest

# Merge caregivers
npm run etl:merge-caregivers

# Merge visits
npm run etl:merge-visits

# Compute daily hours
npm run etl:daily-hours

# Run anomaly checks
npm run etl:anomalies

# Update freshness
npm run etl:freshness
```

---

## Cleanup

### Stop Containers

```bash
docker-compose down
```

### Remove Containers and Volumes (Deletes Database Data)

```bash
docker-compose down -v
```

---

## Next Steps

1. **Add Your Own Data**: Place your CSV files in `data/` directory or project root
2. **Run Pipeline**: Execute `npm run etl:full`
3. **Query Results**: Use pgAdmin or direct SQL queries
4. **Explore Data**: Use the queries in the [pgAdmin Setup](#useful-queries) section

---

**Last Updated**: 2025-01-XX
