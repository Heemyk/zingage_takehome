import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Table for tracking orphaned visit resolution attempts and results
  await knex.schema.createTable('orphaned_visit_resolutions', (table) => {
    table.increments('id').primary();
    table.string('carelog_id', 255).notNullable();
    table.string('original_caregiver_id', 255).nullable(); // from staging
    table.string('resolved_caregiver_id', 255).notNullable();
    table.string('resolution_strategy', 50).notNullable(); // 'parent_pattern', 'proximity', 'historical', 'fuzzy'
    table.decimal('confidence_score', 5, 2).notNullable(); // 0-100
    table.string('resolution_status', 20).notNullable().defaultTo('pending'); // 'auto_resolved', 'requires_review', 'rejected', 'pending'
    table.timestamp('resolved_at').nullable();
    table.string('resolved_by', 50).defaultTo('system');
    table.text('notes').nullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.unique('carelog_id'); // One resolution per carelog_id
    table.index('resolution_status');
    table.index('confidence_score');
    table.index('resolved_caregiver_id');
  });

  // Table for unresolvable anomalies
  await knex.schema.createTable('unresolved_anomalies', (table) => {
    table.increments('id').primary();
    table.integer('anomaly_log_id').references('anomaly_log.id').onDelete('CASCADE');
    table.string('entity_type', 50).notNullable();
    table.string('entity_id', 255).notNullable();
    table.integer('resolution_attempts').defaultTo(0);
    table.timestamp('last_attempted_at').nullable();
    table.boolean('requires_manual_review').defaultTo(true);
    table.text('resolution_notes').nullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index('entity_type');
    table.index('entity_id');
    table.index('requires_manual_review');
    table.index('resolution_attempts');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('unresolved_anomalies');
  await knex.schema.dropTableIfExists('orphaned_visit_resolutions');
}

