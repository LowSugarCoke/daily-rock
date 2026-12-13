-- Migration: Replace the song catalog with VH1's "100 Greatest Rock & Roll Songs" (2000).
-- The 100 songs are served in chronological order: ids '1' to '100' run from the earliest
-- recording to the latest, ties within a year in VH1 rank order. Daily selection is the first
-- unrated song by CAST(id AS INTEGER), so it walks them 1 to 100. The list is in
-- docs/catalog/vh1-100.md and the decision in docs/adr/0008-vh1-100-greatest-catalog.md.
-- Every youtube_id was checked against YouTube oEmbed (exists and allows embedding). album and
-- cover_url come from the Apple Music / iTunes catalog, matched by hand to each song's original
-- album, and year is the first release of the recording. cover_color is the dominant colour of
-- the 600x600 cover, precomputed so the page can tint itself. The 27 songs that were
-- already in the catalog keep their covers and colours but get new ids, through song_remap.
--
-- Existing ratings stay attached to the same song. ratings.daily_selection_id has no foreign
-- key (nothing to defer), but it is UNIQUE, so the ratings are moved in two steps through an
-- 'old:' prefix: moving each rating straight to its new id could briefly give two ratings the
-- same id. A rated song that is not on the VH1 list keeps its song at id 1000 + its old id,
-- after the 100, so it is never picked as unrated. Unrated songs not on the list are dropped.

CREATE TABLE song_remap (
    old_id TEXT PRIMARY KEY,
    new_id TEXT NOT NULL UNIQUE
);

-- The songs that are in both the old catalog and the VH1 list (same title and artist).
INSERT INTO song_remap (old_id, new_id) VALUES
  ('1', '10'),
  ('2', '57'),
  ('3', '82'),
  ('4', '3'),
  ('6', '1'),
  ('8', '7'),
  ('10', '19'),
  ('11', '23'),
  ('13', '28'),
  ('14', '29'),
  ('16', '31'),
  ('17', '36'),
  ('18', '42'),
  ('19', '48'),
  ('20', '47'),
  ('21', '44'),
  ('23', '43'),
  ('24', '54'),
  ('30', '66'),
  ('36', '77'),
  ('37', '78'),
  ('38', '81'),
  ('39', '88'),
  ('45', '87'),
  ('49', '92'),
  ('55', '97'),
  ('66', '100');

-- Rated songs that are not on the VH1 list are parked after id 100.
INSERT INTO song_remap (old_id, new_id)
SELECT s.id, CAST(1000 + CAST(s.id AS INTEGER) AS TEXT)
FROM songs s
WHERE s.id NOT IN (SELECT old_id FROM song_remap)
  AND s.id IN (SELECT daily_selection_id FROM ratings);

-- Keep only the parked songs (and give them their new id), then add the 100 VH1 songs.
DELETE FROM songs
WHERE id NOT IN (SELECT old_id FROM song_remap WHERE CAST(new_id AS INTEGER) > 100);

UPDATE songs SET id = (SELECT new_id FROM song_remap WHERE old_id = songs.id);

