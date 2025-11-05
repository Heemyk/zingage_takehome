import { db } from '@lib/db';
import { logger } from '@lib/logger';
import { generateRowHash } from '@lib/hash';
import { VisitStaging, VisitWarehouse } from '@lib/types';

/**
 * Job 3: Idempotent merge of visits from staging to warehouse
 * Derives duration, flags (late start, missing clock-out, no-show)
 * Uses hash-based change detection for idempotency
 */
export async function mergeVisits(): Promise<void> {
  logger.info('Starting visit merge job');

  try {
    const BATCH_SIZE = 10000; // Process in batches of 10k
    let totalProcessed = 0;
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let orphaned = 0;

    // Get total count for progress tracking
    const totalCount = await db('visits_staging').count('* as count').first();
    const total = parseInt(totalCount?.count as string) || 0;
    logger.info(`Processing ${total} visit records from staging in batches of ${BATCH_SIZE}`);

    // Process in batches
    for (let offset = 0; offset < total; offset += BATCH_SIZE) {
      // Get batch of staging records
      const stagingBatch = await db<VisitStaging>('visits_staging')
        .select('*')
        .limit(BATCH_SIZE)
        .offset(offset);

      if (stagingBatch.length === 0) break;

      // Get all existing records for this batch in one query
      const carelogIds = stagingBatch.map(r => r.carelog_id);
      const existingRecords = await db('visits')
        .whereIn('carelog_id', carelogIds)
        .select('carelog_id', 'source_hash');

      // Create a map for fast lookup
      const existingMap = new Map(
        existingRecords.map(r => [r.carelog_id, r.source_hash])
      );

      // Get all unique caregiver_ids from this batch and check which exist
      const caregiverIds = [...new Set(stagingBatch.map(r => r.caregiver_id).filter(Boolean))];
      const existingCaregivers = await db('caregivers')
        .whereIn('caregiver_id', caregiverIds)
        .select('caregiver_id');
      const validCaregiverSet = new Set(existingCaregivers.map(r => r.caregiver_id));

      // Get all resolutions for this batch in one query (to avoid N+1)
      const resolutions = await db('orphaned_visit_resolutions')
        .whereIn('carelog_id', carelogIds)
        .where('resolution_status', 'auto_resolved')
        .select('carelog_id', 'confidence_score', 'resolution_strategy', 'resolved_at');
      const resolutionMap = new Map(
        resolutions.map(r => [r.carelog_id, r])
      );

      // Prepare inserts and updates
      const toInsert: any[] = [];
      const toUpdate: any[] = [];
      const orphanedVisits: any[] = [];
      
      // Track resolved visits for debugging
      const resolvedCarelogIds = new Set(Array.from(resolutionMap.keys()));

      // Summary of resolved visits in this batch (at start)
      const resolvedInThisBatch = Array.from(resolvedCarelogIds).filter(id => carelogIds.includes(id));
      if (resolvedInThisBatch.length > 0) {
        logger.info(`[RESOLVED] Batch ${Math.floor(offset / BATCH_SIZE) + 1}: Processing ${resolvedInThisBatch.length} resolved visits: ${resolvedInThisBatch.slice(0, 5).join(', ')}${resolvedInThisBatch.length > 5 ? '...' : ''}`);
      }
      
      for (const staging of stagingBatch) {
        // CRITICAL: Check if visit already exists in warehouse FIRST
        // If it exists, use normal hash-based merge (idempotency)
        // Only check for orphan status if visit doesn't exist yet
        const existingHash = existingMap.get(staging.carelog_id);
        
        // If visit exists in warehouse, skip orphan check (it was already merged, possibly from resolution)
        if (!existingHash) {
          // Visit doesn't exist - check if caregiver is valid
          if (staging.caregiver_id && !validCaregiverSet.has(staging.caregiver_id)) {
            // Log if this was a resolved visit that's being skipped due to invalid caregiver
            if (resolvedCarelogIds.has(staging.carelog_id)) {
              logger.warn(`⚠️  Resolved visit ${staging.carelog_id} skipped: resolved caregiver_id ${staging.caregiver_id} doesn't exist in caregivers table`);
            }
            orphanedVisits.push({
              entity_type: 'visit',
              entity_id: staging.carelog_id,
              field_name: 'caregiver_id',
              issue_type: 'missing_foreign_key',
              details: { caregiver_id: staging.caregiver_id },
              severity: 'error'
            });
            orphaned++;
            continue; // Skip this visit - will be logged to anomaly_log (staging)
          }
        }
        
        // Track resolved visits being processed
        const isResolved = resolvedCarelogIds.has(staging.carelog_id);
        
        // Generate hash for EMR-owned fields
        const emrFields: Record<string, any> = {
          franchisor_id: staging.franchisor_id,
          agency_id: staging.agency_id,
          carelog_id: staging.carelog_id,
          caregiver_id: staging.caregiver_id,
          parent_id: staging.parent_id,
          start_datetime: staging.start_datetime,
          end_datetime: staging.end_datetime,
          clock_in_actual_datetime: staging.clock_in_actual_datetime,
          clock_out_actual_datetime: staging.clock_out_actual_datetime,
          clock_in_method: staging.clock_in_method,
          clock_out_method: staging.clock_out_method,
          status: staging.status,
          split: staging.split,
          documentation: staging.documentation,
          general_comment_char_count: staging.general_comment_char_count
        };
        const sourceHash = generateRowHash(emrFields);

        // Derive Zingage-owned fields
        const derived = deriveVisitFields(staging);

        // existingHash already retrieved above
        const resolution = resolutionMap.get(staging.carelog_id); // Get resolution from map (if exists)

        if (!existingHash) {
          // New record
          const insertRecord: any = {
            franchisor_id: staging.franchisor_id,
            agency_id: staging.agency_id,
            carelog_id: staging.carelog_id,
            caregiver_id: staging.caregiver_id,
            parent_id: staging.parent_id,
            start_datetime: staging.start_datetime,
            end_datetime: staging.end_datetime,
            clock_in_actual_datetime: staging.clock_in_actual_datetime,
            clock_out_actual_datetime: staging.clock_out_actual_datetime,
            clock_in_method: staging.clock_in_method,
            clock_out_method: staging.clock_out_method,
            status: staging.status,
            split: staging.split,
            documentation: staging.documentation,
            general_comment_char_count: staging.general_comment_char_count,
            duration_minutes: derived.duration_minutes,
            is_late_start: derived.is_late_start,
            is_missing_clock_out: derived.is_missing_clock_out,
            is_no_show: derived.is_no_show,
            is_inferred: derived.is_inferred,
            source_hash: sourceHash,
            created_at: new Date(),
            updated_at: new Date()
          };

          // Add resolution metadata if this was resolved from an anomaly
          if (resolution) {
            insertRecord.was_resolved_from_anomaly = true;
            insertRecord.resolution_confidence = resolution.confidence_score;
            insertRecord.resolution_strategy = resolution.resolution_strategy;
            insertRecord.original_anomaly_type = 'missing_foreign_key';
            insertRecord.resolved_at = resolution.resolved_at || new Date();
          }

          if (isResolved) {
            logger.info(`[RESOLVED] ${staging.carelog_id} → toInsert (new record, caregiver_id=${staging.caregiver_id}, hash=${sourceHash.substring(0, 8)}...)`);
          }
          toInsert.push(insertRecord);
        } else if (existingHash !== sourceHash) {
          // Changed record
          if (isResolved) {
            logger.info(`[RESOLVED] ${staging.carelog_id} → toUpdate (changed, existingHash=${existingHash.substring(0, 8)}..., newHash=${sourceHash.substring(0, 8)}...)`);
          }
          const updateRecord: any = {
            carelog_id: staging.carelog_id,
            franchisor_id: staging.franchisor_id,
            agency_id: staging.agency_id,
            caregiver_id: staging.caregiver_id,
            parent_id: staging.parent_id,
            start_datetime: staging.start_datetime,
            end_datetime: staging.end_datetime,
            clock_in_actual_datetime: staging.clock_in_actual_datetime,
            clock_out_actual_datetime: staging.clock_out_actual_datetime,
            clock_in_method: staging.clock_in_method,
            clock_out_method: staging.clock_out_method,
            status: staging.status,
            split: staging.split,
            documentation: staging.documentation,
            general_comment_char_count: staging.general_comment_char_count,
            duration_minutes: derived.duration_minutes,
            is_late_start: derived.is_late_start,
            is_missing_clock_out: derived.is_missing_clock_out,
            is_no_show: derived.is_no_show,
            is_inferred: derived.is_inferred,
            source_hash: sourceHash,
            updated_at: new Date()
          };

          // Add/update resolution metadata if this was resolved from an anomaly
          if (resolution) {
            updateRecord.was_resolved_from_anomaly = true;
            updateRecord.resolution_confidence = resolution.confidence_score;
            updateRecord.resolution_strategy = resolution.resolution_strategy;
            updateRecord.original_anomaly_type = 'missing_foreign_key';
            updateRecord.resolved_at = resolution.resolved_at || new Date();
          }

          toUpdate.push(updateRecord);
        } else {
          // Hash matches - data unchanged, skip for idempotency
          if (isResolved) {
            logger.info(`[RESOLVED] ${staging.carelog_id} → SKIPPED (hash match/idempotent, hash=${existingHash.substring(0, 8)}...)`);
          }
          skipped++;
        }
      }

      // Log orphaned visits as anomalies (chunk inserts to avoid parameter limits)
      // Check for existing anomalies first to prevent duplicates (idempotency)
      if (orphanedVisits.length > 0) {
        // Get existing anomalies for this batch to avoid duplicates
        const orphanedEntityIds = orphanedVisits.map(ov => ov.entity_id);
        const existingAnomalies = await db('anomaly_log')
          .where('issue_type', 'missing_foreign_key')
          .whereIn('entity_id', orphanedEntityIds)
          .select('entity_id');
        
        const existingEntityIds = new Set(existingAnomalies.map(ea => ea.entity_id));
        
        // Filter out anomalies that already exist
        const newOrphanedVisits = orphanedVisits.filter(ov => !existingEntityIds.has(ov.entity_id));
        
        if (newOrphanedVisits.length > 0) {
          const ANOMALY_CHUNK = 200;
          for (let i = 0; i < newOrphanedVisits.length; i += ANOMALY_CHUNK) {
            const chunk = newOrphanedVisits.slice(i, i + ANOMALY_CHUNK);
            await db('anomaly_log').insert(chunk);
          }
          logger.warn(`Skipped ${orphanedVisits.length} orphaned visits (missing caregiver), ${newOrphanedVisits.length} new anomalies logged`);
        } else {
          logger.warn(`Skipped ${orphanedVisits.length} orphaned visits (missing caregiver), all already logged`);
        }
      }

      // Bulk insert new records
      if (toInsert.length > 0) {
        // Check which records actually exist before inserting (handles cases where lookup missed them)
        const insertCarelogIds = toInsert.map(r => r.carelog_id);
        const existingInInsert = await db('visits')
          .whereIn('carelog_id', insertCarelogIds)
          .select('carelog_id');
        const existingInsertIds = new Set(existingInInsert.map(r => r.carelog_id));
        
        // Filter out records that already exist (idempotency safeguard)
        const actuallyNew = toInsert.filter(r => !existingInsertIds.has(r.carelog_id));
        const shouldSkip = toInsert.length - actuallyNew.length;
        
        // Track resolved visits that are being inserted
        const resolvedInInsert = actuallyNew.filter(r => resolvedCarelogIds.has(r.carelog_id));
        if (resolvedInInsert.length > 0) {
          logger.info(`Inserting ${resolvedInInsert.length} resolved visits: ${resolvedInInsert.map(r => r.carelog_id).slice(0, 5).join(', ')}${resolvedInInsert.length > 5 ? '...' : ''}`);
        }
        
        // Track resolved visits that were skipped (already exist)
        const resolvedSkipped = toInsert.filter(r => existingInsertIds.has(r.carelog_id) && resolvedCarelogIds.has(r.carelog_id));
        if (resolvedSkipped.length > 0) {
          logger.info(`Skipped ${resolvedSkipped.length} resolved visits (already exist): ${resolvedSkipped.map(r => r.carelog_id).slice(0, 5).join(', ')}${resolvedSkipped.length > 5 ? '...' : ''}`);
        }
        
        if (shouldSkip > 0) {
          skipped += shouldSkip;
          logger.info(`Found ${shouldSkip} visits in toInsert that already exist (lookup missed them - counting as skipped)`);
        }
        
        if (actuallyNew.length > 0) {
          // Insert in chunks to avoid parameter limits
          const INSERT_CHUNK = 200;
          for (let i = 0; i < actuallyNew.length; i += INSERT_CHUNK) {
            const chunk = actuallyNew.slice(i, i + INSERT_CHUNK);
            const chunkCarelogIds = chunk.map(r => r.carelog_id);
            
            // Insert with conflict handling
            await db('visits')
              .insert(chunk)
              .onConflict('carelog_id')
              .ignore();
            
            // Verify inserts actually succeeded (onConflict().ignore() silently ignores conflicts)
            const verifyInserted = await db('visits')
              .whereIn('carelog_id', chunkCarelogIds)
              .select('carelog_id');
            const actuallyInsertedIds = new Set(verifyInserted.map(r => r.carelog_id));
            
            // Track resolved visits that failed to insert
            const resolvedInChunk = chunk.filter(r => resolvedCarelogIds.has(r.carelog_id));
            const resolvedFailed = resolvedInChunk.filter(r => !actuallyInsertedIds.has(r.carelog_id));
            if (resolvedFailed.length > 0) {
              logger.warn(`⚠️  WARNING: ${resolvedFailed.length} resolved visits failed to insert (onConflict ignored): ${resolvedFailed.map(r => r.carelog_id).join(', ')}`);
            }
            
            inserted += actuallyInsertedIds.size;
            const failedInserts = chunkCarelogIds.filter(id => !actuallyInsertedIds.has(id));
            if (failedInserts.length > 0) {
              skipped += failedInserts.length;
              logger.warn(`⚠️  WARNING: ${failedInserts.length} visits failed to insert (likely conflict): ${failedInserts.slice(0, 5).join(', ')}${failedInserts.length > 5 ? '...' : ''}`);
            }
          }
        }
      }

      // Bulk update changed records
      if (toUpdate.length > 0) {
        for (const update of toUpdate) {
          const { carelog_id, ...updateData } = update;
          await db('visits')
            .where('carelog_id', carelog_id)
            .update(updateData);
        }
        updated += toUpdate.length;
      }

      // Summary of resolved visits in this batch
      const resolvedInBatch = Array.from(resolvedCarelogIds).filter(id => carelogIds.includes(id));
      if (resolvedInBatch.length > 0) {
        const resolvedInToInsert = toInsert.filter(r => resolvedCarelogIds.has(r.carelog_id)).map(r => r.carelog_id);
        const resolvedInToUpdate = toUpdate.filter(r => resolvedCarelogIds.has(r.carelog_id)).map(r => r.carelog_id);
        const resolvedInOrphaned = orphanedVisits.filter(o => resolvedCarelogIds.has(o.entity_id)).map(o => o.entity_id);
        const resolvedSkipped = resolvedInBatch.filter(id => 
          !resolvedInToInsert.includes(id) && 
          !resolvedInToUpdate.includes(id) && 
          !resolvedInOrphaned.includes(id)
        );
        
        if (resolvedInToInsert.length > 0) {
          logger.info(`Batch ${Math.floor(offset / BATCH_SIZE) + 1}: ${resolvedInToInsert.length} resolved visits added to toInsert`);
        }
        if (resolvedInToUpdate.length > 0) {
          logger.info(`Batch ${Math.floor(offset / BATCH_SIZE) + 1}: ${resolvedInToUpdate.length} resolved visits added to toUpdate`);
        }
        if (resolvedInOrphaned.length > 0) {
          logger.warn(`Batch ${Math.floor(offset / BATCH_SIZE) + 1}: ${resolvedInOrphaned.length} resolved visits added to orphaned (shouldn't happen!): ${resolvedInOrphaned.slice(0, 3).join(', ')}`);
        }
        if (resolvedSkipped.length > 0) {
          logger.warn(`Batch ${Math.floor(offset / BATCH_SIZE) + 1}: ${resolvedSkipped.length} resolved visits skipped (hash match/idempotent): ${resolvedSkipped.slice(0, 3).join(', ')}`);
        }
      }

      totalProcessed += stagingBatch.length;
      if (totalProcessed % 50000 === 0 || totalProcessed === total) {
        logger.info(`Progress: ${totalProcessed}/${total} processed (${inserted} inserted, ${updated} updated, ${skipped} skipped [no changes], ${orphaned} orphaned)`);
      }
    }

    // Final summary: Check status of resolved visits
    const allResolvedVisits = await db('orphaned_visit_resolutions')
      .where('resolution_status', 'auto_resolved')
      .select('carelog_id');
    const resolvedCarelogIdsSet = new Set(allResolvedVisits.map(r => r.carelog_id));
    
    const resolvedInWarehouse = await db('visits')
      .whereIn('carelog_id', Array.from(resolvedCarelogIdsSet))
      .select('carelog_id');
    const resolvedInWarehouseSet = new Set(resolvedInWarehouse.map(r => r.carelog_id));
    const resolvedNotInWarehouse = Array.from(resolvedCarelogIdsSet).filter(id => !resolvedInWarehouseSet.has(id));
    
    if (resolvedNotInWarehouse.length > 0) {
      logger.warn(`⚠️  WARNING: ${resolvedNotInWarehouse.length} auto-resolved visits are NOT in warehouse: ${resolvedNotInWarehouse.slice(0, 5).join(', ')}${resolvedNotInWarehouse.length > 5 ? '...' : ''}`);
      logger.warn(`These visits may need to be manually reviewed or re-run through the pipeline`);
    } else {
      logger.info(`✅ All ${resolvedCarelogIdsSet.size} auto-resolved visits are now in warehouse`);
    }
    
    logger.info(`Visit merge completed: ${inserted} inserted, ${updated} updated, ${skipped} skipped (hash unchanged - idempotent), ${orphaned} orphaned (missing caregiver)`);
  } catch (error) {
    logger.error('Visit merge failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

interface DerivedVisitFields {
  duration_minutes: number | null;
  is_late_start: boolean;
  is_missing_clock_out: boolean;
  is_no_show: boolean;
  is_inferred: boolean;
  comment_length: number | null;
}

function deriveVisitFields(staging: any): DerivedVisitFields {
  const result: DerivedVisitFields = {
    duration_minutes: null,
    is_late_start: false,
    is_missing_clock_out: false,
    is_no_show: false,
    is_inferred: false,
    comment_length: staging.general_comment_char_count || null
  };

  // Calculate duration if both clock-in and clock-out exist
  if (staging.clock_in_actual_datetime && staging.clock_out_actual_datetime) {
    const durationMs = staging.clock_out_actual_datetime.getTime() - staging.clock_in_actual_datetime.getTime();
    result.duration_minutes = Math.round(durationMs / (1000 * 60));
  } else {
    result.is_missing_clock_out = true;
  }

  // Check for late start (>10 minutes after scheduled)
  if (staging.start_datetime && staging.clock_in_actual_datetime) {
    const lateMs = staging.clock_in_actual_datetime.getTime() - staging.start_datetime.getTime();
    const lateMinutes = lateMs / (1000 * 60);
    result.is_late_start = lateMinutes > 10;
  }

  // Check for no-show (scheduled but no clock-in)
  if (staging.start_datetime && !staging.clock_in_actual_datetime) {
    result.is_no_show = true;
  }

  // Mark as inferred if we're missing critical data
  if (!staging.clock_in_actual_datetime || !staging.clock_out_actual_datetime) {
    result.is_inferred = true;
  }

  return result;
}

// CLI execution
if (require.main === module) {
  mergeVisits()
    .then(() => {
      logger.info('Visit merge job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Visit merge job failed', { error });
      process.exit(1);
    });
}

