-- Airline-level monthly charge, separate from the ULD service rates.
CREATE TABLE IF NOT EXISTS uld_airline_monthly_charge (
  station_code TEXT NOT NULL,
  airline_code TEXT NOT NULL,
  charged INTEGER NOT NULL DEFAULT 0,
  amount REAL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (station_code, airline_code)
);
