-- Fix: PostgreSQL regular expressions allow repetition counts up to 255, so the
-- "{1,512}" in WhatsAppTemplate_name (added in 20261215000002, same phase,
-- never released) rejected every row. Same rule, length checked separately.
ALTER TABLE "WhatsAppTemplate" DROP CONSTRAINT "WhatsAppTemplate_name";
ALTER TABLE "WhatsAppTemplate" ADD CONSTRAINT "WhatsAppTemplate_name" CHECK (
  length("templateName") BETWEEN 1 AND 512 AND "templateName" ~ '^[a-z0-9_]+$'
  AND "language" ~ '^[a-z]{2,3}(_[A-Z]{2})?$' AND cardinality("parameters") <= 20
);
