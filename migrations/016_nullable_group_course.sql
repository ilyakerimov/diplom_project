-- Some older databases require groups.course_id. The CRM course is optional:
-- deleting a course detaches its groups instead of deleting them.

ALTER TABLE groups
  ALTER COLUMN course_id DROP NOT NULL;
