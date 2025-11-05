import { Knex } from 'knex';

/**
 * Migration 009: Add indexes to staging tables for duplicate detection performance
 * These indexes dramatically speed up GROUP BY operations for email, phone, external_id
 */
export async function up(knex: Knex): Promise<void> {
  // Add indexes to caregivers_staging for duplicate detection (if not already present)
  // Note: Migration 001 may have already created these, so use CREATE INDEX IF NOT EXISTS
  await knex.raw(`
    CREATE INDEX IF NOT EXISTS caregivers_staging_email_index ON caregivers_staging(email);
    CREATE INDEX IF NOT EXISTS caregivers_staging_phone_number_index ON caregivers_staging(phone_number);
    CREATE INDEX IF NOT EXISTS caregivers_staging_external_id_index ON caregivers_staging(external_id);
  `);

  // Add indexes to visits_staging for duplicate detection (if not already present)
  // Note: caregiver_id index may already exist from migration 001
  await knex.raw(`
    CREATE INDEX IF NOT EXISTS visits_staging_caregiver_id_index ON visits_staging(caregiver_id);
    CREATE INDEX IF NOT EXISTS visits_staging_parent_id_index ON visits_staging(parent_id);
    CREATE INDEX IF NOT EXISTS visits_staging_start_datetime_index ON visits_staging(start_datetime);
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('caregivers_staging', (table) => {
    table.dropIndex('external_id');
    table.dropIndex('phone_number');
    table.dropIndex('email');
  });

  await knex.schema.alterTable('visits_staging', (table) => {
    table.dropIndex('start_datetime');
    table.dropIndex('parent_id');
    table.dropIndex('caregiver_id');
  });
}

