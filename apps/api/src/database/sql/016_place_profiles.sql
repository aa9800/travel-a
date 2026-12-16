-- Place profiles for the realistic itinerary scheduler (contract 2026-12-11, section 1).
-- Filled by tools/places/ import scripts; places rows themselves are not changed here.
-- No place_opening_hours rows for a weekday means closed that day only when hours_known = 1;
-- with hours_known = 0 the hours are unknown and the place counts as always open.
CREATE TABLE IF NOT EXISTS place_profiles (
  place_id BIGINT UNSIGNED NOT NULL,
  cuisine VARCHAR(60) NULL,
  meal_fit SET('breakfast', 'brunch', 'lunch', 'dinner', 'bar', 'dessert') NULL,
  typical_stay_minutes INT NULL,
  price_level TINYINT NULL,
  hours_known TINYINT NOT NULL DEFAULT 0,
  source VARCHAR(40) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (place_id),
  CONSTRAINT fk_place_profiles_place_id
    FOREIGN KEY (place_id) REFERENCES places (id)
    ON DELETE CASCADE
);

-- weekday 0 = Monday .. 6 = Sunday; minutes from midnight; close_minute may exceed 1440 when a
-- place closes after midnight. Several rows per weekday describe a break time.
CREATE TABLE IF NOT EXISTS place_opening_hours (
  place_id BIGINT UNSIGNED NOT NULL,
  weekday TINYINT NOT NULL,
  open_minute SMALLINT NOT NULL,
  close_minute SMALLINT NOT NULL,
  source VARCHAR(40) NULL,
  PRIMARY KEY (place_id, weekday, open_minute),
  CONSTRAINT fk_place_opening_hours_place_id
    FOREIGN KEY (place_id) REFERENCES places (id)
    ON DELETE CASCADE
);
