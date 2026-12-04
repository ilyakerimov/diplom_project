INSERT INTO courses (name)
SELECT 'Python-разработка'
WHERE NOT EXISTS (SELECT 1 FROM courses WHERE name = 'Python-разработка');
INSERT INTO courses (name)
SELECT 'Web-дизайн'
WHERE NOT EXISTS (SELECT 1 FROM courses WHERE name = 'Web-дизайн');
