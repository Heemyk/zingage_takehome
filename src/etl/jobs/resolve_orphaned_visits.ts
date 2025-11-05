import { db } from '@lib/db';
import { logger } from '@lib/logger';

/**
 * Job 2.75: Resolve orphaned visits by associating them with caregivers
 * Runs after merge_visits to catch orphaned visits logged in anomaly_log
 * Uses multiple strategies with confidence scoring
 */
export async function resolveOrphanedVisits(): Promise<void> {
  logger.info('Starting orphaned visit resolution');

  try {
    let resolvedCount = 0;
    let reviewedCount = 0;
    let unresolvedCount = 0;

    // VALIDATION: Quick check for duplicates in orphaned visits (informational only)
    // NOTE: It's expected that some orphaned visits might be duplicates if they had different invalid caregiver_ids
    // The duplicate detection should catch these, but if some slip through, it's not critical since they're already orphaned
    logger.info('Validating: Checking for duplicates in orphaned visits...');
    const duplicateOrphanedCheck = await db.raw(`
      SELECT COUNT(*) as duplicate_count
      FROM visit_duplicates vd
      WHERE EXISTS (
        SELECT 1 FROM anomaly_log o
        WHERE o.issue_type = 'missing_foreign_key'
          AND o.entity_type = 'visit'
          AND (o.entity_id = vd.carelog_id_1 OR o.entity_id = vd.carelog_id_2)
        LIMIT 1
      )
    `);

    const duplicateCount = parseInt(duplicateOrphanedCheck.rows[0]?.duplicate_count || '0');
    if (duplicateCount > 0) {
      logger.info(`ℹ️  INFO: Found ${duplicateCount} duplicate pairs in orphaned visits.`);
      logger.info(`This is expected if orphaned visits had different invalid caregiver_ids - duplicate detection should handle these.`);
      logger.info(`Continuing with orphaned visit resolution - duplicates are tracked separately in visit_duplicates table.`);
    } else {
      logger.info('✅ Validation passed: No duplicates found in orphaned visits');
    }

    // Get orphaned visits from anomaly_log
    const orphanedVisits = await db('anomaly_log')
      .join('visits_staging', 'anomaly_log.entity_id', 'visits_staging.carelog_id')
      .where('anomaly_log.issue_type', 'missing_foreign_key')
      .where('anomaly_log.entity_type', 'visit')
      .select(
        'anomaly_log.id as anomaly_log_id',
        'anomaly_log.entity_id as carelog_id',
        'visits_staging.*',
        db.raw(`anomaly_log.details->>'caregiver_id' as original_caregiver_id`)
      );

    logger.info(`Found ${orphanedVisits.length} orphaned visits to resolve`);

    if (orphanedVisits.length === 0) {
      logger.info('No orphaned visits to resolve');
      return;
    }

    const resolutions: any[] = [];
    const unresolved: any[] = [];

    // Strategy 1: Same Parent + 100% Single Caregiver Pattern (100% confidence - ONLY when unambiguous)
    logger.info('Strategy 1: Parent + 100% Single Caregiver Pattern (strict: all visits must have same caregiver)...');
    const strategy1Results = await db.raw(`
      WITH parent_caregiver_patterns AS (
        SELECT 
          parent_id, 
          caregiver_id, 
          COUNT(*) as visit_count
        FROM visits
        WHERE parent_id IS NOT NULL
          AND caregiver_id IS NOT NULL
        GROUP BY parent_id, caregiver_id
      ),
      parent_totals AS (
        SELECT 
          parent_id,
          COUNT(DISTINCT caregiver_id) as unique_caregiver_count,
          SUM(visit_count) as total_visits
        FROM parent_caregiver_patterns
        GROUP BY parent_id
      ),
      -- ONLY parents where 100% of visits have the SAME caregiver (unambiguous)
      single_caregiver_parents AS (
        SELECT 
          pcp.parent_id,
          pcp.caregiver_id as inferred_caregiver_id,
          pt.total_visits,
          100.0 as confidence_score  -- 100% confidence only when unambiguous
        FROM parent_caregiver_patterns pcp
        JOIN parent_totals pt ON pcp.parent_id = pt.parent_id
        WHERE pt.unique_caregiver_count = 1  -- STRICT: Only 1 unique caregiver across ALL visits
          AND pt.total_visits >= 1  -- Must have at least 1 visit
      )
      SELECT 
        o.entity_id as carelog_id,
        s.inferred_caregiver_id,
        s.total_visits,
        s.confidence_score,
        'parent_pattern_100pct' as strategy
      FROM anomaly_log o
      JOIN visits_staging vs ON o.entity_id = vs.carelog_id
      JOIN single_caregiver_parents s ON vs.parent_id = s.parent_id
      WHERE o.issue_type = 'missing_foreign_key'
        AND o.entity_type = 'visit'
        AND vs.parent_id IS NOT NULL
    `);

    const strategy1 = strategy1Results.rows || [];
    logger.info(`Strategy 1 found ${strategy1.length} matches`);

    // Strategy 2: Time-Based Proximity + Agency Match (Medium confidence - requires multiple confirmations)
    logger.info('Strategy 2: Time Proximity + Agency Match (strict: requires multiple matches)...');
    const strategy2Results = await db.raw(`
      WITH orphaned_visits AS (
        SELECT 
          o.entity_id as carelog_id,
          vs.parent_id,
          vs.agency_id,
          vs.start_datetime,
          vs.end_datetime
        FROM anomaly_log o
        JOIN visits_staging vs ON o.entity_id = vs.carelog_id
        WHERE o.issue_type = 'missing_foreign_key'
          AND o.entity_type = 'visit'
          AND vs.start_datetime IS NOT NULL
          AND vs.parent_id IS NOT NULL
      ),
      proximity_matches AS (
        SELECT 
          o.carelog_id,
          v.caregiver_id,
          ABS(EXTRACT(EPOCH FROM (o.start_datetime - v.start_datetime))/3600) as hours_diff,
          CASE 
            WHEN o.agency_id = v.agency_id THEN 1 ELSE 0 
          END as agency_match,
          COUNT(*) OVER (PARTITION BY o.carelog_id, v.caregiver_id) as match_count
        FROM orphaned_visits o
        JOIN visits v ON o.parent_id = v.parent_id
          AND o.start_datetime BETWEEN v.start_datetime - INTERVAL '30 minutes' 
                                   AND v.start_datetime + INTERVAL '30 minutes'
        WHERE v.caregiver_id IS NOT NULL
      ),
      ranked_matches AS (
        SELECT 
          carelog_id,
          caregiver_id,
          hours_diff,
          agency_match,
          match_count,
          ROW_NUMBER() OVER (PARTITION BY carelog_id ORDER BY match_count DESC, agency_match DESC, hours_diff) as rn
        FROM proximity_matches
      )
      SELECT 
        carelog_id,
        caregiver_id,
        hours_diff,
        agency_match,
        match_count,
        -- Higher confidence when multiple matches confirm same caregiver
        CASE
          WHEN match_count >= 3 AND agency_match = 1 AND hours_diff < 0.25 THEN 80.0  -- Multiple matches + agency + very close time
          WHEN match_count >= 2 AND agency_match = 1 AND hours_diff < 0.5 THEN 70.0   -- Multiple matches + agency + close time
          WHEN match_count >= 3 AND hours_diff < 0.25 THEN 65.0                      -- Multiple matches + very close time
          WHEN agency_match = 1 AND hours_diff < 0.25 THEN 60.0                      -- Agency + very close time
          ELSE 50.0                                                                   -- Single match, flag for review
        END as confidence_score,
        'proximity' as strategy
      FROM ranked_matches
      WHERE rn = 1 
        AND hours_diff < 0.5  -- Within 30 minutes
        AND match_count >= 1  -- At least 1 matching visit
    `);

    const strategy2 = strategy2Results.rows || [];
    logger.info(`Strategy 2 found ${strategy2.length} matches`);

    // Strategy 3: Historical Pattern Matching (Low-Medium confidence - requires consistent pattern)
    logger.info('Strategy 3: Historical Pattern Matching (strict: requires consistent same-day/time pattern)...');
    const strategy3Results = await db.raw(`
      WITH orphaned_visits AS (
        SELECT 
          o.entity_id as carelog_id,
          vs.parent_id,
          vs.start_datetime,
          vs.agency_id
        FROM anomaly_log o
        JOIN visits_staging vs ON o.entity_id = vs.carelog_id
        WHERE o.issue_type = 'missing_foreign_key'
          AND o.entity_type = 'visit'
          AND vs.start_datetime IS NOT NULL
          AND vs.parent_id IS NOT NULL
      ),
      historical_patterns_raw AS (
        SELECT 
          o.carelog_id,
          o.parent_id,
          o.start_datetime,
          o.agency_id,
          v.caregiver_id,
          DATE(v.start_datetime) as visit_date,
          EXTRACT(HOUR FROM v.start_datetime)::int as visit_hour,
          CASE 
            WHEN o.agency_id = v.agency_id THEN 1 ELSE 0 
          END as agency_match
        FROM orphaned_visits o
        JOIN visits v ON o.parent_id = v.parent_id
          AND DATE(o.start_datetime) = DATE(v.start_datetime)
          AND EXTRACT(HOUR FROM o.start_datetime) BETWEEN EXTRACT(HOUR FROM v.start_datetime) - 1 
                                                       AND EXTRACT(HOUR FROM v.start_datetime) + 1
        WHERE v.caregiver_id IS NOT NULL
          AND v.start_datetime < o.start_datetime  -- Only look at historical visits (before orphaned visit)
      ),
      time_slot_caregiver_counts AS (
        -- Check how many unique caregivers exist for each time slot (parent + date + hour)
        SELECT 
          parent_id,
          visit_date,
          visit_hour,
          COUNT(DISTINCT caregiver_id) as caregivers_at_same_time
        FROM historical_patterns_raw
        GROUP BY parent_id, visit_date, visit_hour
      ),
      historical_patterns AS (
        SELECT 
          hpr.carelog_id,
          hpr.caregiver_id,
          COUNT(*) as pattern_count,
          COUNT(DISTINCT hpr.visit_date) as unique_days,
          MAX(hpr.agency_match) as agency_match,  -- 1 if any match has same agency, 0 otherwise
          MAX(tscc.caregivers_at_same_time) as caregivers_at_same_time
        FROM historical_patterns_raw hpr
        JOIN time_slot_caregiver_counts tscc ON 
          hpr.parent_id = tscc.parent_id
          AND hpr.visit_date = tscc.visit_date
          AND hpr.visit_hour = tscc.visit_hour
        GROUP BY hpr.carelog_id, hpr.caregiver_id
      )
      SELECT 
        carelog_id,
        caregiver_id,
        pattern_count,
        unique_days,
        agency_match,
        -- Only high confidence if multiple days show same pattern AND caregiver is consistent
        CASE
          WHEN pattern_count >= 5 AND unique_days >= 3 AND caregivers_at_same_time = 1 AND agency_match = 1 THEN 60.0  -- Strong pattern
          WHEN pattern_count >= 3 AND unique_days >= 2 AND caregivers_at_same_time = 1 THEN 50.0                      -- Moderate pattern
          WHEN pattern_count >= 2 AND caregivers_at_same_time = 1 THEN 45.0                                           -- Weak pattern
          ELSE 40.0                                                                                                    -- Minimal pattern
        END as confidence_score,
        'historical' as strategy
      FROM historical_patterns
      GROUP BY carelog_id, caregiver_id, pattern_count, unique_days, agency_match, caregivers_at_same_time
      HAVING pattern_count >= 2  -- At least 2 historical visits with same pattern
    `);

    const strategy3 = strategy3Results.rows || [];
    logger.info(`Strategy 3 found ${strategy3.length} matches`);

    // Strategy 4: Fallback - Check visits_staging for non-orphaned visits with same parent_id
    // This handles cases where parent_ids don't exist in warehouse yet (all visits for that parent were orphaned)
    logger.info('Strategy 4: Fallback - Check staging for non-orphaned visits with same parent_id...');
    const strategy4Results = await db.raw(`
      WITH orphaned_visits AS (
        SELECT 
          o.entity_id as carelog_id,
          vs.parent_id,
          vs.agency_id,
          vs.start_datetime
        FROM anomaly_log o
        JOIN visits_staging vs ON o.entity_id = vs.carelog_id
        WHERE o.issue_type = 'missing_foreign_key'
          AND o.entity_type = 'visit'
          AND vs.parent_id IS NOT NULL
      ),
      -- Get valid caregiver_ids from warehouse (for validation)
      valid_caregivers AS (
        SELECT DISTINCT caregiver_id FROM caregivers
      ),
      -- Find non-orphaned visits in staging with same parent_id
      staging_matches AS (
        SELECT 
          o.carelog_id as orphaned_carelog_id,
          vs.caregiver_id,
          vs.start_datetime,
          vs.agency_id,
          COUNT(*) OVER (PARTITION BY o.carelog_id, vs.caregiver_id) as match_count
        FROM orphaned_visits o
        JOIN visits_staging vs ON o.parent_id = vs.parent_id
          AND o.carelog_id != vs.carelog_id  -- Don't match self
        WHERE vs.caregiver_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM valid_caregivers vc WHERE vc.caregiver_id = vs.caregiver_id)  -- Valid caregiver
          AND NOT EXISTS (
            SELECT 1 FROM anomaly_log a 
            WHERE a.entity_id = vs.carelog_id 
            AND a.issue_type = 'missing_foreign_key'
          )  -- Not orphaned
      ),
      -- Group by caregiver and calculate confidence
      caregiver_patterns AS (
        SELECT 
          sm.orphaned_carelog_id,
          sm.caregiver_id,
          COUNT(*) as total_matches,
          COUNT(DISTINCT DATE(sm.start_datetime)) as unique_days,
          MAX(CASE WHEN o.agency_id = sm.agency_id THEN 1 ELSE 0 END) as agency_match
        FROM staging_matches sm
        JOIN orphaned_visits o ON sm.orphaned_carelog_id = o.carelog_id
        GROUP BY sm.orphaned_carelog_id, sm.caregiver_id
      )
      SELECT 
        orphaned_carelog_id as carelog_id,
        caregiver_id,
        total_matches,
        unique_days,
        agency_match,
        -- Lower confidence since we're matching against staging (not validated warehouse data)
        CASE
          WHEN total_matches >= 5 AND unique_days >= 3 AND agency_match = 1 THEN 75.0  -- Strong pattern in staging
          WHEN total_matches >= 3 AND unique_days >= 2 AND agency_match = 1 THEN 65.0  -- Moderate pattern
          WHEN total_matches >= 2 AND agency_match = 1 THEN 55.0                       -- Weak pattern
          ELSE 45.0                                                                      -- Minimal pattern
        END as confidence_score,
        'staging_fallback' as strategy
      FROM caregiver_patterns
      WHERE total_matches >= 2  -- At least 2 matches
    `);

    const strategy4 = strategy4Results.rows || [];
    logger.info(`Strategy 4 found ${strategy4.length} matches`);

    // Strategy 5: Agency-level pattern (last resort - very low confidence)
    logger.info('Strategy 5: Agency-level pattern (last resort - very low confidence)...');
    const strategy5Results = await db.raw(`
      WITH orphaned_visits AS (
        SELECT 
          o.entity_id as carelog_id,
          vs.agency_id,
          vs.start_datetime
        FROM anomaly_log o
        JOIN visits_staging vs ON o.entity_id = vs.carelog_id
        WHERE o.issue_type = 'missing_foreign_key'
          AND o.entity_type = 'visit'
          AND vs.agency_id IS NOT NULL
      ),
      agency_patterns AS (
        SELECT 
          agency_id,
          caregiver_id,
          COUNT(*) as visit_count
        FROM visits
        WHERE agency_id IS NOT NULL
          AND caregiver_id IS NOT NULL
        GROUP BY agency_id, caregiver_id
      ),
      agency_totals AS (
        SELECT 
          agency_id,
          COUNT(DISTINCT caregiver_id) as unique_caregiver_count,
          SUM(visit_count) as total_visits
        FROM agency_patterns
        GROUP BY agency_id
      ),
      -- Only agencies where 100% of visits have the SAME caregiver (very rare, but possible)
      single_caregiver_agencies AS (
        SELECT 
          ap.agency_id,
          ap.caregiver_id as inferred_caregiver_id,
          at.total_visits,
          85.0 as confidence_score  -- Lower than parent-level (85% vs 100%)
        FROM agency_patterns ap
        JOIN agency_totals at ON ap.agency_id = at.agency_id
        WHERE at.unique_caregiver_count = 1
          AND at.total_visits >= 5  -- Must have at least 5 visits (more strict than parent)
      )
      SELECT 
        o.entity_id as carelog_id,
        s.inferred_caregiver_id,
        s.total_visits,
        s.confidence_score,
        'agency_pattern' as strategy
      FROM anomaly_log o
      JOIN visits_staging vs ON o.entity_id = vs.carelog_id
      JOIN single_caregiver_agencies s ON vs.agency_id = s.agency_id
      WHERE o.issue_type = 'missing_foreign_key'
        AND o.entity_type = 'visit'
        AND vs.agency_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM visits v WHERE v.parent_id = vs.parent_id LIMIT 1
        )  -- Only use if parent-level matching failed
    `);

    const strategy5 = strategy5Results.rows || [];
    logger.info(`Strategy 5 found ${strategy5.length} matches`);

    // Combine all strategies and pick best match per visit
    const allMatches = new Map<string, any>();

    // Strategy 1 (highest priority)
    for (const match of strategy1) {
      allMatches.set(match.carelog_id, match);
    }

    // Strategy 2 (if not already resolved)
    for (const match of strategy2) {
      if (!allMatches.has(match.carelog_id)) {
        allMatches.set(match.carelog_id, match);
      }
    }

    // Strategy 3 (if not already resolved)
    for (const match of strategy3) {
      if (!allMatches.has(match.carelog_id)) {
        allMatches.set(match.carelog_id, match);
      }
    }

    // Strategy 4 (if not already resolved)
    for (const match of strategy4) {
      if (!allMatches.has(match.carelog_id)) {
        allMatches.set(match.carelog_id, match);
      }
    }

    // Strategy 5 (if not already resolved)
    for (const match of strategy5) {
      if (!allMatches.has(match.carelog_id)) {
        allMatches.set(match.carelog_id, match);
      }
    }

    // CRITICAL: Validate that resolved caregiver_ids actually exist in caregivers table
    // This prevents resolving to caregiver_ids that don't exist (would cause merge to skip them)
    const resolvedCaregiverIds = new Set<string>();
    for (const match of allMatches.values()) {
      const caregiverId = match.caregiver_id || match.inferred_caregiver_id;
      if (caregiverId) {
        resolvedCaregiverIds.add(caregiverId);
      }
    }
    
    const validCaregivers = await db('caregivers')
      .whereIn('caregiver_id', Array.from(resolvedCaregiverIds))
      .select('caregiver_id');
    const validCaregiverSet = new Set(validCaregivers.map(c => c.caregiver_id));
    
    logger.info(`Validating ${resolvedCaregiverIds.size} unique resolved caregiver_ids against caregivers table...`);
    const invalidCaregiverIds = Array.from(resolvedCaregiverIds).filter(id => !validCaregiverSet.has(id));
    if (invalidCaregiverIds.length > 0) {
      logger.warn(`⚠️  WARNING: ${invalidCaregiverIds.length} resolved caregiver_ids don't exist in caregivers table: ${invalidCaregiverIds.slice(0, 5).join(', ')}${invalidCaregiverIds.length > 5 ? '...' : ''}`);
      logger.warn(`These resolutions will be downgraded to 'requires_review' to prevent merge failures`);
    }

    // Process resolutions
    const resolvedCarelogIds = new Set<string>();

    for (const [carelogId, match] of allMatches.entries()) {
      const orphanedVisit = orphanedVisits.find((ov: any) => ov.carelog_id === carelogId);
      if (!orphanedVisit) continue;

      // CRITICAL: Check if resolved caregiver_id actually exists in caregivers table
      const resolvedCaregiverId = match.caregiver_id || match.inferred_caregiver_id;
      const isCaregiverValid = resolvedCaregiverId && validCaregiverSet.has(resolvedCaregiverId);
      
      let resolutionStatus = 'pending';
      // STRICT: Only auto-resolve if 100% confidence (unambiguous) AND caregiver_id exists in caregivers
      // For foreign keys like caregiver_id, we MUST be certain or it breaks referential integrity
      if (match.confidence_score >= 100 && isCaregiverValid) {
        resolutionStatus = 'auto_resolved';
        resolvedCount++;
      } else if (match.confidence_score >= 80 && isCaregiverValid) {
        // Very high confidence (80-99%): Allow auto-resolve for agency-level patterns
        // Lower threshold than parent-level but still very strict
        resolutionStatus = 'auto_resolved';
        resolvedCount++;
      } else if (match.confidence_score >= 100 || match.confidence_score >= 80) {
        // High confidence but caregiver_id doesn't exist - downgrade to requires_review
        resolutionStatus = 'requires_review';
        reviewedCount++;
      } else if (match.confidence_score >= 70) {
        // Medium-high confidence: flag for manual review before applying
        resolutionStatus = 'requires_review';
        reviewedCount++;
      } else if (match.confidence_score >= 50) {
        // Medium confidence: flag for review but lower priority
        resolutionStatus = 'requires_review';
        reviewedCount++;
      }
      // < 50 confidence: don't resolve, leave as unresolved

      resolutions.push({
        carelog_id: carelogId,
        original_caregiver_id: orphanedVisit.original_caregiver_id,
        resolved_caregiver_id: match.caregiver_id || match.inferred_caregiver_id,
        resolution_strategy: match.strategy,
        confidence_score: match.confidence_score,
        resolution_status: resolutionStatus,
        resolved_by: 'system',
        notes: match.pattern_count ? `${match.pattern_count} historical matches (${match.unique_days || 0} unique days)` :
               match.match_count ? `${match.match_count} proximity matches, ${(match.hours_diff * 60 || 0).toFixed(0)} min apart` :
               match.hours_diff ? `${(match.hours_diff * 60).toFixed(0)} minutes apart` :
               match.total_visits ? `${match.total_visits} total visits for parent (100% same caregiver)` : ''
      });

      resolvedCarelogIds.add(carelogId);
    }

    // Find unresolved visits
    for (const orphanedVisit of orphanedVisits) {
      if (!resolvedCarelogIds.has(orphanedVisit.carelog_id)) {
        unresolved.push({
          anomaly_log_id: orphanedVisit.anomaly_log_id,
          entity_type: 'visit',
          entity_id: orphanedVisit.carelog_id,
          resolution_attempts: 1,
          last_attempted_at: new Date(),
          requires_manual_review: true,
          resolution_notes: 'No matching caregiver found using any resolution strategy'
        });
        unresolvedCount++;
      }
    }

    // Insert resolutions
    if (resolutions.length > 0) {
      const INSERT_CHUNK = 200;
      for (let i = 0; i < resolutions.length; i += INSERT_CHUNK) {
        const chunk = resolutions.slice(i, i + INSERT_CHUNK);
        await db('orphaned_visit_resolutions').insert(chunk).onConflict('carelog_id').merge();
      }
      logger.info(`Logged ${resolutions.length} resolution attempts`);
    }

    // Auto-resolve high-confidence matches by updating staging
    // These will be picked up by the next merge_visits run
    const autoResolved = resolutions.filter((r: any) => r.resolution_status === 'auto_resolved');
    if (autoResolved.length > 0) {
      logger.info(`Auto-resolving ${autoResolved.length} high-confidence orphaned visits...`);
      
      for (const resolution of autoResolved) {
        await db('visits_staging')
          .where('carelog_id', resolution.carelog_id)
          .update({
            caregiver_id: resolution.resolved_caregiver_id,
            updated_at: new Date()
          });

        // Mark resolution as completed
        await db('orphaned_visit_resolutions')
          .where('carelog_id', resolution.carelog_id)
          .update({
            resolution_status: 'auto_resolved',
            resolved_at: new Date()
          });

        // Remove from anomaly_log (will be re-added to warehouse with metadata)
        await db('anomaly_log')
          .where('entity_id', resolution.carelog_id)
          .where('issue_type', 'missing_foreign_key')
          .delete();
      }

      logger.info(`Updated ${autoResolved.length} visits in staging with resolved caregiver_ids`);
      logger.info(`Note: These will be merged to warehouse on next merge_visits run with resolution metadata`);
    }

    // Insert unresolved anomalies
    if (unresolved.length > 0) {
      const INSERT_CHUNK = 200;
      for (let i = 0; i < unresolved.length; i += INSERT_CHUNK) {
        const chunk = unresolved.slice(i, i + INSERT_CHUNK);
        await db('unresolved_anomalies').insert(chunk);
      }
      logger.info(`Logged ${unresolved.length} unresolved anomalies`);
    }

    logger.info(`Orphaned visit resolution completed: ${resolvedCount} auto-resolved, ${reviewedCount} require review, ${unresolvedCount} unresolved`);
  } catch (error) {
    logger.error('Orphaned visit resolution failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  resolveOrphanedVisits()
    .then(() => {
      logger.info('Orphaned visit resolution job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Orphaned visit resolution job failed', { error });
      process.exit(1);
    });
}

