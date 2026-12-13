INSERT INTO ratings (id, daily_selection_id, rating, note, timestamp)
VALUES (?1, ?2, ?3, ?4, COALESCE(?5, CURRENT_TIMESTAMP))
ON CONFLICT(daily_selection_id) DO UPDATE SET rating=?3, note=?4
