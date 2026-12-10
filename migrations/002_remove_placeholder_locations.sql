-- Migration 2. Earlier versions showed made-up places ("Innovation Lab, Room 204", "Lecture Hall B", ...).
-- Remove them, but ONLY where nobody has changed them, so anything you typed yourself is kept.
UPDATE settings SET value = '' WHERE key = 'location' AND value = 'Innovation Lab, Room 204';
UPDATE settings SET value = 'Nanjing Tech University' WHERE key = 'university' AND value = 'Nanjing Tech';
UPDATE events SET location = '' WHERE is_demo = 1 AND location IN ('Innovation Lab, Room 204', 'Lecture Hall B', 'Main Auditorium', 'Computer Lab 3');
