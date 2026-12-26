import type {MigrationPlan} from '../infra/sqlite/application.js';

// Append one step per schema version, using the owning modules' public operations.
export const migrations:MigrationPlan={
  baseline:7,
  current:7,
  steps:[],
};
