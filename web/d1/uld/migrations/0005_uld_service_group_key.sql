CREATE TABLE uld_airline_service_next (station_code TEXT NOT NULL, airline_code TEXT NOT NULL, airline_name TEXT NOT NULL, group_id TEXT NOT NULL, service_code TEXT NOT NULL, complimentary_parking INTEGER NOT NULL DEFAULT 0, complimentary_per_flight INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (station_code, airline_code, group_id, service_code));
INSERT INTO uld_airline_service_next (station_code, airline_code, airline_name, group_id, service_code, complimentary_parking, complimentary_per_flight, updated_at) SELECT station_code, airline_code, airline_name, group_id, service_code, complimentary_parking, complimentary_per_flight, updated_at FROM uld_airline_service;
DROP TABLE uld_airline_service;
ALTER TABLE uld_airline_service_next RENAME TO uld_airline_service;
CREATE INDEX IF NOT EXISTS idx_uld_airline_service_station ON uld_airline_service (station_code, airline_code);
