# PondSense of Us

## ESP32 temperature and turbidity monitoring

The updated sketch is `hardware/pondsense_temperature_turbidity_lcd/pondsense_temperature_turbidity_lcd.ino`. In Arduino IDE, install the ESP32 board package and the OneWire, DallasTemperature, ArduinoJson 7, and LiquidCrystal_I2C libraries. Copy `device_secrets.h.example` beside the sketch as `device_secrets.h`, then enter the Wi-Fi details and the one-time key supplied by an administrator. `device_secrets.h` is git-ignored. Never share its contents or put a device key in React code.

The older turbidity-only sketch also uses its own ignored `device_secrets.h` and example file. If its previous key was committed or shared, ask the administrator to provision a replacement device key before reflashing. Removing a secret from the current file does not erase it from Git history.

An administrator creates a device or assigns an existing device to a farmer in Admin Settings > Sensor devices. Existing device keys remain valid when reassigned. The ESP32 sends a combined temperature and turbidity reading to `/api/v1/sensors/measurements` every five seconds. The server stores it in `sensor_telemetry` under the assigned farmer. The dashboard polls every three seconds and marks a reading stale after 30 seconds. `Server: Updated` on the LCD requires a successful save confirmation from the API; it does not mean the farmer's browser is open or has finished its next poll.

Pin connections (ESP32 DevKit WROOM-32):

| Part | ESP32 pin | Notes |
| --- | --- | --- |
| TS-300B analog output | GPIO 34 | **Never exceed 3.3 V** at the GPIO. Use a suitable divider or level conditioner if the module is powered at 5 V. |
| DS18B20 data | GPIO 4 | Power from 3.3 V and GND. Add a 4.7 kOhm pull-up from data to 3.3 V unless the adapter already provides one. |
| 20x4 LCD SDA | GPIO 21 | Use an I2C level shifter if the LCD backpack pulls SDA to 5 V. |
| 20x4 LCD SCL | GPIO 22 | Use an I2C level shifter if the LCD backpack pulls SCL to 5 V. |
| All modules | GND | Connect grounds together. |

The supplied LCD sketches, Farmer Dashboard, Admin upload history, and Water Quality Trends use the existing serial estimate for voltage-only turbidity samples. A displayed `~` means estimated NTU. The provisional, researcher-defined bands are Safe through 55 NTU, Warning above 55 through 100 NTU, and Critical above 100 NTU; these are not LLDA standards or an overall safety assessment. Saved sensor NTU is shown as estimated during this review, without rewriting records. Trend segments derived from voltage are drawn separately from saved NTU. The supplied firmware uploads voltage and raw counts, not verified NTU. The estimate does not count toward overall water status, fish suitability, or automatic SMS. A nonzero analog signal alone does not prove water contact. The main sketch also measures pH and temperature; dissolved oxygen needs a separate verified measurement. Missing values are never assumed to be zero.

The new sketch includes the public Google Trust Services Root R4 certificate in `server_ca_cert.h`. This currently verifies the Render API certificate chain, so `device_secrets.h` needs only the private Wi-Fi details and device key. The sketch waits for NTP time and will not upload before the clock is set. If the API host changes its certificate chain, update the public CA from a trusted source and reflash the ESP32. The older turbidity-only sketch still needs a PEM CA in its private header. Use the admin device assignment screen to migrate old devices before relying on the new owner-scoped telemetry. The API validates the existing database at startup without running migrations. Do not import the full schema into production as an upgrade: it contains seed data and is not an incremental migration script.

## Fish harvesting

Farmers can open Harvests to record stocked batches, planned harvest dates, actual harvest weight, and optional selling price. Each batch belongs to the signed-in farmer. Days remaining are calculated from the farmer's chosen target date; this is a schedule, not a biological growth or yield prediction.

Opted-in harvest reminders are checked at backend startup and hourly while the backend is running. Render Free sleeps when idle, so scheduled checks do not run while it is asleep. A reminder may be delayed until a later startup or hourly check, and a date-specific reminder may be missed if that date has already passed. Existing reminder eligibility and database deduplication still apply. No keep-alive requests or external scheduler are used.

Before deploying weight-based stocking to an existing database, back it up and run `npm run db:migrate:harvest-stocking` against the intended database. The repeatable migration only allows legacy count columns to be null and adds separate decimal weight columns; it does not rewrite historical rows or convert units. Do not import the starter schema into production. Local database preparation already applies this migration.

Full-stack capstone project for **A Digital Decision Support System for Fish Pond Management**.

## Tech Stack From The Paper

- Frontend: React.js, Vite, Tailwind CSS, Recharts, Lucide icons
- Backend: Node.js with Express.js
- Database: MySQL using `mysql2`
- Hardware: ESP32 sends owner-scoped sensor readings to the Express API

## How To Run In VS Code

1. Open this folder in VS Code.
2. Open the terminal in VS Code.
3. Run:

```bash
npm install
npm run dev
```

4. Open the web URL shown by Vite, usually:

```text
http://localhost:5173
```

The frontend can render without MySQL, but login, registration, device monitoring, harvest records, and server-backed history require a running database. Manual analysis can still be explored in guest mode.

## XAMPP MySQL Setup

1. Start Apache and MySQL in XAMPP.
2. Open `http://localhost/phpmyadmin`.
3. Create a database named `pondsense`.
4. Import `server/schema.sql`.
5. Copy `.env.example` to `.env`.
6. Use the usual XAMPP default settings:

```env
MYSQL_HOST=localhost
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=
MYSQL_DATABASE=pondsense
```

7. For a new local database, set `ADMIN_USERNAME`, `ADMIN_PHONE`, `ADMIN_PASSWORD`, and `ADMIN_PIN` in your ignored local `.env`.
8. Run `npm run db:prepare:local` once to apply the existing setup to the local database, then start `npm run dev`. The preparation command writes to the database and is not part of normal startup or any deployment.

Production runs `npm run start:api` against an already provisioned MySQL database. If a required table, column, key, or administrator configuration is missing, the API exits before accepting requests. Review the error and the target schema before attempting any repair; startup will not change production tables.

The schema follows the Replit database blueprint:

- `users`: registered farmers/admin accounts
- `water_readings`: manual or ESP32 water quality readings
- `alerts`: warning/critical alerts generated per reading
- `corrective_action_log`: farmer notes on actions taken
- `fish_species`: the 8 fish species and optimal parameter ranges
- `admin_settings`: admin PIN and future system settings

## Why This Is A Decision Support System

PondSense does monitoring, but it also analyzes readings, scores fish suitability, detects risk, recommends corrective actions, provides feeding guidance, stores history, shows trends, and supports admin management.
