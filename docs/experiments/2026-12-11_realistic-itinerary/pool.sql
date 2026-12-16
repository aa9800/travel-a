-- MySQL 8.4. Export one JSON object per line with mysql --batch --raw --skip-column-names.
-- tools/places/import-kakao.mjs declares ten search areas but does not store the area key.
-- To get the design's nine neighbourhoods, combine jongno (Jongno/Ikseon) and bukchon
-- (Bukchon/Samcheong). Keep gwanghwamun (Gwanghwamun/Seochon) separate using address tokens.
-- The other seven areas map to their gu. Coordinates and place names never assign an area.
-- Keep unmapped Seoul places in the frozen pool statistics, outside neighbourhood sampling.
WITH seoul AS (
  SELECT p.*,
    REGEXP_SUBSTR(p.address, '[가-힣]+구(?=[[:space:]]|$)') AS gu,
    CONCAT_WS(' ', p.address, JSON_UNQUOTE(JSON_EXTRACT(p.raw_payload_json, '$.address_name'))) AS area_address
  FROM places p
  WHERE (p.region IN ('서울', '서울시', '서울특별시', 'Seoul')
         OR REGEXP_LIKE(p.address, '^서울(시|특별시)?[[:space:]]'))
    AND p.lat BETWEEN -90 AND 90 AND p.lat <> 0
    AND p.lng BETWEEN -180 AND 180 AND p.lng <> 0
), classified AS (
  SELECT seoul.*,
    CASE gu
      WHEN '마포구' THEN 'hongdae'
      WHEN '성동구' THEN 'seongsu'
      WHEN '종로구' THEN CASE
        WHEN REGEXP_LIKE(area_address, '광화문|세종로|세종대로|사직|통의|통인|체부|누하|누상|옥인|필운|효자|창성|적선|신문로|내수|당주|도렴|경희궁|자하문로') THEN 'gwanghwamun'
        ELSE 'jongno'
      END
      WHEN '중구' THEN 'myeongdong'
      WHEN '용산구' THEN 'itaewon'
      WHEN '송파구' THEN 'jamsil'
      WHEN '영등포구' THEN 'yeouido'
      WHEN '강남구' THEN 'gangnam'
    END AS neighbourhood
  FROM seoul
)
SELECT JSON_OBJECT(
  'id', CAST(p.id AS CHAR), 'lat', p.lat, 'lng', p.lng,
  'name', p.name, 'address', p.address, 'websiteUrl', p.website_url,
  'gu', p.gu, 'neighbourhood', p.neighbourhood,
  'categoryLabel', p.category, 'categoryKey', p.category_key,
  'cuisine', pp.cuisine, 'mealFit', CAST(pp.meal_fit AS CHAR),
  'typicalStayMinutes', pp.typical_stay_minutes, 'hoursKnown', COALESCE(pp.hours_known, 0),
  'openingHours', COALESCE((
    SELECT JSON_ARRAYAGG(JSON_OBJECT('weekday', h.weekday, 'open', h.open_minute, 'close', h.close_minute))
    FROM place_opening_hours h
    WHERE h.place_id = p.id AND pp.hours_known = 1
  ), JSON_ARRAY())
)
FROM classified p
LEFT JOIN place_profiles pp ON pp.place_id = p.id
ORDER BY p.id;
