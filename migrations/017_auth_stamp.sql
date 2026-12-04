-- Each account row gets its own session stamp. A replaced database mints new
-- stamps, so a browser cookie from the previous database cannot sign in as
-- whoever reused the same numeric id.

ALTER TABLE "user" ADD COLUMN IF NOT EXISTS auth_stamp TEXT;

UPDATE "user"
SET auth_stamp = md5(id::text || ':' || clock_timestamp()::text || ':' || random()::text)
WHERE auth_stamp IS NULL OR btrim(auth_stamp) = '';

ALTER TABLE "user" ALTER COLUMN auth_stamp SET DEFAULT md5(clock_timestamp()::text || ':' || random()::text);
ALTER TABLE "user" ALTER COLUMN auth_stamp SET NOT NULL;
