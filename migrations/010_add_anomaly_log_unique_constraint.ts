import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Add unique constraint to prevent duplicate anomaly log entries
  // This ensures idempotency - same orphaned visit won't be logged multiple times
  await knex.schema.alterTable('anomaly_log', (table) => {
    table.unique(['entity_type', 'entity_id', 'issue_type'], {
      indexName: 'anomaly_log_unique_entity_issue'
    });
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('anomaly_log', (table) => {
    table.dropUnique(['entity_type', 'entity_id', 'issue_type'], 'anomaly_log_unique_entity_issue');
  });
}

