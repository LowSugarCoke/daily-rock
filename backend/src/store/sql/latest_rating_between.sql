SELECT r.id AS rating_id, r.daily_selection_id AS song_id,
       s.title, s.artist, s.era, s.genre_tags, s.youtube_id, s.album, s.year, s.cover_url, s.cover_color,
       r.rating, r.note, r.timestamp
FROM ratings r
JOIN songs s ON r.daily_selection_id = s.id
WHERE r.timestamp >= ?1 AND r.timestamp < ?2
ORDER BY r.timestamp DESC, CAST(s.id AS INTEGER) DESC
LIMIT 1
