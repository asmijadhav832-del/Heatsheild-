CREATE DATABASE IF NOT EXISTS heatshield;
USE heatshield;

CREATE TABLE IF NOT EXISTS weather_records (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  state_ut VARCHAR(100) NOT NULL,
  record_date DATE NOT NULL,
  temperature_mean_c DECIMAL(5,2),
  temperature_min_c DECIMAL(5,2),
  temperature_max_c DECIMAL(5,2),
  humidity_mean_pct DECIMAL(5,2),
  precipitation_mm DECIMAL(8,2),
  source VARCHAR(100) NOT NULL,
  data_type ENUM('observed','forecast','reanalysis_estimate') NOT NULL,
  retrieved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_weather_state_date_source (state_ut, record_date, source)
);
