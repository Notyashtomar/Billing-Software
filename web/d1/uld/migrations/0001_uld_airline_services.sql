-- Which ULD types an airline takes at a station, and complimentary parking per flight.
CREATE TABLE IF NOT EXISTS uld_airline_service (
  station_code TEXT NOT NULL,
  airline_code TEXT NOT NULL,
  airline_name TEXT NOT NULL,
  group_id TEXT NOT NULL,
  service_code TEXT NOT NULL,
  complimentary_parking INTEGER NOT NULL DEFAULT 0,
  complimentary_per_flight INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (station_code, airline_code, service_code)
);

CREATE INDEX IF NOT EXISTS idx_uld_airline_service_station
  ON uld_airline_service (station_code, airline_code);

-- Complimentary ULD parking is per service group (Containers, Pallets, PLA, COLSE), not per subtype.
CREATE TABLE IF NOT EXISTS uld_airline_group_parking (
  station_code TEXT NOT NULL,
  airline_code TEXT NOT NULL,
  group_id TEXT NOT NULL,
  complimentary_parking INTEGER NOT NULL DEFAULT 0,
  complimentary_per_flight INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (station_code, airline_code, group_id)
);

-- Separate charge for each service group the airline takes.
CREATE TABLE IF NOT EXISTS uld_airline_group_rate (
  station_code TEXT NOT NULL,
  airline_code TEXT NOT NULL,
  group_id TEXT NOT NULL,
  rate REAL NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (station_code, airline_code, group_id)
);
