let migrating = false;

/** True while this client is writing a migration, so reconcilers can wait for it to finish instead of reacting. */
export const worldMigrating = () => migrating;

/** Set migration-in-progress state (used by module/migrations/index.mjs). */
export const setWorldMigrating = value => {
  migrating = Boolean(value);
};
