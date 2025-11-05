import { Knex } from 'knex';

/**
 * Migration 008: Add anomaly resolution metadata to warehouse tables
 * Allows queries to filter by confidence level and anomaly type
 */
export async function up(knex: Knex): Promise<void> {
  // Add anomaly metadata fields to visits table
  await knex.schema.alterTable('visits', (table) => {
    // Metadata about resolution (if this visit was resolved from an anomaly)
    table.decimal('resolution_confidence', 5, 2).nullable(); // 0-100, null = no anomaly/resolved
    table.string('resolution_strategy', 50).nullable(); // Strategy used: 'parent_pattern_100pct', 'proximity', 'historical'
    table.string('original_anomaly_type', 100).nullable(); // Type of anomaly: 'missing_foreign_key', etc.
    table.boolean('was_resolved_from_anomaly').defaultTo(false); // Flag: was this record resolved from anomaly?
    table.timestamp('resolved_at').nullable(); // When was this anomaly resolved?
    
    // Index for querying by confidence level
    table.index('resolution_confidence');
    table.index('was_resolved_from_anomaly');
    table.index('original_anomaly_type');
  });

  // Add similar fields to caregivers table (for future use)
  await knex.schema.alterTable('caregivers', (table) => {
    table.decimal('resolution_confidence', 5, 2).nullable();
    table.string('resolution_strategy', 50).nullable();
    table.string('original_anomaly_type', 100).nullable();
    table.boolean('was_resolved_from_anomaly').defaultTo(false);
    table.timestamp('resolved_at').nullable();
    
    table.index('resolution_confidence');
    table.index('was_resolved_from_anomaly');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('visits', (table) => {
    table.dropIndex('original_anomaly_type');
    table.dropIndex('was_resolved_from_anomaly');
    table.dropIndex('resolution_confidence');
    table.dropColumn('resolved_at');
    table.dropColumn('was_resolved_from_anomaly');
    table.dropColumn('original_anomaly_type');
    table.dropColumn('resolution_strategy');
    table.dropColumn('resolution_confidence');
  });

  await knex.schema.alterTable('caregivers', (table) => {
    table.dropIndex('was_resolved_from_anomaly');
    table.dropIndex('resolution_confidence');
    table.dropColumn('resolved_at');
    table.dropColumn('was_resolved_from_anomaly');
    table.dropColumn('original_anomaly_type');
    table.dropColumn('resolution_strategy');
    table.dropColumn('resolution_confidence');
  });
}

