-- Run daily as a dedicated maintenance role. Match the metadata interval to the
-- deployment policy, and apply the same lifecycle to backups and Kafka retention.
BEGIN;
DELETE FROM audit.payload WHERE expires_at <= now();
DELETE FROM audit.event WHERE occurred_at < now() - (:'metadata_days'::integer * interval '1 day')
  AND expires_at <= now();
COMMIT;
