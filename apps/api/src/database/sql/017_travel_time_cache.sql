SET NAMES utf8mb4;

-- Raw OSRM results per ordered point pair. mode is the OSRM profile ("walk" or "car");
-- minutes excludes the car parking overhead, which travelMatrix.js adds on read.
-- Keys are "lat,lng" rounded to 5 decimals.
CREATE TABLE IF NOT EXISTS travel_time_cache (
  mode VARCHAR(10) NOT NULL,
  from_key VARCHAR(24) NOT NULL,
  to_key VARCHAR(24) NOT NULL,
  minutes DECIMAL(8,2) NOT NULL,
  km DECIMAL(8,3) NOT NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'osrm',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (mode, from_key, to_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
