import { runETLPipeline } from './etl/orchestrator';
import { logger } from './lib/logger';

async function main() {
  logger.info('Zingage ETL System starting...');
  await runETLPipeline();
}

main().catch((error) => {
  logger.error('Fatal error', { error });
  process.exit(1);
});