INSERT INTO songs (id, title, artist, era, genre_tags, youtube_id, album, year, cover_url, cover_color) VALUES
('1', 'Rock Around the Clock', 'Bill Haley & His Comets', '1950s', '["Rock ''n'' Roll"]', 'hzYBEJgKjv0', 'Rock Around the Clock', 1954, 'https://is1-ssl.mzstatic.com/image/thumb/Music128/v4/8e/bd/2c/8ebd2c64-b1f6-82f0-0c9e-603035c964b4/00602577271458.rgb.jpg/600x600bb.jpg', '#cd2137'),
('2', 'Hound Dog', 'Elvis Presley', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', '-eHJ12Vhpyc', 'Elvis'' Golden Records', 1956, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/f6/79/3f/f6793f98-3807-89d4-929f-531e1ca56ed4/886444095471.jpg/600x600bb.jpg', '#d85539'),
('3', 'Heartbreak Hotel', 'Elvis Presley', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', 'e9BLw4W5KU8', 'Elvis'' Golden Records', 1956, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/f6/79/3f/f6793f98-3807-89d4-929f-531e1ca56ed4/886444095471.jpg/600x600bb.jpg', '#db5d3e'),
('4', 'Blue Suede Shoes', 'Carl Perkins', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', 'mvsYRAc-BWA', 'Blue Suede Shoes / Honey Don''t', 1956, 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/72/eb/52/72eb5262-950d-c8cc-4eb5-d52d1b2c86e6/00015047900534_Cover.jpg/600x600bb.jpg', '#f7cc06'),
('5', 'Jailhouse Rock', 'Elvis Presley', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', 'PpsUOOfb-vE', 'Elvis'' Golden Records', 1957, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/f6/79/3f/f6793f98-3807-89d4-929f-531e1ca56ed4/886444095471.jpg/600x600bb.jpg', '#d85539'),
('6', 'That''ll Be the Day', 'Buddy Holly and the Crickets', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', 'M4TfFTmITLo', 'The "Chirping" Crickets', 1957, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/b3/4c/a9/b34ca91a-fb8b-6658-ea64-5b4e4f2738b5/06UMGIM15346.rgb.jpg/600x600bb.jpg', '#69a4cd'),
('7', 'Great Balls of Fire', 'Jerry Lee Lewis', '1950s', '["Rock ''n'' Roll"]', 'V_FAqr6rP4w', 'Great Balls of Fire', 1957, 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/d2/32/f9/d232f9bf-dd25-e7f2-6e7c-176bd938d0c8/00015047901005_Cover.jpg/600x600bb.jpg', '#fbd004'),
('8', 'All Shook Up', 'Elvis Presley', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', '23zLefwiii4', 'Elvis'' Golden Records', 1957, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/f6/79/3f/f6793f98-3807-89d4-929f-531e1ca56ed4/886444095471.jpg/600x600bb.jpg', '#d85539'),
('9', 'Whole Lotta Shakin'' Goin'' On', 'Jerry Lee Lewis', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', 'GN8VV8CHnrk', 'Jerry Lee Lewis', 1957, 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/e2/2b/81/e22b81d9-1187-4e0c-90bc-cc80b7cbb69d/00015047800278_Cover.jpg/600x600bb.jpg', '#d7412d'),
('10', 'Johnny B. Goode', 'Chuck Berry', '1950s', '["Rock ''n'' Roll"]', 'uFeZ_x--aRg', 'Berry Is On Top', 1958, 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/74/86/9f/74869f4f-c52b-289b-31a7-9ac9fec31e2d/06UMGIM70785.rgb.jpg/600x600bb.jpg', '#eda273'),
('11', 'Good Golly, Miss Molly', 'Little Richard', '1950s', '["Rock ''n'' Roll", "R&B"]', 'ZVQV-1Fzl3w', 'Little Richard', 1958, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/d2/a7/07/d2a707de-b008-beb8-a412-c03e3a9668e3/00888072348103.rgb.jpg/600x600bb.jpg', '#010101'),
('12', 'Summertime Blues', 'Eddie Cochran', '1950s', '["Rock ''n'' Roll", "Rockabilly"]', '1C38Zevwyx4', '12 of His Biggest Hits', 1958, 'https://is1-ssl.mzstatic.com/image/thumb/Music128/v4/98/21/c7/9821c703-81e5-c0d4-0031-1c69d31c4adb/00602557244359.rgb.jpg/600x600bb.jpg', '#090c0d'),
('13', 'La Bamba', 'Ritchie Valens', '1950s', '["Rock ''n'' Roll", "Latin Rock"]', 'BycLmWI97Nc', 'Ritchie Valens', 1958, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/08/bb/23/08bb23ae-ff61-5a82-4ff7-c649cda74ca6/mzi.fewiedaj.jpg/600x600bb.jpg', '#e4d7ca'),
('14', 'What''d I Say', 'Ray Charles', '1950s', '["R&B", "Soul"]', '0FcjvFGvT0Q', 'What''d I Say', 1959, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/f0/90/01/f09001e4-c6ab-d410-0fed-4717a8b4b9f0/s06.vuowopub.jpg/600x600bb.jpg', '#fcfdf8'),
('15', 'The Twist', 'Chubby Checker', '1960s', '["Rock ''n'' Roll", "R&B"]', '-CCgDvUM4TM', 'Twist with Chubby Checker', 1960, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/49/0e/7b/490e7bc2-c9dc-0387-81db-12726dfbf098/20UMGIM61456.rgb.jpg/600x600bb.jpg', '#09090a'),
('16', 'Crazy', 'Patsy Cline', '1960s', '["Country", "Pop"]', '7PqtUULmZSE', 'Showcase', 1961, 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/c4/e4/63/c4e463f7-6bf5-fa4b-a01e-2af6ae17b9c2/19UMGIM97633.rgb.jpg/600x600bb.jpg', '#d9664b'),
('17', 'Stand By Me', 'Ben E. King', '1960s', '["Soul", "R&B"]', 'vkUeWTBH1Kg', 'Don''t Play That Song!', 1961, 'https://is1-ssl.mzstatic.com/image/thumb/Music/y2005/m06/d02/h06/s05.iowydpqe.jpg/600x600bb.jpg', '#fefef9'),
('18', 'Louie Louie', 'The Kingsmen', '1960s', '["Garage Rock"]', 'xKt75jUuKJY', 'The Best of the Kingsmen', 1963, 'https://is1-ssl.mzstatic.com/image/thumb/Music123/v4/60/67/f0/6067f0f4-d7c6-7399-6163-b886e5223912/669910737156.jpg/600x600bb.jpg', '#770401'),
('19', 'I Want to Hold Your Hand', 'The Beatles', '1960s', '["British Invasion", "Pop Rock"]', 'v1HDt1tknTc', '1', 1963, 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/f2/98/fb/f298fb48-1e0e-6ad4-4cff-fb824b77f02e/15UMGIM59587.rgb.jpg/600x600bb.jpg', '#e41b13'),
('20', 'Blowin'' in the Wind', 'Bob Dylan', '1960s', '["Folk"]', 'MMFj8uDubsE', 'The Freewheelin'' Bob Dylan', 1963, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/63/3c/98/633c98ab-b4f3-3f40-798b-bdb49d923468/074640878626.jpg/600x600bb.jpg', '#968a78'),
('21', 'Twist and Shout', 'The Beatles', '1960s', '["British Invasion", "Rock ''n'' Roll"]', '2RicaUqd9Hg', 'Please Please Me', 1963, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/9c/ff/b5/9cffb5a6-a37f-c84a-7240-0333a071bc92/00602567725275.rgb.jpg/600x600bb.jpg', '#fcfdfe'),
('22', 'She Loves You', 'The Beatles', '1960s', '["British Invasion", "Pop Rock"]', 'nGbWU8S3vzs', 'Past Masters', 1963, 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/01/69/02/01690216-48fc-1c54-b1de-48170d16b1c3/00602567725268.rgb.jpg/600x600bb.jpg', '#000000'),
('23', 'You Really Got Me', 'The Kinks', '1960s', '["British Invasion", "Garage Rock"]', 'fTTsY-oz6Go', 'Kinks', 1964, 'https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/5b/84/2b/5b842bd9-2e36-912c-b791-e3574785bfe8/4050538365245.jpg/600x600bb.jpg', '#4c2119'),
('24', 'Oh, Pretty Woman', 'Roy Orbison', '1960s', '["Rock ''n'' Roll", "Pop Rock"]', '3KFvoDDs0XM', 'Oh! Pretty Woman', 1964, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/30/a2/b6/30a2b6ef-d9fb-738c-07e5-97028b39d430/dj.hcobukpd.jpg/600x600bb.jpg', '#fdfbee'),
('25', 'My Girl', 'The Temptations', '1960s', '["Soul", "R&B"]', '9d8SzIUxUqA', 'The Temptations Sing Smokey', 1964, 'https://is1-ssl.mzstatic.com/image/thumb/Music123/v4/84/2d/f1/842df19d-e5f4-3b9f-9405-6779bbc43fe0/06UMGIM07353.rgb.jpg/600x600bb.jpg', '#060709'),
('26', 'A Hard Day''s Night', 'The Beatles', '1960s', '["British Invasion", "Pop Rock"]', 'zx2TFk0vh1I', 'A Hard Day''s Night', 1964, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/db/a2/7a/dba27a46-3685-508d-d32e-a0e73cc82251/00602567713296.rgb.jpg/600x600bb.jpg', '#282425'),
('27', 'Gloria', 'Them', '1960s', '["Garage Rock", "British Invasion"]', 'VlWiQ69DGE0', 'The "Angry" Young Them!', 1964, 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/38/a5/28/38a528d0-3e60-79ae-c8cb-e8edfa24245e/198704630101_Cover.jpg/600x600bb.jpg', '#362315'),
('28', '(I Can''t Get No) Satisfaction', 'The Rolling Stones', '1960s', '["British Invasion", "Blues Rock"]', 'MSSxnv1_J2g', 'Out of Our Heads', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music113/v4/6b/8c/5b/6b8c5bc2-cbf3-5d48-ac10-565dd728802b/13ABKIM00023.rgb.jpg/600x600bb.jpg', '#d4b2a4'),
('29', 'Like a Rolling Stone', 'Bob Dylan', '1960s', '["Folk Rock"]', 'IwOfCgkyEj0', 'Highway 61 Revisited', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/f8/ff/c0/f8ffc056-55b4-2033-657d-32492d1eea25/827969239926.jpg/600x600bb.jpg', '#9d856f'),
('30', 'Yesterday', 'The Beatles', '1960s', '["British Invasion", "Folk Rock"]', 'NrgmdOz227I', 'Help!', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/1a/19/db/1a19db26-17ad-b986-11a9-f72ac7a6194b/18UMGIM31214.rgb.jpg/600x600bb.jpg', '#ffffff'),
('31', 'My Generation', 'The Who', '1960s', '["British Invasion", "Mod"]', 'fRipFYoji2A', 'My Generation', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music123/v4/92/a4/85/92a48542-339e-7e9a-17d9-01817b6a2f1e/07UMGIM18236.rgb.jpg/600x600bb.jpg', '#668da1'),
('32', 'I Got You (I Feel Good)', 'James Brown', '1960s', '["Soul", "Funk"]', 'pTdihu-mp90', 'I Got You (I Feel Good)', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/a4/31/1b/a4311b0e-0bf7-eeba-da20-aec06db2b20a/12UMGIM10573.rgb.jpg/600x600bb.jpg', '#293328'),
('33', 'California Dreamin''', 'The Mamas and the Papas', '1960s', '["Folk Rock"]', 'f7ztKV_BJyo', 'If You Can Believe Your Eyes and Ears', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/19/39/88/193988e9-02c3-b879-5881-2d31c9774bbf/06UMGIM04100.rgb.jpg/600x600bb.jpg', '#f9d8c6'),
('34', 'California Girls', 'The Beach Boys', '1960s', '["Surf Rock", "Pop Rock"]', 'DR2lvcdKSdU', 'Summer Days (And Summer Nights!!)', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/8a/f6/2c/8af62caf-276b-4fe3-4532-1fffa08a1ec4/13UABIM55015.rgb.jpg/600x600bb.jpg', '#d9ecf5'),
('35', 'In the Midnight Hour', 'Wilson Pickett', '1960s', '["Soul", "R&B"]', 'Il-usrZxGns', 'In the Midnight Hour', 1965, 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/b9/06/90/b90690ed-d55a-d846-436a-fbd4e0473990/081227127527.jpg/600x600bb.jpg', '#3c3266'),
('36', 'Good Vibrations', 'The Beach Boys', '1960s', '["Pop Rock", "Psychedelic Rock"]', 'apBWI6xrbLY', 'Smiley Smile', 1966, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/ef/b9/c5/efb9c577-61e6-b381-ca38-b1615081d677/13UABIM03827.rgb.jpg/600x600bb.jpg', '#5a6f4f'),
('37', 'Wild Thing', 'The Troggs', '1960s', '["Garage Rock"]', 'gSWInYFVksg', 'From Nowhere', 1966, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/b7/7b/ec/b77bec39-6111-7576-a78c-685743ca59b5/19UMGIM69629.rgb.jpg/600x600bb.jpg', '#eb933c'),
('38', 'For What It''s Worth', 'Buffalo Springfield', '1960s', '["Folk Rock"]', '80_39eAx3z8', 'Buffalo Springfield', 1966, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/14/12/bb/1412bb4b-d4bd-3fb6-e282-3e96b5988eed/mzi.vdwggpmt.jpg/600x600bb.jpg', '#060708'),
('39', 'God Only Knows', 'The Beach Boys', '1960s', '["Baroque Pop", "Pop Rock"]', 'u90beUXTKwo', 'Pet Sounds', 1966, 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/35/bb/c4/35bbc4eb-9387-97b0-b138-64b7a949ea43/13UABIM03512.rgb.jpg/600x600bb.jpg', '#438d52'),
('40', 'Gimme Some Lovin''', 'The Spencer Davis Group', '1960s', '["British Invasion", "Blues Rock"]', 'BuQ3PaFyb9A', 'The Best of the Spencer Davis Group', 1966, 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/14/42/74/144274e1-5c87-6a1d-82b3-f1f5e8b9cfb7/00077774659857.jpg/600x600bb.jpg', '#282324'),
('41', 'Respect', 'Aretha Franklin', '1960s', '["Soul", "R&B"]', 'A134hShx_gw', 'I Never Loved a Man the Way I Love You', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/d1/31/ee/d131eec4-614c-d661-b580-3dc32b8547e8/603497896622.jpg/600x600bb.jpg', '#d8d8e2'),
('42', 'Light My Fire', 'The Doors', '1960s', '["Psychedelic Rock"]', 'qoX6AKuYWL8', 'The Doors', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/97/e2/ce/97e2ce16-02e1-54f6-3896-dcc55249ff7d/603497838738.jpg/600x600bb.jpg', '#6f5a31'),
('43', 'A Day in the Life', 'The Beatles', '1960s', '["Psychedelic Rock", "Art Rock"]', 'UYeV7jLBXvA', 'Sgt. Pepper''s Lonely Hearts Club Band', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/6f/79/8d/6f798d84-7475-8525-fc91-f7b51b2b5a9b/00602567725428.rgb.jpg/600x600bb.jpg', '#a8866c'),
('44', 'Purple Haze', 'Jimi Hendrix', '1960s', '["Psychedelic Rock", "Hard Rock"]', 'WGoDaYjdfSg', 'Are You Experienced', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/00/67/45/006745f5-95d5-5a06-35ed-d515e9cfd7d8/dj.tbwlxwoh.jpg/600x600bb.jpg', '#d9ce1d'),
('45', 'Brown Eyed Girl', 'Van Morrison', '1960s', '["Pop Rock", "Folk Rock"]', 'UfmkgQRmmeE', 'Blowin'' Your Mind!', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/49/54/07/4954073b-9f8c-0f62-0d38-35845b530f08/886445460452_Cover.jpg/600x600bb.jpg', '#a6593d'),
('46', 'Strawberry Fields Forever', 'The Beatles', '1960s', '["Psychedelic Rock"]', 'HtUH9z_Oey8', 'Magical Mystery Tour', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/43/0e/37/430e3790-75d5-c96a-1380-f9d9803aa700/18UMGIM31245.rgb.jpg/600x600bb.jpg', '#e6b819'),
('47', 'Sunshine of Your Love', 'Cream', '1960s', '["Blues Rock", "Psychedelic Rock"]', 'f3y8jf01UY8', 'Disraeli Gears', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/9f/3f/da/9f3fdaab-98af-bec1-633c-212a2705ccf3/00602537802913.rgb.jpg/600x600bb.jpg', '#c03a3e'),
('48', 'Somebody to Love', 'Jefferson Airplane', '1960s', '["Psychedelic Rock"]', 'RD4TFzkY5F0', 'Surrealistic Pillow', 1967, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/5c/bd/17/5cbd17d6-ceea-e185-e889-ee494cc650da/828765035125.jpg/600x600bb.jpg', '#d1819f'),
('49', 'Hey Jude', 'The Beatles', '1960s', '["British Invasion", "Pop Rock"]', 'A_MjCqQoLLA', 'Past Masters', 1968, 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/01/69/02/01690216-48fc-1c54-b1de-48170d16b1c3/00602567725268.rgb.jpg/600x600bb.jpg', '#000000'),
('50', 'Sympathy for the Devil', 'The Rolling Stones', '1960s', '["Blues Rock", "Classic Rock"]', 'Jwtyn-L-2gQ', 'Beggars Banquet', 1968, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/a3/d1/78/a3d178a8-f1c2-c1c3-1c5d-d78ab3af9768/20UMGIM13726.rgb.jpg/600x600bb.jpg', '#c69757'),
('51', '(Sittin'' On) The Dock of the Bay', 'Otis Redding', '1960s', '["Soul", "R&B"]', 'rTVjnBo96Ug', 'The Dock of the Bay', 1968, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/83/e1/02/83e102bb-b5b8-78ea-10ce-8f210211a9a8/603497889945.jpg/600x600bb.jpg', '#1c2526'),
('52', 'All Along the Watchtower', 'The Jimi Hendrix Experience', '1960s', '["Psychedelic Rock", "Hard Rock"]', 'TLV4_xaYynY', 'Electric Ladyland', 1968, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/a6/b8/45/a6b84589-6ff7-a462-9ff9-170b724980d5/dj.wjkdwlks.jpg/600x600bb.jpg', '#c94545'),
('53', 'I Heard It Through the Grapevine', 'Marvin Gaye', '1960s', '["Soul", "R&B"]', 'VWG3npfEoHo', 'In the Groove', 1968, 'https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/d9/95/96/d9959694-4a83-4cf4-63bf-f174faac4df5/14UMGIM55417.rgb.jpg/600x600bb.jpg', '#77b744'),
('54', 'Born to Be Wild', 'Steppenwolf', '1960s', '["Hard Rock"]', 'igvP806798U', 'Steppenwolf', 1968, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/ec/b2/63/ecb263f0-55dd-6430-a916-f8c6d14430a6/00602537845194.rgb.jpg/600x600bb.jpg', '#dcdcdc'),
('55', 'Jumpin'' Jack Flash', 'The Rolling Stones', '1960s', '["Blues Rock", "Classic Rock"]', 'ruTMp4_sy1E', 'Through the Past, Darkly (Big Hits Vol. 2)', 1968, 'https://is1-ssl.mzstatic.com/image/thumb/Music123/v4/7f/55/1e/7f551e5e-15ae-1b57-54f6-7c59c232a2fd/13ABKIM00071.rgb.jpg/600x600bb.jpg', '#171617'),
('56', 'Proud Mary', 'Creedence Clearwater Revival', '1960s', '["Roots Rock", "Swamp Rock"]', '_MqKttEyYKc', 'Bayou Country', 1969, 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/79/39/6d/79396d4f-53bc-4614-d3e8-b5d42ec4be33/14CMGIM00710.rgb.jpg/600x600bb.jpg', '#181915'),
('57', 'Whole Lotta Love', 'Led Zeppelin', '1960s', '["Hard Rock", "Classic Rock"]', 'HibBnC6SVk8', 'Led Zeppelin II', 1969, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/1a/3d/bb/1a3dbb86-c1f8-737e-571f-d6b647a230be/dj.rhubuvkd.jpg/600x600bb.jpg', '#b28470'),
('58', 'Suite: Judy Blue Eyes', 'Crosby, Stills and Nash', '1960s', '["Folk Rock"]', 'ZGT0P0XJRFM', 'Crosby, Stills & Nash', 1969, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/a0/ad/8a/a0ad8a5f-6805-b41a-c076-ee1f779d2a42/603497928323.jpg/600x600bb.jpg', '#c8c4c8'),
('59', 'Space Oddity', 'David Bowie', '1960s', '["Art Rock", "Folk Rock"]', 'iYYRH4apXDo', 'Space Oddity', 1969, 'https://is1-ssl.mzstatic.com/image/thumb/Music123/v4/40/52/b1/4052b1a6-63cd-4527-531e-236f590cf981/190295410728.jpg/600x600bb.jpg', '#103a5d'),
('60', 'Layla', 'Derek and the Dominos', '1970s', '["Blues Rock", "Hard Rock"]', 'TngViNw2pOo', 'Layla and Other Assorted Love Songs', 1970, 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/8d/ba/5f/8dba5fb1-0e4c-a2de-a07a-3162dcf04fcd/11UMGIM04579.rgb.jpg/600x600bb.jpg', '#cac4bb'),
('61', 'Bridge Over Troubled Water', 'Simon & Garfunkel', '1970s', '["Folk Rock", "Soft Rock"]', '4G-YQA_bsOU', 'Bridge Over Troubled Water', 1970, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/a3/84/0a/a3840a6d-44e8-0afe-fc3e-316c517dddfe/5099749521421.jpg/600x600bb.jpg', '#899896'),
('62', 'Let It Be', 'The Beatles', '1970s', '["Pop Rock", "Classic Rock"]', 'QDYfEBY9NM4', 'Let It Be', 1970, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/ae/98/4c/ae984c7a-cd06-a7cd-e8bf-32cb15ba698d/00602567705475.rgb.jpg/600x600bb.jpg', '#000101'),
('63', 'Your Song', 'Elton John', '1970s', '["Soft Rock", "Pop Rock"]', 'KgNT7VLLYcw', 'Elton John', 1970, 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/a9/52/e6/a952e6c5-a5e1-a56d-a6f4-b01ca42a4368/06UMGIM50695.rgb.jpg/600x600bb.jpg', '#040506'),
('64', 'Fire and Rain', 'James Taylor', '1970s', '["Folk Rock", "Soft Rock"]', 'EbD7lfrsY2s', 'Sweet Baby James', 1970, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/ed/c3/5a/edc35aac-57d0-44aa-4969-8bb4c13aed52/603497849154.jpg/600x600bb.jpg', '#040305'),
('65', 'We''ve Only Just Begun', 'Carpenters', '1970s', '["Soft Rock"]', 'uaqoQr-aCtQ', 'Close to You', 1970, 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/65/c4/a2/65c4a28c-132d-fc45-1921-def3612790d7/06UMGIM18518.rgb.jpg/600x600bb.jpg', '#89939b'),
('66', 'Stairway to Heaven', 'Led Zeppelin', '1970s', '["Hard Rock", "Folk Rock"]', 'QkF3oxziUI4', 'Led Zeppelin IV', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/5c/15/9b/5c159b27-95ca-b9a7-84e3-28e795fffd39/dj.kvkrpptq.jpg/600x600bb.jpg', '#c2bbb5'),
('67', 'Imagine', 'John Lennon', '1970s', '["Soft Rock"]', 'rAn-AWXtHv0', 'Imagine', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/21/e3/b0/21e3b048-c917-92c4-bd7d-ace44797b388/13UABIM52808.rgb.jpg/600x600bb.jpg', '#b7c8b8'),
('68', 'What''s Going On', 'Marvin Gaye', '1970s', '["Soul", "R&B"]', 'o5TmORitlKk', 'What''s Going On', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/76/36/2d/76362d74-cb7a-8ef9-104e-cde1d858e9a9/20UMGIM95279.rgb.jpg/600x600bb.jpg', '#182723'),
('69', 'Won''t Get Fooled Again', 'The Who', '1970s', '["Hard Rock", "Classic Rock"]', '_NzLs-xSss0', 'Who''s Next', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/4e/d5/19/4ed519ca-3f8b-65ee-eb21-89d5c6a0b44e/00602547140265.rgb.jpg/600x600bb.jpg', '#69646a'),
('70', 'American Pie', 'Don McLean', '1970s', '["Folk Rock", "Soft Rock"]', 'PRpiBpDy7MQ', 'American Pie', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/1a/54/65/1a546518-5709-5c11-3f30-90528331fbf6/15UMGIM65659.rgb.jpg/600x600bb.jpg', '#1c1112'),
('71', 'Brown Sugar', 'The Rolling Stones', '1970s', '["Blues Rock", "Classic Rock"]', 'Bar7SzNLnY0', 'Sticky Fingers', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/7f/e0/b4/7fe0b4da-36cd-a1d0-0f19-ef3fec18e3cd/08UMGIM15742.rgb.jpg/600x600bb.jpg', '#080808'),
('72', 'Rock and Roll', 'Led Zeppelin', '1970s', '["Hard Rock", "Blues Rock"]', 'D2lSwosw9xY', 'Led Zeppelin IV', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/5c/15/9b/5c159b27-95ca-b9a7-84e3-28e795fffd39/dj.kvkrpptq.jpg/600x600bb.jpg', '#c3bcb6'),
('73', 'Let''s Stay Together', 'Al Green', '1970s', '["Soul", "R&B"]', 'XXx6RDzR6eM', 'Let''s Stay Together', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/d8/ec/4f/d8ec4f92-0691-9151-1738-9fbe2e19a270/886445144888.jpg/600x600bb.jpg', '#161718'),
('74', 'Maggie May', 'Rod Stewart', '1970s', '["Folk Rock", "Classic Rock"]', 'jubOWUlkxuk', 'Every Picture Tells a Story', 1971, 'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/7d/4f/20/7d4f200e-7b9f-1240-74ee-0fbb9a30c178/12UMGIM10698.rgb.jpg/600x600bb.jpg', '#fce9c6'),
('75', 'Superstition', 'Stevie Wonder', '1970s', '["Funk", "Soul"]', 'ftdZ363R9kQ', 'Talking Book', 1972, 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/62/61/61/626161c0-f4d7-e6ff-8586-768340ef278f/00602537002382.rgb.jpg/600x600bb.jpg', '#631c00'),
('76', 'Papa Was a Rollin'' Stone', 'The Temptations', '1970s', '["Soul", "Funk"]', 'OMdlamCp_LI', 'All Directions', 1972, 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/16/13/54/1613544f-3818-5144-d300-2805856596b6/00602537840168.rgb.jpg/600x600bb.jpg', '#f6f4df'),
('77', 'Free Bird', 'Lynyrd Skynyrd', '1970s', '["Southern Rock"]', '0LwcvjNJTuM', 'Pronounced', 1973, 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/57/00/f3/5700f331-2d06-7f5d-cb98-43970fd52874/14UMGIM00860.rgb.jpg/600x600bb.jpg', '#a3846e'),
('78', 'Dream On', 'Aerosmith', '1970s', '["Hard Rock"]', '89dGC8de0CA', 'Aerosmith', 1973, 'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/e2/87/d9/e287d987-7b92-7749-737f-b5b8a6913f88/22UM1IM38560.rgb.jpg/600x600bb.jpg', '#b2956f'),
('79', 'Piano Man', 'Billy Joel', '1970s', '["Soft Rock"]', 'QwVjTlTdIDQ', 'Piano Man', 1973, 'https://is1-ssl.mzstatic.com/image/thumb/Features125/v4/67/f9/8d/67f98d03-7896-153f-4965-a92458c06965/dj.aiuntmgo.jpg/600x600bb.jpg', '#0a070e'),
('80', 'No Woman, No Cry', 'Bob Marley & the Wailers', '1970s', '["Reggae"]', 'TfNymCvydHc', 'Natty Dread', 1974, 'https://is1-ssl.mzstatic.com/image/thumb/Music123/v4/b9/ec/9f/b9ec9f4a-c4f1-5136-7587-86826e28d67b/06UMGIM34964.rgb.jpg/600x600bb.jpg', '#090a0a'),
('81', 'Born to Run', 'Bruce Springsteen', '1970s', '["Heartland Rock"]', 'Wu4_zVxmufY', 'Born to Run', 1975, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/0a/02/f7/0a02f7a1-ca2a-c0d7-7192-50314971721f/884977157031.jpg/600x600bb.jpg', '#ffffff'),
('82', 'Bohemian Rhapsody', 'Queen', '1970s', '["Progressive Rock", "Glam Rock"]', 'fJ9rUzIMcZQ', 'A Night At the Opera', 1975, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/dd/86/92/dd86925d-484d-8ee7-3985-ef3264214269/602527644264.jpg/600x600bb.jpg', '#a77266'),
('83', 'Walk This Way', 'Aerosmith', '1970s', '["Hard Rock"]', '4c8O2n1Gfto', 'Toys in the Attic', 1975, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/9c/fa/da/9cfada2b-efbe-187f-dacf-a0f90ffdf63a/22UM1IM35694.rgb.jpg/600x600bb.jpg', '#3c251d'),
('84', 'Kashmir', 'Led Zeppelin', '1970s', '["Hard Rock", "Progressive Rock"]', 'ww9484EM2OQ', 'Physical Graffiti', 1975, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/82/6c/5d/826c5d66-67b7-62f2-4d78-dd3c7b415e08/dj.pifhrvpa.jpg/600x600bb.jpg', '#665a46'),
('85', 'Tangled Up in Blue', 'Bob Dylan', '1970s', '["Folk Rock"]', 'QKcNyMBw818', 'Blood on the Tracks', 1975, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/34/6e/4d/346e4d1c-c9ef-cf7f-96d9-aad97286febb/074643323529.jpg/600x600bb.jpg', '#82373c'),
('86', 'Thunder Road', 'Bruce Springsteen', '1970s', '["Heartland Rock"]', 'W2X0Gf9jfz8', 'Born to Run', 1975, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/0a/02/f7/0a02f7a1-ca2a-c0d7-7192-50314971721f/884977157031.jpg/600x600bb.jpg', '#fefefe'),
('87', 'Hotel California', 'Eagles', '1970s', '["Soft Rock", "Classic Rock"]', 'dLl4PZtxia8', 'Hotel California', 1976, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/88/16/2c/88162c3d-46db-8321-61f3-3a47404cfe76/075596050920.jpg/600x600bb.jpg', '#a88a69'),
('88', 'More Than a Feeling', 'Boston', '1970s', '["Arena Rock"]', 't4QK8RxCAwo', 'Boston', 1976, 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/e3/08/9a/e3089ac9-a820-5ee9-64be-39500ad8a5e2/886444824972.jpg/600x600bb.jpg', '#893e37'),
('89', 'Stayin'' Alive', 'Bee Gees', '1970s', '["Disco"]', 'fNFzfwLM72c', 'Saturday Night Fever (The Original Movie Sound Track)', 1977, 'https://is1-ssl.mzstatic.com/image/thumb/Music113/v4/74/c1/73/74c17380-b75d-4d74-31d8-99f8e8b20c36/17UM1IM27905.rgb.jpg/600x600bb.jpg', '#0d1415'),
('90', 'We Are the Champions', 'Queen', '1970s', '["Arena Rock", "Glam Rock"]', '04854XqcfCY', 'News of the World', 1977, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/ec/17/d8/ec17d8f4-09bb-282b-6e01-8b03c95bc318/602527717470.jpg/600x600bb.jpg', '#5b6843'),
('91', 'Roxanne', 'The Police', '1970s', '["New Wave", "Reggae Rock"]', '3T1c7GkzRQQ', 'Outlandos d''Amour', 1978, 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/47/de/29/47de29d9-5109-2020-d296-1021a7378574/16UMGIM60880.rgb.jpg/600x600bb.jpg', '#030102'),
('92', 'London Calling', 'The Clash', '1970s', '["Punk Rock"]', 'LC2WpBcdM_A', 'London Calling', 1979, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/93/cb/20/93cb201b-154b-7b74-a10b-48fbef9b3281/888880348937.jpg/600x600bb.jpg', '#8d7b7c'),
('93', 'You Shook Me All Night Long', 'AC/DC', '1980s', '["Hard Rock"]', 'Lo2qQmj0_h4', 'Back in Black', 1980, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/1e/14/58/1e145814-281a-58e0-3ab1-145f5d1af421/886443673441.jpg/600x600bb.jpg', '#101115'),
('94', 'Start Me Up', 'The Rolling Stones', '1980s', '["Hard Rock", "Classic Rock"]', 'SGyOaCXr8Lw', 'Tattoo You', 1981, 'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/0d/4b/63/0d4b63c2-9d4f-41ab-5e78-a1c6a8eab53f/08UMGIM15741.rgb.jpg/600x600bb.jpg', '#e21b38'),
('95', 'Beat It', 'Michael Jackson', '1980s', '["Pop Rock", "Hard Rock"]', 'oRdxUFDoQe0', 'Thriller', 1982, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/32/4f/fd/324ffda2-9e51-8f6a-0c2d-c6fd2b41ac55/074643811224.jpg/600x600bb.jpg', '#121519'),
('96', 'Sexual Healing', 'Marvin Gaye', '1980s', '["Soul", "R&B"]', 'rjlSiASsUIs', 'Midnight Love', 1982, 'https://is1-ssl.mzstatic.com/image/thumb/Music/63/e3/3b/mzi.mwgwudzp.jpg/600x600bb.jpg', '#191618'),
('97', 'Every Breath You Take', 'The Police', '1980s', '["New Wave", "Pop Rock"]', '6cucosmPj-A', 'Synchronicity', 1983, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a4/67/ba/a467ba62-87df-9d10-98d2-c517f68ac870/16UMGIM60882.rgb.jpg/600x600bb.jpg', '#cbb48e'),
('98', 'Jump', 'Van Halen', '1980s', '["Hard Rock", "Pop Rock"]', 'SwYN7mTi6HM', '1984', 1983, 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/79/98/f7/7998f761-20e0-aa8e-4fb2-190062af1638/603497894161.jpg/600x600bb.jpg', '#bad8e9'),
('99', 'When Doves Cry', 'Prince & the Revolution', '1980s', '["Funk", "Pop Rock"]', 'UG3VcCAlUgE', 'Purple Rain', 1984, 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/00/17/f2/0017f24f-e580-b77a-71a8-1bc7b75881bf/603497822065.jpg/600x600bb.jpg', '#120e12'),
('100', 'Smells Like Teen Spirit', 'Nirvana', '1990s', '["Grunge"]', 'hTWKbfoikeg', 'Nevermind', 1991, 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/95/fd/b9/95fdb9b2-6d2b-92a6-97f2-51c1a6d77f1a/00602527874609.rgb.jpg/600x600bb.jpg', '#0067b2');

-- Move each rating to the new id of its song, in two steps (see above).
UPDATE ratings SET daily_selection_id = 'old:' || daily_selection_id;

UPDATE ratings
SET daily_selection_id = (SELECT new_id FROM song_remap WHERE 'old:' || old_id = daily_selection_id)
WHERE daily_selection_id IN (SELECT 'old:' || old_id FROM song_remap);

-- A rating whose song is not in songs (an orphan, which nothing prevents) was not remapped:
-- give it back its original id.
UPDATE ratings SET daily_selection_id = substr(daily_selection_id, 5) WHERE daily_selection_id LIKE 'old:%';

DROP TABLE song_remap;
