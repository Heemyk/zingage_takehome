import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('freshness_metadata', (table) => {
    table.increments('id').primary();
    table.string('source_name', 255).notNullable().unique();
    table.timestamp('last_ingested_at').nullable();
    table.timestamp('last_transformed_at').nullable();
    table.timestamp('source_max_timestamp').nullable();
    table.integer('ingestion_lag_minutes').nullable();
    table.integer('transform_lag_minutes').nullable();
    table.enum('freshness_status', ['fresh', 'stale', 'critical']).defaultTo('fresh');
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index('source_name');
    table.index('freshness_status');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('freshness_metadata');
}

