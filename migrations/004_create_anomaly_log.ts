import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('anomaly_log', (table) => {
    table.increments('id').primary();
    table.enum('entity_type', ['caregiver', 'visit']).notNullable();
    table.string('entity_id', 255).notNullable();
    table.string('field_name', 255).nullable();
    table.string('issue_type', 100).notNullable();
    table.jsonb('details').notNullable();
    table.enum('severity', ['warning', 'error']).defaultTo('warning');
    table.timestamp('created_at').defaultTo(knex.fn.now());
    
    table.index('entity_type');
    table.index('entity_id');
    table.index('issue_type');
    table.index('severity');
    table.index('created_at');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('anomaly_log');
}

