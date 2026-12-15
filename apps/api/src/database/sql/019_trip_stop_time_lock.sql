SET @has_time_locked_column = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trip_stops'
    AND COLUMN_NAME = 'time_locked'
);

SET @migration_sql = IF(
  @has_time_locked_column = 0,
  'ALTER TABLE trip_stops ADD COLUMN time_locked TINYINT NOT NULL DEFAULT 0',
  'SELECT 1'
);

PREPARE migration_stmt FROM @migration_sql;
EXECUTE migration_stmt;
DEALLOCATE PREPARE migration_stmt;
