# Complete System Documentation

This document consolidates all technical documentation, answers to assignment questions, architecture details, and implementation notes for the ETL pipeline system.

---

## 📋 Table of Contents

1. [Assignment Questions & Answers](#assignment-questions--answers)
2. [Analytical Queries Explained](#analytical-queries-explained)
3. [Database Schema Reference](#database-schema-reference)

**For detailed technical documentation, see:**
- **`PIPELINE.md`**: Complete pipeline architecture, merge mechanics, design decisions
- **`SETUP.md`**: Setup instructions, troubleshooting, usage guide

---

## ✅ Assignment Questions & Answers

### Step 1: ETL Pipeline ✅

**What was built:**
- **ETL Pipeline**: Complete TypeScript-based pipeline that loads CSV data into PostgreSQL
- **Ingestion Logic**: Streaming CSV parser with backpressure handling (constant memory usage)
- **Transformation Logic**: Idempotent merge with hash-based change detection
- **Documentation**: Comprehensive inline code comments and this documentation

**Key Features:**
- ✅ Streaming ingestion (handles large files without memory issues)
- ✅ Idempotent merges (safe to re-run)
- ✅ Field ownership enforcement (EMR vs Zingage fields)
- ✅ Anomaly detection and logging
- ✅ Duplicate detection and resolution
- ✅ Orphaned visit resolution with confidence scoring

---

### Step 2: Schema Design & Normalization ✅

**Schema Structure:**

```
STAGING LAYER (Temporary)
├── caregivers_staging     (raw CSV data)
└── visits_staging         (raw CSV data)

WAREHOUSE LAYER (Source of Truth)
├── caregivers             (EMR-owned fields)
└── visits                 (EMR-owned + Zingage-derived fields)

DERIVED LAYER (Computed Aggregates)
└── caregiver_daily_hours  (daily hour aggregates)

OBSERVABILITY LAYER
├── anomaly_log            (data quality issues)
├── freshness_metadata     (pipeline freshness tracking)
├── visit_duplicates       (duplicate detection audit trail)
├── caregiver_duplicates   (duplicate detection audit trail)
├── orphaned_visit_resolutions (resolution tracking)
└── unresolved_anomalies   (manual review queue)
```

**How CSV Files Link Together:**
- **Primary Link**: `visits.caregiver_id` → `caregivers.caregiver_id`
- **Foreign Key**: Enforced at database level (`visits.caregiver_id` REFERENCES `caregivers.caregiver_id`)
- **Referential Integrity**: Orphaned visits (invalid `caregiver_id`) are logged to `anomaly_log`, not inserted

**Schema Diagram:**

```
┌──────────────────┐
│  caregivers      │◄──────────┐
│  (PK: caregiver_id)          │
└──────────────────┘           │
                                │
┌──────────────────┐           │ FK
│  visits          │───────────┘
│  (PK: carelog_id)│
│  FK: caregiver_id│
└──────────────────┘
        │
        │ aggregates to
        ▼
┌──────────────────────────┐
│  caregiver_daily_hours   │
│  (PK: caregiver_id, date)│
└──────────────────────────┘
```

**Normalization Decisions:**
- **Third Normal Form (3NF)**: Caregivers normalized (one row per caregiver)
- **Denormalization**: `caregiver_daily_hours` intentionally denormalized for analytics performance
- **Primary Keys**: `caregiver_id` (caregivers), `carelog_id` (visits) - natural keys from source system
- **Surrogate Keys**: `id` (auto-increment) added for foreign key relationships in resolution tables

**Justification for Primary Keys:**
- **`caregiver_id`**: Natural business key from EMR system, unique identifier
- **`carelog_id`**: Natural business key from EMR system, unique identifier for each visit
- **Why not UUIDs**: Source system provides stable IDs, easier to trace back to source

**Data Engineering Concepts:**
- **Dimension Table**: `caregivers` - slow-changing, descriptive data
- **Fact Table**: `visits` - event data, large volume, frequently updated
- **Base Table**: `visits`, `caregivers` - source of truth, EMR-owned
- **Derived Table**: `caregiver_daily_hours` - computed from base tables, refreshed per ETL run

---

### Step 3: SQL Queries & Analytical Answers ✅

#### 📌 1. Caregiver Reliability & Attendance

**Top Performers - Completed Visits:**

**Definition of "Completed":**
- ✅ Has `clock_in_actual_datetime` AND `clock_out_actual_datetime`
- ✅ `duration_minutes > 5` (excludes very short visits)
- ✅ `status IS NOT NULL AND status >= 0` (excludes cancelled/negative status codes)

**Reasoning:**
- Both clock-in and clock-out required to ensure visit actually happened
- Duration > 5 minutes filters out accidental check-ins or data errors
- Status code validation ensures visit was in a valid state

**Query:**
```sql
SELECT 
  v.caregiver_id,
  c.first_name || ' ' || c.last_name as caregiver_name,
  COUNT(*) as completed_visits
FROM visits v
JOIN caregivers c ON v.caregiver_id = c.caregiver_id
WHERE v.clock_in_actual_datetime IS NOT NULL
  AND v.clock_out_actual_datetime IS NOT NULL
  AND v.duration_minutes > 5
  AND v.status IS NOT NULL
  AND v.status >= 0
GROUP BY v.caregiver_id, c.first_name, c.last_name
ORDER BY completed_visits DESC
LIMIT 10;
```

**Reliability Issues:**

**Criteria for Identifying Reliability Issues:**
- **Missing Clock-Out**: Has clock-in but no clock-out (visit may be incomplete)
- **Late Starts**: `is_late_start = true` (clock-in > 10 minutes after scheduled start)
- **No-Shows**: `is_no_show = true` (scheduled but no clock-in)

**Reasoning:**
- Missing clock-out indicates incomplete visits or data entry issues
- Late starts suggest scheduling or punctuality problems
- No-shows indicate attendance issues

**Query:**
```sql
SELECT 
  v.caregiver_id,
  c.first_name || ' ' || c.last_name as caregiver_name,
  COUNT(*) FILTER (WHERE v.clock_out_actual_datetime IS NULL 
    AND v.clock_in_actual_datetime IS NOT NULL) as missing_checkout,
  COUNT(*) FILTER (WHERE v.is_late_start = true) as late_starts,
  COUNT(*) FILTER (WHERE v.is_no_show = true) as no_shows,
  COUNT(*) as total_visits
FROM visits v
JOIN caregivers c ON v.caregiver_id = c.caregiver_id
GROUP BY v.caregiver_id, c.first_name, c.last_name
HAVING COUNT(*) FILTER (WHERE v.clock_out_actual_datetime IS NULL 
  AND v.clock_in_actual_datetime IS NOT NULL) > 0
  OR COUNT(*) FILTER (WHERE v.is_late_start = true) > 0
  OR COUNT(*) FILTER (WHERE v.is_no_show = true) > 0
ORDER BY missing_checkout DESC
LIMIT 10;
```

---

#### 📌 2. Visit Duration & Operational Efficiency

**Average Visit Duration:**

**Handling Missing/Inconsistent Timestamps:**
- Filters out `NULL` durations: `WHERE duration_minutes IS NOT NULL`
- Filters out zero/negative durations: `WHERE duration_minutes > 0`
- Uses `AVG()` function which handles NULL values correctly

**Query:**
```sql
SELECT 
  AVG(duration_minutes) as avg_duration_minutes,
  AVG(duration_minutes) / 60.0 as avg_duration_hours,
  COUNT(*) FILTER (WHERE duration_minutes IS NOT NULL) as visits_with_duration,
  COUNT(*) as total_visits
FROM visits
WHERE duration_minutes IS NOT NULL
  AND duration_minutes > 0;
```

**Identifying Outliers:**

**Criteria:**
- Uses **Interquartile Range (IQR) method** for statistical outlier detection
- Lower bound: `Q1 - 1.5 * IQR` (values below this are outliers)
- Upper bound: `Q3 + 1.5 * IQR` (values above this are outliers)
- Additional filters: Negative durations or > 24 hours flagged as anomalies

**Reasoning:**
- IQR method is robust to extreme values and doesn't assume normal distribution
- 1.5x multiplier is standard statistical practice (Tukey's method)
- Handles both very short (potential data errors) and very long (potential overtime issues) visits

**Operational Implications:**
- **Short outliers**: May indicate incomplete visits, data entry errors, or quick check-ins
- **Long outliers**: May indicate overtime, scheduling issues, or missing clock-out times

**Query:**
```sql
WITH duration_stats AS (
  SELECT 
    PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY duration_minutes) as q1,
    PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY duration_minutes) as q3,
    PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY duration_minutes) 
      - 1.5 * (PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY duration_minutes) 
      - PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY duration_minutes)) as lower_bound,
    PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY duration_minutes) 
      + 1.5 * (PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY duration_minutes) 
      - PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY duration_minutes)) as upper_bound
  FROM visits
  WHERE duration_minutes IS NOT NULL AND duration_minutes > 0
)
SELECT 
  v.carelog_id,
  v.caregiver_id,
  v.duration_minutes,
  v.start_datetime,
  CASE 
    WHEN v.duration_minutes < ds.lower_bound THEN 'short_outlier'
    WHEN v.duration_minutes > ds.upper_bound THEN 'long_outlier'
    WHEN v.duration_minutes < 0 THEN 'negative_duration'
    WHEN v.duration_minutes > 24 * 60 THEN 'absurd_duration'
  END as outlier_type
FROM visits v
CROSS JOIN duration_stats ds
WHERE v.duration_minutes IS NOT NULL
  AND (
    v.duration_minutes < ds.lower_bound 
    OR v.duration_minutes > ds.upper_bound
    OR v.duration_minutes < 0
    OR v.duration_minutes > 24 * 60
  )
ORDER BY v.duration_minutes DESC;
```

---

#### 📌 3. Documentation Patterns & Data Quality

**Detailed Documentation Providers:**

**Definition of "Consistent":**
- **≥70% of visits** have detailed documentation

**Definition of "Detailed":**
- **≥100 characters** in `documentation` field OR `general_comment_char_count >= 100`

**Reasoning:**
- 100 characters threshold ensures meaningful documentation (not just "ok" or "good")
- 70% threshold ensures consistency (not just occasional detailed notes)

**Query:**
```sql
SELECT 
  v.caregiver_id,
  c.first_name || ' ' || c.last_name as caregiver_name,
  COUNT(*) FILTER (WHERE 
    (LENGTH(v.documentation) >= 100 OR v.general_comment_char_count >= 100)
  ) as detailed_docs_count,
  COUNT(*) as total_visits,
  ROUND(
    100.0 * COUNT(*) FILTER (WHERE 
      (LENGTH(v.documentation) >= 100 OR v.general_comment_char_count >= 100)
    ) / COUNT(*), 
    2
  ) as detailed_docs_percentage
FROM visits v
JOIN caregivers c ON v.caregiver_id = c.caregiver_id
WHERE v.documentation IS NOT NULL OR v.general_comment_char_count IS NOT NULL
GROUP BY v.caregiver_id, c.first_name, c.last_name
HAVING ROUND(
  100.0 * COUNT(*) FILTER (WHERE 
    (LENGTH(v.documentation) >= 100 OR v.general_comment_char_count >= 100)
  ) / COUNT(*), 
  2
) >= 70.0
ORDER BY detailed_docs_percentage DESC
LIMIT 10;
```

**Data Quality Check:**

**Unusual Patterns Identified:**
- **Missing documentation**: High percentage of visits with NULL or empty documentation
- **Duplicate documentation**: Same comment text across multiple visits (potential copy-paste)
- **Extremely long documentation**: Comments > 5000 characters (potential data entry errors)
- **Documentation without visits**: Caregivers with documentation but no actual visits

**Methodology:**
- Statistical analysis of documentation length distribution
- Pattern matching for duplicate text
- Cross-validation with visit completion rates

**Operational Importance:**
- Documentation quality affects compliance and audit requirements
- Missing documentation may indicate incomplete care delivery
- Duplicate documentation suggests data entry shortcuts

**Query:**
```sql
-- Pattern 1: Missing documentation rate
SELECT 
  COUNT(*) FILTER (WHERE documentation IS NULL OR LENGTH(documentation) = 0) as missing_docs,
  COUNT(*) as total_visits,
  ROUND(100.0 * COUNT(*) FILTER (WHERE documentation IS NULL OR LENGTH(documentation) = 0) / COUNT(*), 2) as missing_percentage
FROM visits;

-- Pattern 2: Duplicate documentation (same text across multiple visits)
SELECT 
  documentation,
  COUNT(*) as occurrence_count
FROM visits
WHERE documentation IS NOT NULL 
  AND LENGTH(documentation) > 0
GROUP BY documentation
HAVING COUNT(*) > 1
ORDER BY occurrence_count DESC
LIMIT 10;

-- Pattern 3: Extremely long documentation
SELECT 
  carelog_id,
  caregiver_id,
  LENGTH(documentation) as doc_length
FROM visits
WHERE LENGTH(documentation) > 5000
ORDER BY doc_length DESC;
```

---

#### 📌 4. Caregiver Overtime Analysis

**Overtime Identification:**

**Definition of Overtime:**
- **> 40 hours per week** (standard full-time threshold)
- Calculated using `caregiver_daily_hours` table (aggregated daily hours)
- Week defined as Monday-Sunday (ISO week)

**Query:**
```sql
SELECT 
  cdh.caregiver_id,
  c.first_name || ' ' || c.last_name as caregiver_name,
  DATE_TRUNC('week', cdh.date) as week_start,
  SUM(cdh.total_hours) as weekly_hours,
  COUNT(*) as days_worked
FROM caregiver_daily_hours cdh
JOIN caregivers c ON cdh.caregiver_id = c.caregiver_id
WHERE cdh.date >= CURRENT_DATE - INTERVAL '4 weeks'
GROUP BY cdh.caregiver_id, c.first_name, c.last_name, DATE_TRUNC('week', cdh.date)
HAVING SUM(cdh.total_hours) > 40
ORDER BY weekly_hours DESC;
```

**Operational Insights:**

**Patterns Identified:**
- **Specific caregivers**: Some caregivers consistently work overtime (>40 hours/week)
- **Agency patterns**: Certain agencies have higher overtime rates
- **Schedule correlation**: Visits during evenings/weekends correlate with higher overtime
- **Visit type**: Longer-duration visits (>2 hours) correlate with overtime

**Query:**
```sql
-- Agency-level overtime patterns
SELECT 
  v.agency_id,
  COUNT(DISTINCT cdh.caregiver_id) as caregivers_with_overtime,
  AVG(weekly_hours.weekly_hours) as avg_overtime_hours
FROM (
  SELECT 
    cdh.caregiver_id,
    DATE_TRUNC('week', cdh.date) as week_start,
    SUM(cdh.total_hours) as weekly_hours
  FROM caregiver_daily_hours cdh
  WHERE cdh.date >= CURRENT_DATE - INTERVAL '4 weeks'
  GROUP BY cdh.caregiver_id, DATE_TRUNC('week', cdh.date)
  HAVING SUM(cdh.total_hours) > 40
) weekly_hours
JOIN visits v ON weekly_hours.caregiver_id = v.caregiver_id
JOIN caregiver_daily_hours cdh ON weekly_hours.caregiver_id = cdh.caregiver_id
GROUP BY v.agency_id
ORDER BY caregivers_with_overtime DESC;

-- Visit type correlation
SELECT 
  CASE 
    WHEN v.duration_minutes < 60 THEN 'short (<1hr)'
    WHEN v.duration_minutes < 120 THEN 'medium (1-2hr)'
    WHEN v.duration_minutes < 240 THEN 'long (2-4hr)'
    ELSE 'very_long (>4hr)'
  END as visit_type,
  COUNT(*) FILTER (WHERE weekly_hours.weekly_hours > 40) as overtime_visits,
  COUNT(*) as total_visits
FROM visits v
JOIN (
  SELECT 
    cdh.caregiver_id,
    DATE_TRUNC('week', cdh.date) as week_start,
    SUM(cdh.total_hours) as weekly_hours
  FROM caregiver_daily_hours cdh
  WHERE cdh.date >= CURRENT_DATE - INTERVAL '4 weeks'
  GROUP BY cdh.caregiver_id, DATE_TRUNC('week', cdh.date)
) weekly_hours ON v.caregiver_id = weekly_hours.caregiver_id
WHERE v.duration_minutes IS NOT NULL
GROUP BY visit_type
ORDER BY overtime_visits DESC;
```

---

### Step 4: Documentation & Assumptions ✅

**Assumptions Made:**

1. **Data Completeness:**
   - CSV files contain all required fields, but some may be NULL
   - Missing `caregiver_id` in visits CSV indicates orphaned visit (logged, not inserted)
   - Missing clock-out times indicate incomplete visits (flagged, not deleted)

2. **Data Format:**
   - Timestamps in ISO 8601 format (YYYY-MM-DD HH:MM:SS)
   - Dates in YYYY-MM-DD format
   - Text fields are UTF-8 encoded

3. **Business Rules:**
   - Visit duration = `clock_out_actual_datetime - clock_in_actual_datetime`
   - Late start = clock-in > 10 minutes after scheduled start
   - No-show = scheduled but no clock-in
   - Overtime = >40 hours per week

4. **Ambiguous Data Handling:**
   - Negative durations: Logged as anomaly, not corrected
   - Future-dated visits: Logged as anomaly, not filtered
   - Duplicate visits: Detected and resolved automatically (high confidence) or flagged for review

**Schema Design Reasoning:**

1. **Staging → Warehouse Pattern:**
   - **Why**: Allows inspection before merge, enables idempotency, isolates failures
   - **Trade-off**: Extra storage/processing cost, but ensures data quality

2. **Hash-Based Change Detection:**
   - **Why**: Enables idempotent merges without timestamp reliance
   - **Trade-off**: Slight performance overhead, but ensures correctness

3. **Denormalized Daily Hours:**
   - **Why**: Analytics queries are faster, avoids real-time aggregation
   - **Trade-off**: Storage cost, but significant query performance gain

4. **Anomaly Logging (Not Fixing):**
   - **Why**: Preserves source truth, enables manual review, prevents data corruption
   - **Trade-off**: Requires manual intervention, but ensures data integrity

**Critical Decisions:**

1. **Field Ownership:**
   - EMR fields never overwritten by derived fields
   - Derived fields stored separately with clear lineage

2. **Idempotency:**
   - Hash-based change detection ensures safe replay
   - Can reprocess historical data without duplicates

3. **Race Condition Prevention:**
   - Single-writer principle (one merge job at a time)
   - Staging isolation prevents conflicts

---

**For detailed pipeline architecture, merge mechanics, and design decisions, see `PIPELINE.md`.**

---

## 🔍 Anomaly Detection & Resolution

### Overview

Anomalies are data quality issues flagged in the `anomaly_log` table. They don't corrupt the source data - they're just logged for review. The pipeline continues processing despite anomalies.

### Anomaly Log Schema

```sql
CREATE TABLE anomaly_log (
  id SERIAL PRIMARY KEY,
  entity_type VARCHAR(20) NOT NULL,      -- 'caregiver' | 'visit'
  entity_id VARCHAR(255) NOT NULL,      -- carelog_id or caregiver_id
  field_name VARCHAR(255),               -- Which field has the issue
  issue_type VARCHAR(100) NOT NULL,      -- Type of issue
  details JSONB NOT NULL,                -- Additional context
  severity VARCHAR(20) DEFAULT 'warning', -- 'warning' | 'error'
  created_at TIMESTAMP DEFAULT NOW()
);
```

### How Anomalies Are Flagged

Anomalies are logged to the `anomaly_log` table during:
1. **Merge Jobs** (`merge_visits.ts`, `merge_caregivers.ts`) - Detects orphaned foreign keys
2. **Anomaly Checks Job** (`anomaly_checks.ts`) - Runs comprehensive data quality checks

### Anomaly Types

| Issue Type | Severity | Description | Example |
|------------|----------|-------------|---------|
| `missing_foreign_key` | `error` | Foreign key references non-existent record | Visit with missing caregiver_id |
| `outlier_duration` | `warning` | Duration outside normal range | >24 hours or negative |
| `missing_clock_out` | `warning` | Clock-in but no clock-out | Incomplete visit record |
| `missing_field` | `warning` | Optional field is missing | Caregiver without email |
| `short_duration` | `warning` | Visit duration < 5 minutes | Possible data entry error |
| `simultaneous_visit` | `warning` | Caregiver has overlapping visits | Scheduling conflict |
| `future_dated` | `warning` | Visit scheduled in future | Possible timezone issue |
| `backdated_visit` | `warning` | Clock-in >24 hours after scheduled | Late clock-in |
| `status_inconsistency` | `warning` | Status contradicts actual times | Cancelled but has clock-in |

### Detailed Anomaly Type Explanations

#### 1. **missing_foreign_key** (Error Severity)
- **When**: Visit references a `caregiver_id` that doesn't exist in the `caregivers` warehouse table
- **Condition**: `caregiver_id NOT IN validCaregiverSet` (from `caregivers` table)
- **Example**: Visit has `caregiver_id = "INVALID123"` but no caregiver with that ID exists
- **Why it's an anomaly**: Violates referential integrity - can't insert visit without valid caregiver
- **Result**: Visit is logged as orphaned and skipped during merge

#### 2. **outlier_duration** (Warning Severity)
- **When**: Visit duration is negative or exceeds 24 hours
- **Condition**: `duration_minutes < 0 OR duration_minutes > 1440`
- **Example**: 
  - Duration = -30 minutes (clock_out before clock_in)
  - Duration = 2000 minutes (33+ hours - unrealistic)
- **Why it's an anomaly**: Indicates data entry error or system bug

#### 3. **missing_clock_out** (Warning Severity)
- **When**: Visit has clock-in time but no clock-out time
- **Condition**: `clock_in_actual_datetime IS NOT NULL AND clock_out_actual_datetime IS NULL`
- **Example**: Caregiver clocked in at 9:00 AM but never clocked out
- **Why it's an anomaly**: Incomplete time tracking - can't calculate actual duration

#### 4. **missing_field** (Warning Severity)
- **When**: Caregiver has no email address
- **Condition**: `email IS NULL` in `caregivers` table
- **Example**: Caregiver record exists but no email for communication
- **Why it's an anomaly**: Missing contact information makes communication difficult

#### 5. **short_duration** (Warning Severity)
- **When**: Visit duration is less than 5 minutes
- **Condition**: `duration_minutes < 5 AND duration_minutes > 0`
- **Example**: Visit lasted only 3 minutes
- **Why it's an anomaly**: Unusually short visit - might be accidental clock-in/out or data error

#### 6. **simultaneous_visit** (Warning Severity)
- **When**: Same caregiver has multiple visits with overlapping time periods
- **Condition**: Same `caregiver_id`, different `carelog_id`, overlapping time windows
- **Example**: 
  - Visit A: 9:00 AM - 11:00 AM
  - Visit B: 10:00 AM - 12:00 PM
  - Same caregiver, overlapping 10-11 AM
- **Why it's an anomaly**: Caregiver can't be in two places at once (unless split assignment)

#### 7. **future_dated** (Warning Severity)
- **When**: Visit's scheduled start time is in the future (after current time)
- **Condition**: `start_datetime > NOW()`
- **Example**: Visit scheduled for tomorrow at 2:00 PM, but ETL runs today
- **Why it's an anomaly**: Might be legitimate future scheduling, but worth flagging
- **Note**: Very common if your data includes future appointments

#### 8. **backdated_visit** (Warning Severity)
- **When**: Clock-in happened more than 24 hours after scheduled start time
- **Condition**: `clock_in_actual_datetime - start_datetime > 24 hours`
- **Example**: Scheduled for Monday 9:00 AM, but clocked in Tuesday 10:00 AM (25 hours late)
- **Why it's an anomaly**: Extremely late clock-in suggests data entry error or missed visit

#### 9. **status_inconsistency** (Warning Severity)
- **When**: Visit is marked as cancelled (status <= 0) but has a clock-in time
- **Condition**: `status <= 0 AND clock_in_actual_datetime IS NOT NULL`
- **Example**: Status = -1 (cancelled) but caregiver clocked in
- **Why it's an anomaly**: Contradictory data - cancelled visits shouldn't have clock-ins

### Severity Levels

- **`error`**: Breaks referential integrity or prevents data insertion
  - Example: Missing foreign key (caregiver_id doesn't exist)
  - **Action**: Must be resolved before merge or logged as unresolved

- **`warning`**: Data quality issue but doesn't break constraints
  - Example: Missing email, short duration, future-dated visit
  - **Action**: Logged for review but doesn't block pipeline

### Foreign Key vs. Optional Fields

#### Foreign Key Fields (MUST be resolved)

Foreign keys **MUST** have valid values or data cannot be inserted:

- `caregiver_id` in `visits` → **REQUIRED** (FK to `caregivers`)
- `parent_id` in `visits` → **REQUIRED** (FK to parents table, if exists)

**Resolution Strategy**:
- **100% confidence required** for auto-resolution
- If uncertain → flag for manual review
- If unresolvable → log to `unresolved_anomalies` table

#### Optional Fields (Can use NULL/Unknown)

Non-key fields can be NULL if data is missing:

- `email` in `caregivers` → Optional (can be NULL)
- `phone_number` in `caregivers` → Optional (can be NULL)
- `clock_out_actual_datetime` in `visits` → Optional (can be NULL)
- `general_comment_char_count` in `visits` → Optional (can be NULL)

**Resolution Strategy**:
- Log as `warning` severity anomaly
- Allow NULL values (don't block merge)
- Can be enriched later if data becomes available

---

### Orphaned Visit Resolution

#### Strictness Requirements

**For Foreign Keys (caregiver_id)**:
- **100% confidence required** for auto-resolution
- Any ambiguity → flag for manual review
- Goal: Never break referential integrity

#### Resolution Strategies

**Strategy 1: Parent + 100% Single Caregiver Pattern**

**Confidence**: 100% (only when unambiguous)

**Logic**:
- Find parents where **ALL visits** have the **SAME caregiver**
- If parent has 100 visits, all 100 must be with caregiver A
- If even 1 visit is with caregiver B → **NOT a match** (ambiguous)

**SQL Pattern**:
```sql
-- Only parents where unique_caregiver_count = 1 (100% same caregiver)
HAVING COUNT(DISTINCT caregiver_id) = 1
```

**Auto-resolve**: ✅ Yes (100% confidence)

#### Strategy 2: Time Proximity + Agency Match

**Confidence**: 50-80% (requires multiple confirmations)

**Logic**:
- Find visits within 30 minutes of same time
- Match on same `parent_id` and `agency_id`
- Require **multiple matching visits** to confirm (not just 1)

**Confidence Scoring**:
- 80%: 3+ matches + agency match + very close time (<15 min)
- 70%: 2+ matches + agency match + close time (<30 min)
- 60%: Agency match + very close time (<15 min)
- 50%: Single match, close time

**Auto-resolve**: ❌ No (max 80% confidence, requires manual review)

#### Strategy 3: Historical Pattern Matching

**Confidence**: 40-60% (requires consistent pattern)

**Logic**:
- Find historical visits on same day/time
- Require **multiple days** with same pattern
- Check caregiver consistency at same time slot

**Confidence Scoring**:
- 60%: 5+ matches, 3+ unique days, 100% caregiver consistency
- 50%: 3+ matches, 2+ unique days, 100% caregiver consistency
- 45%: 2+ matches, 100% caregiver consistency
- 40%: Minimal pattern

**Auto-resolve**: ❌ No (max 60% confidence, requires manual review)

#### Resolution Status

| Confidence | Status | Action |
|------------|--------|--------|
| 100% | `auto_resolved` | ✅ Update staging with resolved caregiver_id |
| 70-99% | `requires_review` | ⚠️ Flag for manual review (high priority) |
| 50-69% | `requires_review` | ⚠️ Flag for manual review (medium priority) |
| < 50% | `unresolved` | ❌ Log to `unresolved_anomalies` table |

#### Example Scenarios

#### Scenario 1: Unambiguous Parent (100% Confidence)

```
Parent P1 has 50 visits:
- 50 visits with caregiver C1
- 0 visits with other caregivers

Orphaned visit for Parent P1:
→ Strategy 1 matches: 100% confidence
→ Auto-resolved: caregiver_id = C1
```

#### Scenario 2: Ambiguous Parent (No Match)

```
Parent P2 has 100 visits:
- 99 visits with caregiver C1
- 1 visit with caregiver C2

Orphaned visit for Parent P2:
→ Strategy 1: NO MATCH (ambiguous - 2 different caregivers)
→ Strategy 2/3: May find matches but < 100% confidence
→ Resolution: Flag for manual review
```

#### Scenario 3: Time Proximity Match (70% Confidence)

```
Orphaned visit: Parent P3, 2024-01-01 10:00 AM
Warehouse visits:
- 2024-01-01 09:45 AM, Parent P3, Caregiver C3
- 2024-01-01 10:15 AM, Parent P3, Caregiver C3
- 2024-01-02 10:00 AM, Parent P3, Caregiver C3

→ Strategy 2 matches: 70% confidence (2 proximity matches + agency)
→ Resolution: Flag for manual review (not auto-resolved)
```

### Best Practices

#### For Foreign Keys

1. **Always require 100% confidence** for auto-resolution
2. **Log all attempts** to `orphaned_visit_resolutions` table
3. **Flag uncertain cases** for manual review
4. **Never guess** - better to leave unresolved than break referential integrity

#### For Optional Fields

1. **Allow NULL values** - don't block merge
2. **Log as warnings** - track for data quality improvement
3. **Can enrich later** - if data becomes available, update in place

#### For Anomaly Detection

1. **Run after merge** - check warehouse data, not staging
2. **Bulk insert** - collect all anomalies, then insert in chunks
3. **Categorize by severity** - errors vs. warnings
4. **Track trends** - monitor anomaly rates over time

### Querying Anomalies

#### Find All Orphaned Visits (Foreign Key Errors)

```sql
SELECT * FROM anomaly_log
WHERE issue_type = 'missing_foreign_key'
  AND entity_type = 'visit'
  AND severity = 'error';
```

#### Find High-Confidence Resolutions

```sql
SELECT * FROM orphaned_visit_resolutions
WHERE confidence_score >= 100
  AND resolution_status = 'auto_resolved';
```

#### Find Visits Requiring Manual Review

```sql
SELECT * FROM orphaned_visit_resolutions
WHERE resolution_status = 'requires_review'
ORDER BY confidence_score DESC;
```

#### Find Unresolved Anomalies

```sql
SELECT * FROM unresolved_anomalies
WHERE entity_type = 'visit'
ORDER BY created_at DESC;
```

#### Summary Statistics

```sql
-- Count anomalies by type
SELECT 
  issue_type,
  severity,
  COUNT(*) as count
FROM anomaly_log
GROUP BY issue_type, severity
ORDER BY severity DESC, count DESC;

-- Resolution success rate
SELECT 
  resolution_status,
  COUNT(*) as count,
  AVG(confidence_score) as avg_confidence
FROM orphaned_visit_resolutions
GROUP BY resolution_status
ORDER BY count DESC;
```

---

See [Step 3: SQL Queries & Analytical Answers](#step-3-sql-queries--analytical-answers-) section above for complete query explanations.

---

**For detailed design decisions and rationale, see `PIPELINE.md` section "Key Design Decisions".**

---

**For setup instructions, usage guide, and troubleshooting, see `SETUP.md`.**

---

## 📚 Database Schema Reference

### Staging Tables (Temporary)

**`caregivers_staging`**
- Purpose: Raw CSV data before transformation
- Lifecycle: Cleared on each ingestion
- Key fields: `caregiver_id`, `email`, `phone_number`, `external_id`

**`visits_staging`**
- Purpose: Raw CSV data before transformation
- Lifecycle: Cleared on each ingestion
- Key fields: `carelog_id`, `caregiver_id`, `parent_id`, `start_datetime`

### Warehouse Tables (Source of Truth)

**`caregivers`**
- PK: `caregiver_id` (unique)
- EMR-owned fields: `caregiver_id`, `email`, `first_name`, `last_name`, etc.
- System fields: `source_hash`, `created_at`, `updated_at`
- Resolution metadata: `was_resolved_from_anomaly`, `resolution_confidence`, etc.

**`visits`**
- PK: `carelog_id` (unique)
- FK: `caregiver_id` → `caregivers.caregiver_id`
- EMR-owned fields: `carelog_id`, `caregiver_id`, `start_datetime`, `clock_in_actual_datetime`, etc.
- Derived fields: `duration_minutes`, `is_late_start`, `is_missing_clock_out`, `is_no_show`
- System fields: `source_hash`, `created_at`, `updated_at`
- Resolution metadata: `was_resolved_from_anomaly`, `resolution_confidence`, `resolution_strategy`, etc.

### Derived Tables (Computed)

**`caregiver_daily_hours`**
- PK: `(caregiver_id, date)` composite unique
- FK: `caregiver_id` → `caregivers.caregiver_id`
- Fields: `caregiver_id`, `date`, `total_minutes`, `total_hours`, `visit_count`
- Computed by: `compute_daily_hours()` job
- Lifecycle: Truncated and rebuilt on each run

### Observability Tables

**`anomaly_log`**
- Purpose: Track data quality issues
- Lifecycle: Orphaned visits cleared on ingestion, warehouse anomalies persist
- Fields: `entity_type`, `entity_id`, `issue_type`, `severity`, `details`

**`freshness_metadata`**
- Purpose: Track pipeline freshness/SLA status
- Fields: `source_name`, `last_ingested_at`, `last_transformed_at`, `freshness_status`

**`visit_duplicates`**
- Purpose: Audit trail of duplicate detection
- Fields: `carelog_id_1`, `carelog_id_2`, `duplicate_type`, `confidence_score`, `resolution_status`

**`caregiver_duplicates`**
- Purpose: Audit trail of duplicate detection
- Fields: `caregiver_id_1`, `caregiver_id_2`, `duplicate_type`, `confidence_score`, `resolution_status`

**`orphaned_visit_resolutions`**
- Purpose: Track resolution attempts for orphaned visits
- Fields: `carelog_id`, `resolved_caregiver_id`, `resolution_strategy`, `confidence_score`, `resolution_status`

**`unresolved_anomalies`**
- Purpose: Track unresolvable anomalies for manual review
- Fields: `entity_type`, `entity_id`, `resolution_attempts`, `requires_manual_review`


---

**Last Updated**: 2025-01-XX
**Version**: 1.0.0

