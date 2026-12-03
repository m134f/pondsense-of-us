import { loadFishCatalog } from "./services/FishCatalog";
import { verifyStartupSchema } from './startupSchema';
import { sensorAuthenticator } from './services/SensorAuthentication';
import { ownerAccess } from './ownerAccess';
import { isTrustedJsonRequest, needsBrowserOrigin, trustedOrigins } from './trustedOrigin';
import { allowAttempt, allowSource, trustedProxy } from './loginRate';
import { parseTurbidityThresholds } from '../src/lib/turbidityAlert';
import { loadTurbidityProposal, saveTurbidityProposal } from './services/TurbidityAlertRule';
import { ownerAccountsRouter } from './routes/ownerAccounts';
import { adminReportingRouter } from './routes/adminReporting';
import { assignedFishpen } from './services/OwnerFishpen';
import { harvestAssignmentGuard } from './harvestAssignmentGuard';
import { ownerFishpenRouter } from './routes/ownerFishpen';
import { adminWebauthnRouter, passwordVerifiedFlow, prepareAdminPasskeyLogin } from './routes/adminWebauthn';
import { publicMonitoringRouter } from './routes/publicMonitoring';
import { validateManual } from '../src/lib/manualValidation';
import { parseManualSaveTime, saveManualReading } from './services/ManualReadings';
import { loadReadingHistory, readingHistoryBounds } from './services/ReadingHistory';
import { loadSensorTrend } from './services/SensorTrend';
import { parseTrendRange } from '../src/lib/sensorTrends';
import { farmerBrand } from '../src/lib/farmerBrand';
import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from 'mysql2/promise';
import { positiveFishCount, positiveStockKg, stockedAmount } from '../src/lib/harvest';
import { hasDbConfig, pool } from "./db";
import { isSmsConfigured, sendSms } from "./sms";
import { allowFixtureAdmin, authorizedAdminDevice, clearAuthSession, createAuthSession, requireAdmin, revokeSession, verifyAuthToken, type AuthRequest } from "./auth";
import { DecisionSupportService, type AlertResult } from "./services/DecisionSupportService";
import { planningRouter } from './routes/planning';
import { archiveRecommendations, planningContext } from './services/PlanningService';
import { sendDailySms } from './services/PlanningSms';
import { accountSms, harvestReminderSms } from './services/SmsTemplates';
import { adminSmsDemoRouter } from './routes/adminSmsDemo';
import { fishpenSmsRouter } from './routes/fishpenSms';
import { sensorSmsMeasurements } from './services/FishpenSms';
import { drainDemoIncidentSms, drainIncidentSms, queueDemoIncidentSms, queueIncidentSms } from './services/IncidentSms';
import { legacySensorFixture, sharedHardwareRouter } from './routes/sharedHardware';

const app = express();
app.set('trust proxy', trustedProxy(process.env));
const port = Number(process.env.PORT || 5000);
const guestPhone = "+639000000000";
const decisionSupport = new DecisionSupportService();
const sharedRegistry = !legacySensorFixture();
// The registry can ship before any board is flashed. Never fall back to V1 on a V2 emergency pause.
const shared = sharedRegistry && process.env.PONDSENSE_ENABLE_SHARED_UPLOADS === 'true';

type AlertPayload = {
  level?: "safe" | "warning" | "critical";
  title?: string;
  message?: string;
};

type SmsRecipient = {
  phone?: string;
  fullName?: string;
};

type SqlValue = string | number | boolean | null;

type FishThresholdUpdate = {
  optimal_ph_min?: number;
  optimal_ph_max?: number;
  optimal_temp_min?: number;
  optimal_temp_max?: number;
  optimal_do_min?: number;
  optimal_do_max?: number;
  optimal_turb_min?: number;
  optimal_turb_max?: number;
};

const allowedOrigins = trustedOrigins();

app.use(cors({
  credentials: true,
  origin(origin, callback) { callback(null, !!origin && allowedOrigins.includes(origin)); }
}));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (needsBrowserOrigin(req) && !isTrustedJsonRequest(req)) return res.status(403).json({ message: 'Untrusted request origin or content type.' });
  next();
});
app.use(express.json({ inflate: false, limit: '64kb' }));
// Check current database session status before dispatching authenticated routes.
app.use('/api', async (req, res, next) => {
  if (['/login', '/register', '/logout', '/admin/login'].includes(req.path)) return next();
  const auth = verifyAuthToken(req);
  if (!auth) return next();
  if (!pool) return res.status(503).json({ message: 'Authentication unavailable.' });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT role, account_status, auth_version,
      EXISTS(SELECT 1 FROM auth_session_revocations WHERE session_id = ?) AS revoked FROM users WHERE id = ?`, [auth.jti, auth.sub]);
    if (rows[0]?.revoked) { clearAuthSession(res); return res.status(401).json({ message: 'Session ended. Please log in again.' }); }
    if (!rows[0] || rows[0].role !== auth.role || Number(rows[0].auth_version) !== (auth.version ?? 0) ||
      (auth.role === 'farmer' && rows[0].account_status !== 'ACTIVE')) {
      clearAuthSession(res);
      return res.status(403).json({ message: 'This session is no longer active. Please log in again.' });
    }
    if (auth.role === 'admin' && !req.path.startsWith('/admin/security/') && !await authorizedAdminDevice(auth)) return res.status(403).json({ message: 'Administrator device verification required.' });
    next();
  } catch { res.status(503).json({ message: 'Unable to verify account access.' }); }
});
app.use('/api', ownerAccess(pool, shared));
app.all('/api/public/monitoring', (_req, res) => res.status(410).json({ message: 'Public monitoring is disabled. Sign in to your owner dashboard.' }));
app.all('/api/admin/public-monitoring', requireAdmin, (_req, res) => res.status(410).json({ message: 'Public publication is disabled for private owner accounts.' }));
app.use('/api', ownerAccountsRouter(pool, !sharedRegistry));
app.use('/api', sharedHardwareRouter(pool, shared, validateTurbidityTelemetry, event => {
  const { owner, deviceId, fishpenId, assignmentId, telemetryId, snapshot, body } = event;
  void (async () => {
    if (!pool) return;
    if (Math.abs(Date.now() - Date.parse(String(body.sampledAt))) <= 30_000) {
      const input = { owner, deviceId, fishpenId, assignmentId, sourceId: telemetryId, sourceKind: 'telemetry' as const,
        measurements: sensorSmsMeasurements({ temperature: snapshot.temperatureC, ph: snapshot.ph, turbidity: snapshot.ntu, dissolvedOxygen: snapshot.dissolvedOxygen }, body) };
      await Promise.all([
        queueIncidentSms(pool, input).catch(() => console.error('Could not queue shared hardware SMS.')),
        queueDemoIncidentSms(pool, input).catch(() => console.error('Could not queue automatic demo SMS.'))
      ]);
      void flushWaterSms();
      void flushDemoSms();
    }
    await archiveRecommendations(pool, owner, 'sensor', telemetryId, 0, true);
  })().catch(() => console.error('Could not archive shared hardware recommendations.'));
}));
app.use('/api', adminReportingRouter(pool, shared));
app.use('/api/harvests', harvestAssignmentGuard(pool, shared));
app.use('/api', ownerFishpenRouter(pool, sharedRegistry));
app.use('/api', publicMonitoringRouter(pool));
app.use('/api', adminWebauthnRouter(pool));
app.use('/api', planningRouter(pool, shared));
app.use('/api', fishpenSmsRouter(pool));

let waterSmsBusy = false;
let demoSmsBusy = false;
async function flushWaterSms() {
  if (!pool || waterSmsBusy) return;
  waterSmsBusy = true;
  try { await drainIncidentSms(pool, undefined, undefined, shared); }
  catch { console.error('Water SMS queue temporarily unavailable.'); }
  finally { waterSmsBusy = false; }
}

async function flushDemoSms() {
  if (!pool || !shared || demoSmsBusy) return;
  demoSmsBusy = true;
  try { await drainDemoIncidentSms(pool); }
  catch { console.error('Automatic demo SMS queue temporarily unavailable.'); }
  finally { demoSmsBusy = false; }
}

app.get("/api/health", async (_req, res) => {
  res.setHeader('X-PondSense-Release', process.env.RENDER_GIT_COMMIT || 'local');
  if (!pool) {
    return res.json({
      ok: true,
      name: "PondSense API",
      authPhase: 2,
      database: "local-demo-mode"
    });
  }

  try {
    await pool.query("SELECT 1");
    res.json({
      ok: true,
      name: "PondSense API",
      authPhase: 2,
      database: hasDbConfig() ? "mysql-connected" : "local-demo-mode"
    });
  } catch (error) {
    console.error("Health database error:", error);
    res.status(503).json({
      ok: false,
      name: "PondSense API",
      database: "mysql-not-reachable"
    });
  }
});

async function getGuestUserId() {
  if (!pool) return null;

  await pool.execute(
    `INSERT INTO users (full_name, phone, email, password_hash, role)
     VALUES ('Guest Mode', ?, NULL, 'guest-demo-account', 'farmer')
     ON DUPLICATE KEY UPDATE full_name = VALUES(full_name)`,
    [guestPhone]
  );

  const [rows] = await pool.execute<RowDataPacket[]>("SELECT id FROM users WHERE phone = ? LIMIT 1", [guestPhone]);
  return Number(rows[0]?.id);
}

function normalizeStatus(status: unknown) {
  if (status === "critical" || status === "Critical") return "Critical";
  if (status === "warning" || status === "Warning") return "Warning";
  return "Safe";
}

function normalizeRole(role: unknown) {
  return role === "admin" ? "admin" : "farmer";
}

function numberFromBody(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function validateReadingPayload(reading: Record<string, unknown>) {
  const ph = numberFromBody(reading.ph);
  const temperature = numberFromBody(reading.temperature);
  const turbidity = numberFromBody(reading.turbidity);
  const dissolvedOxygen = numberFromBody(reading.dissolvedOxygen ?? reading.dissolved_oxygen);

  if (ph === null || ph < 0 || ph > 14) return { error: "Invalid pH value.", values: null };
  if (temperature === null || temperature < 0 || temperature > 60) return { error: "Invalid temperature value.", values: null };
  if (turbidity === null || turbidity < 0 || turbidity > 1000) return { error: "Invalid turbidity value.", values: null };
  if (dissolvedOxygen === null || dissolvedOxygen < 0 || dissolvedOxygen > 30) {
    return { error: "Invalid dissolved oxygen value.", values: null };
  }

  return { values: { ph, temperature, turbidity, dissolvedOxygen }, error: null };
}

function validateTurbidityTelemetry(payload: Record<string, unknown>) {
  const rawValue = numberFromBody(payload.rawValue ?? payload.raw_value);
  const voltage = numberFromBody(payload.voltage);
  const turbidityNtu = payload.turbidityNtu ?? payload.turbidity_ntu ?? payload.ntu;
  const ntu = turbidityNtu === undefined || turbidityNtu === null || turbidityNtu === ""
    ? null
    : numberFromBody(turbidityNtu);
  const suppliedTemperature = payload.temperatureC ?? payload.temperature_c ?? payload.temperature;
  const temperatureC = suppliedTemperature === undefined || suppliedTemperature === null || suppliedTemperature === ""
    ? null : numberFromBody(suppliedTemperature);
  const suppliedPh = payload.ph ?? payload.phValue ?? payload.ph_value;
  const ph = suppliedPh === undefined || suppliedPh === null || suppliedPh === "" ? null : numberFromBody(suppliedPh);

  if (rawValue === null || rawValue < 0 || rawValue > 4095) {
    return { error: "Raw turbidity value must be between 0 and 4095.", values: null };
  }
  if (voltage === null || voltage < 0 || voltage > 3.3) {
    return { error: "Turbidity signal voltage must be between 0 and 3.3V.", values: null };
  }
  if (ntu === null && turbidityNtu !== undefined && turbidityNtu !== null && turbidityNtu !== "") {
    return { error: "Invalid turbidity NTU value.", values: null };
  }
  if (ntu !== null && (ntu < 0 || ntu > 1000)) {
    return { error: "Turbidity NTU value must be between 0 and 1000.", values: null };
  }
  if (suppliedTemperature !== undefined && suppliedTemperature !== null && temperatureC === null) {
    return { error: "Invalid temperature value.", values: null };
  }
  if (temperatureC !== null && (temperatureC < -10 || temperatureC > 60)) {
    return { error: "Temperature must be between -10 and 60 C.", values: null };
  }
  if (suppliedPh !== undefined && suppliedPh !== null && ph === null) return { error: "Invalid pH value.", values: null };
  if (ph !== null && (ph < 0 || ph > 14)) return { error: "pH must be between 0 and 14.", values: null };

  return { values: { rawValue: Math.round(rawValue), voltage, ntu, temperatureC, ph }, error: null };
}

function adminPublicUser(row: RowDataPacket) {
  return {
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    email: row.email,
    phone: row.phone,
    role: normalizeRole(row.role),
    accountStatus: row.account_status,
    mustChangePassword: Boolean(row.must_change_password),
    createdAt: row.created_at
  };
}

function formatAlertSms(reading: Record<string, unknown>, alerts: AlertPayload[]) {
  const critical = alerts.find((alert) => alert.level === "critical") || alerts[0];
  const title = critical?.title || "Water Quality Alert";
  return [
    `${farmerBrand.name} ALERT: ${title}`,
    `Status: ${normalizeStatus(reading.status)}`,
    `pH ${reading.ph}, Temp ${reading.temperature}C, Turb ${reading.turbidity} NTU, DO ${reading.dissolvedOxygen}`,
    critical?.message || "Please check the pond immediately."
  ].join("\n");
}

async function hasSentWaterAlertToday(userId: number) {
  if (!pool) return false;
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT id
     FROM alerts
     WHERE user_id = ?
       AND sms_sent = 1
       AND DATE(sent_at) = CURDATE()
     LIMIT 1`,
    [userId]
  );
  return rows.length > 0;
}

async function logAdminAction(req: AuthRequest, action: string, details: string) {
  if (!pool) return;
  await pool.execute(
    "INSERT INTO admin_audit_logs (admin_id, action, details) VALUES (?, ?, ?)",
    [req.auth?.sub ?? null, action, details]
  );
}

const authenticateSensorDevice = sensorAuthenticator(pool);

async function logReadingAlerts(readingId: number, userId: number, alerts: Array<AlertPayload | AlertResult>, smsResult: { ok: boolean; message: string }, shouldSendSms: boolean) {
  if (!pool) return;

  for (const alert of alerts) {
    if (alert.level !== "warning" && alert.level !== "critical") continue;
    const smsStatus = smsResult.ok ? "sent" : shouldSendSms ? "failed" : "skipped";
    await pool.execute(
      `INSERT INTO alerts (reading_id, user_id, alert_type, message, severity, sms_sent, sms_status, sms_error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        readingId,
        userId,
        alert.title ?? "Water Quality Alert",
        alert.message ?? "",
        alert.level,
        smsResult.ok ? 1 : 0,
        smsStatus,
        smsResult.ok ? null : smsResult.message
      ]
    );
  }
}

async function sendAccountSms(user: SmsRecipient, action: "register" | "login") {
  if (!user.phone) return { ok: false, configured: isSmsConfigured(), message: "No phone number." };
  return sendSms(user.phone, accountSms(user.fullName, action));
}

app.all('/api/register', (_req, res) => res.status(410).json({ message: 'Public registration is disabled. Contact the administrator for an owner account.' }));

app.post("/api/login", async (req, res) => {
  if (!isTrustedJsonRequest(req)) return res.status(403).json({ message: 'Untrusted request origin.' });
  const { phone, password } = req.body ?? {};
  if (typeof phone !== 'string' || !/^(\+639)\d{9}$/.test(phone) || typeof password !== 'string' || !password || password.length > 1024) {
    return res.status(400).json({ message: "Use Philippine phone format +639XXXXXXXXX and enter your password." });
  }

  if (!pool) {
    return res.status(503).json({ message: "Login is temporarily unavailable. Please try again later." });
  }

  try {
    if (!await allowSource(pool, req, 'farmer-login', 60) || !await allowAttempt(pool, 'farmer-login:account', phone, 12)) {
      return res.status(429).set('Retry-After', '300').json({ message: 'Too many sign-in attempts. Try again in five minutes.' });
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT id, full_name, phone, password_hash, role, account_status, auth_version, must_change_password, temporary_password_expires_at, created_at FROM users WHERE phone = ? AND role = 'farmer' LIMIT 1",
      [phone]
    );
    const user = rows[0];
    if (!user) {
      return res.status(401).json({ message: 'Unable to sign in. Check your credentials or contact the administrator.' });
    }

    const valid = await bcrypt.compare(password, String(user.password_hash));
    if (!valid) {
      return res.status(401).json({ message: 'Unable to sign in. Check your credentials or contact the administrator.' });
    }

    if (user.account_status !== 'ACTIVE') return res.status(403).json({ message: 'This account is not active. Contact the administrator.' });
    if (user.must_change_password && user.temporary_password_expires_at && new Date(user.temporary_password_expires_at).getTime() <= Date.now()) return res.status(403).json({ message: 'Temporary password expired. Contact the administrator for a reset.' });
    createAuthSession(res, Number(user.id), normalizeRole(user.role), Number(user.auth_version));
    res.json({
      id: user.id,
      fullName: user.full_name,
      phone: user.phone,
      role: normalizeRole(user.role),
      mustChangePassword: Boolean(user.must_change_password),
      createdAt: user.created_at
    });
  } catch {
    console.error('Farmer sign-in unavailable.');
    res.status(503).json({ message: 'Login is temporarily unavailable. Please try again later.' });
  }
});

app.get("/api/session", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth || !pool) return res.status(401).json({ message: "Login required." });
  const [rows] = await pool.execute<RowDataPacket[]>(
    "SELECT id, full_name, username, email, phone, role, must_change_password, created_at FROM users WHERE id = ? LIMIT 1",
    [auth.sub]
  );
  if (!rows.length) return res.status(401).json({ message: "Login required." });
  res.json({ user: adminPublicUser(rows[0]), fishpenAssignment: auth.role === 'farmer' ? await assignedFishpen(pool, auth.sub, false, shared) : null });
});

app.get("/api/readings", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth || !pool) return res.status(401).json({ message: "Login required." });
  const bounds = readingHistoryBounds(req.query.from, req.query.to);
  if (bounds === null) return res.status(400).json({ message: 'Choose a valid start and end date.' });
  const source = req.query.source ?? 'all';
  if (source !== 'all' && source !== 'offline') return res.status(400).json({ message: 'Choose a valid reading source.' });
  res.json({ sessions: await loadReadingHistory(pool, auth.sub, bounds, source) });
});

app.post("/api/logout", (req, res) => revokeSession(req, res));

app.post("/api/readings", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  const reading = req.body ?? {};
  if (reading.partialManual === true) {
    const checked = validateManual(reading);
    if (checked.empty || Object.keys(checked.errors).length) {
      return res.status(400).json({ message: 'Enter valid pH, temperature, dissolved oxygen, and/or calibrated turbidity measurements.', errors: checked.errors });
    }
    const saveTime = reading.manualSaveTime === undefined ? undefined : parseManualSaveTime(reading.manualSaveTime);
    if (saveTime === null) return res.status(400).json({ message: 'Invalid manual test confirmation time.' });
    if (!pool) return res.status(503).json({ message: 'Reading could not be saved.' });
    try {
      const session = await saveManualReading(pool, auth.sub, checked.values, saveTime);
      if (!session) return res.status(409).json({ message: 'Confirmation time expired or clock is out of sync. Check your clock and review the test again.' });
      return res.json({ saved: true, session });
    } catch (error) {
      console.error('Partial manual save failed:', error);
      return res.status(503).json({ message: 'Manual test was not saved. Please try again.' });
    }
  }
  const validation = validateReadingPayload(reading);
  if (validation.error || !validation.values) return res.status(400).json({ message: validation.error });
  if (!pool) {
    return res.status(503).json({ message: "Reading could not be saved." });
  }

  try {
    const numericUserId = auth.sub;
    const isRegisteredUser = Boolean(auth);
    const userId = auth.sub;
    if (!userId) return res.status(500).json({ message: "Unable to resolve user for reading." });

    const analysis = decisionSupport.analyze(validation.values, (await loadFishCatalog(pool)).profiles);
    const status = analysis.status;
    const [result] = await pool.execute<ResultSetHeader>(
      `INSERT INTO water_readings
        (user_id, input_mode, ph, temperature, turbidity, dissolved_oxygen,
         best_fish, best_score, confidence, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        "manual",
        validation.values.ph,
        validation.values.temperature,
        validation.values.turbidity,
        validation.values.dissolvedOxygen,
        analysis.bestFish,
        analysis.bestScore,
        analysis.confidence,
        status
      ]
    );

    const readingId = result.insertId;
    const alerts = analysis.alerts;
    let smsResult = { configured: isSmsConfigured(), ok: false, message: "SMS alerts require a registered account." };
    const shouldSendSms = false;
    smsResult.message = 'Manual test saved. Manual and Warning readings do not trigger automatic SMS.';

    await logReadingAlerts(readingId, userId, alerts, smsResult, shouldSendSms);
    if (isRegisteredUser) await archiveRecommendations(pool, userId, 'manual', readingId, 0, shared).catch(error => console.error('Recommendation archive:', error));

    res.json({ saved: true, readingId, userId, sms: smsResult });
  } catch (error) {
    console.error("Reading database error:", error);
    res.status(503).json({ message: "Database is not ready. Check XAMPP MySQL and schema import." });
  }
});

app.post("/api/admin/devices", requireAdmin, (_req, res) => res.status(410).json({ message: "Devices are provisioned with owner accounts. Use the existing owner fishpen monitor instead." }));

app.post("/api/admin/devices/:id/pairing-code", requireAdmin, async (req: AuthRequest, res) => {
  if (sharedRegistry) return res.status(410).json({ message: 'Manage registered hardware instead.' });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const deviceId = Number(req.params.id);
  if (!Number.isSafeInteger(deviceId) || deviceId < 1) return res.status(400).json({ message: "Invalid device." });
  const code = crypto.randomBytes(9).toString("base64url").toUpperCase();
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE sensor_devices SET pairing_code_hash = ?, pairing_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)
     WHERE id = ? AND owner_user_id IS NULL AND is_active = 1`,
    [await bcrypt.hash(code, 10), deviceId]);
  if (!result.affectedRows) return res.status(409).json({ message: "Only active, unassigned devices can be paired." });
  await logAdminAction(req, "device_pairing_code_created", `Pairing code issued for device ${deviceId}`);
  res.json({ code, expiresInMinutes: 15 });
});

app.get("/api/sensors/devices", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  if (auth.role !== "farmer") return res.status(403).json({ message: "Farmer account required." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  if (shared) {
    const [devices] = await pool.execute<RowDataPacket[]>(`SELECT d.id, d.device_name AS deviceName, h.id AS hardwareId,
      (SELECT MAX(t.recorded_at) FROM sensor_telemetry t WHERE t.assignment_id = a.id) AS lastReadingAt
      FROM hardware_assignments a JOIN registered_hardware h ON h.id = a.hardware_id
      JOIN sensor_devices d ON d.id = h.credential_device_id AND d.is_active = 1 WHERE a.id = ? AND a.owner_user_id = ? AND a.ended_at IS NULL`,
      [res.locals.ownerFishpen.assignmentId, auth.sub]);
    return res.json({ devices });
  }
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT d.id, d.device_name AS deviceName, d.last_seen_at AS lastSeenAt,
            (SELECT MAX(t.recorded_at) FROM sensor_telemetry t WHERE t.device_id = d.id) AS lastReadingAt
     FROM sensor_devices d WHERE d.owner_user_id = ? AND d.id = ? AND d.is_active = 1 ORDER BY d.id DESC`, [auth.sub, res.locals.ownerFishpen.deviceId || 0]);
  res.json({ devices: rows });
});

app.post('/api/sensors/connect', (_req, res) => res.status(410).json({ message: 'Monitoring devices are assigned by the administrator.' }));

app.patch("/api/admin/devices/:id", requireAdmin, async (req: AuthRequest, res) => {
  if (sharedRegistry) return res.status(410).json({ message: "Manage assignments under registered hardware." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const deviceId = Number(req.params.id);
  const ownerUserId = Number(req.body?.ownerUserId);
  if (!Number.isSafeInteger(deviceId) || !Number.isSafeInteger(ownerUserId) || ownerUserId < 1) return res.status(400).json({ message: "Invalid device or farmer." });
  const [owners] = await pool.execute<RowDataPacket[]>("SELECT id FROM users WHERE id = ? AND role = 'farmer' LIMIT 1", [ownerUserId]);
  if (!owners.length) return res.status(404).json({ message: "Farmer account not found." });
  const [updated] = await pool.execute<ResultSetHeader>("UPDATE sensor_devices SET owner_user_id = ? WHERE id = ?", [ownerUserId, deviceId]);
  if (!updated.affectedRows) return res.status(404).json({ message: "Device not found." });
  await logAdminAction(req, "device_assigned", `Device ${deviceId} assigned to user ${ownerUserId}`);
  res.json({ assigned: true });
});

app.get("/api/sensors/latest", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth || !pool) return res.status(401).json({ message: "Login required." });

  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT telemetry.id, telemetry.device_id, telemetry.turbidity_raw, telemetry.turbidity_voltage, telemetry.turbidity_ntu,
              telemetry.temperature_c, telemetry.ph, telemetry.dissolved_oxygen, telemetry.assignment_id, telemetry.recorded_at, telemetry.sampled_at, device.device_name,
              DATE_FORMAT(telemetry.recorded_at, '%Y-%m-%dT%H:%i:%sZ') AS received_iso,
              DATE_FORMAT(telemetry.sampled_at, '%Y-%m-%dT%H:%i:%sZ') AS sampled_iso
       FROM sensor_telemetry AS telemetry
       INNER JOIN sensor_devices AS device ON device.id = telemetry.device_id
       WHERE telemetry.owner_user_id = ? AND ${shared ? `device.is_active = 1 AND telemetry.assignment_id = ?
       AND EXISTS (SELECT 1 FROM hardware_assignments a WHERE a.id = telemetry.assignment_id AND a.ended_at IS NULL)` : 'device.owner_user_id = ? AND device.id = ?'}
       AND telemetry.water_contact_confirmed = TRUE AND telemetry.synced_at IS NULL
       ORDER BY COALESCE(telemetry.sampled_at, telemetry.recorded_at) DESC, telemetry.id DESC
       LIMIT 1`,
      shared ? [auth.sub, res.locals.ownerFishpen.assignmentId] : [auth.sub, auth.sub, res.locals.ownerFishpen.deviceId || 0]
    );

    const latest = rows[0];
    if (!latest) return res.json({ telemetry: null, ...(shared ? { hardwareAssigned: !!res.locals.ownerFishpen.assignmentId } : {}) });

    res.json({
      ...(shared ? { hardwareAssigned: true } : {}),
      telemetry: {
        deviceName: String(latest.device_name),
        id: Number(latest.id),
        deviceId: Number(latest.device_id),
        rawValue: Number(latest.turbidity_raw),
        voltage: Number(latest.turbidity_voltage),
        turbidityNtu: latest.turbidity_ntu === null ? null : Number(latest.turbidity_ntu),
        temperatureC: latest.temperature_c === null ? null : Number(latest.temperature_c),
        ph: latest.ph === null ? null : Number(latest.ph),
        ...(shared ? { dissolvedOxygen: latest.dissolved_oxygen === null ? null : Number(latest.dissolved_oxygen), assignmentId: latest.assignment_id } : {}),
        recordedAt: shared ? latest.sampled_iso ?? latest.received_iso : latest.sampled_at ?? latest.recorded_at,
        sampledAt: shared ? latest.sampled_iso : latest.sampled_at,
        receivedAt: shared ? latest.received_iso : latest.recorded_at
      }
    });
  } catch (error) {
    console.error("Latest sensor telemetry error:", error);
    res.status(503).json({ message: "Unable to load the latest sensor reading." });
  }
});

app.get("/api/sensors/trend", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth || !pool) return res.status(401).json({ message: "Login required." });
  const days = parseTrendRange(req.query.days);
  if (req.query.days !== undefined && days === null) return res.status(400).json({ message: "Choose 1, 7, or 30 days." });
  try {
    const legacyDeviceId = shared ? undefined : res.locals.ownerFishpen.deviceId || 0;
    const [rows] = days ? await loadSensorTrend(pool, { ownerId: auth.sub, legacyDeviceId }, days)
    : await pool.execute<RowDataPacket[]>(
      `SELECT telemetry.id, telemetry.device_id, telemetry.turbidity_raw, telemetry.turbidity_voltage, telemetry.turbidity_ntu,
              telemetry.temperature_c, telemetry.ph, telemetry.dissolved_oxygen, telemetry.assignment_id, telemetry.recorded_at, telemetry.sampled_at, device.device_name,
              DATE_FORMAT(telemetry.synced_at, '%Y-%m-%dT%H:%i:%sZ') AS synced_iso,
              DATE_FORMAT(telemetry.recorded_at, '%Y-%m-%dT%H:%i:%sZ') AS received_iso,
              DATE_FORMAT(telemetry.sampled_at, '%Y-%m-%dT%H:%i:%sZ') AS sampled_iso
       FROM sensor_telemetry AS telemetry
       INNER JOIN sensor_devices AS device ON device.id = telemetry.device_id
       WHERE telemetry.owner_user_id = ? ${shared ? '' : 'AND device.owner_user_id = ? AND device.id = ?'} AND telemetry.water_contact_confirmed = TRUE
       ORDER BY COALESCE(telemetry.sampled_at, telemetry.recorded_at) DESC, telemetry.id DESC LIMIT 60`,
      shared ? [auth.sub] : [auth.sub, auth.sub, res.locals.ownerFishpen.deviceId || 0]
    );
    res.json({ ...(days ? { days } : {}), readings: (days ? rows : rows.reverse()).map((row) => ({
      deviceName: String(row.device_name),
      id: Number(row.id),
      deviceId: Number(row.device_id),
      rawValue: row.turbidity_raw === null ? null : Number(row.turbidity_raw),
      voltage: row.turbidity_voltage === null ? null : Number(row.turbidity_voltage),
      turbidityNtu: row.turbidity_ntu === null ? null : Number(row.turbidity_ntu),
      temperatureC: row.temperature_c === null ? null : Number(row.temperature_c),
      ph: row.ph === null ? null : Number(row.ph),
      ...(shared ? { dissolvedOxygen: row.dissolved_oxygen === null ? null : Number(row.dissolved_oxygen), assignmentId: row.assignment_id } : {}),
      recordedAt: days || (shared && row.assignment_id) ? row.sampled_iso ?? row.received_iso : row.sampled_at ?? row.recorded_at,
      sampledAt: days || (shared && row.assignment_id) ? row.sampled_iso : row.sampled_at,
      syncedAt: row.synced_iso ?? null,
      receivedAt: days || (shared && row.assignment_id) ? row.received_iso : row.recorded_at
    })) });
  } catch (error) {
    console.error("Sensor trend error:", error);
    res.status(503).json({ message: "Unable to load sensor trend." });
  }
});

app.post(["/api/v1/sensors/turbidity", "/api/v1/sensors/measurements"], async (req, res) => {
  if (shared) return res.status(410).json({ message: 'Update the ESP32 to use registered hardware assignments.' });
  const providedKey = String(req.headers["x-api-key"] || req.headers["x-sensor-key"] || "");
  if (!providedKey) return res.status(401).json({ message: "Sensor API key is required." });
  if (!pool) return res.status(503).json({ message: "Database is required for sensor readings." });

  const telemetry = validateTurbidityTelemetry(req.body ?? {});
  if (telemetry.error || !telemetry.values) return res.status(400).json({ message: telemetry.error });
  const clientReadingId = req.body?.clientReadingId;
  if (clientReadingId !== undefined && (typeof clientReadingId !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(clientReadingId))) {
    return res.status(400).json({ message: "Invalid client reading ID." });
  }
  const sampledAtInput = req.body?.sampledAt;
  const sampledAtMs = typeof sampledAtInput === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(sampledAtInput)
    ? Date.parse(sampledAtInput) : NaN;
  if (sampledAtInput !== undefined && (!Number.isFinite(sampledAtMs) || sampledAtMs > Date.now() + 5 * 60_000)) {
    return res.status(400).json({ message: "Invalid sample timestamp." });
  }

  try {
    const device = await authenticateSensorDevice(providedKey);
    if (!device) return res.status(401).json({ message: "Invalid or inactive sensor device." });
    if (!device.ownerUserId) return res.status(409).json({ message: "Device has no assigned farmer. Contact the administrator." });
    if (req.body.waterContactConfirmed !== true) return res.status(422).json({ saved: false, message: "Water contact not confirmed. Check probe placement and firmware." });

    let telemetryId: number;
    let recordedAt = new Date().toISOString();
    let duplicate = false;
    try {
      const [result] = await pool.execute<ResultSetHeader>(
        `INSERT INTO sensor_telemetry (device_id, owner_user_id, turbidity_raw, turbidity_voltage, turbidity_ntu, temperature_c, ph, client_reading_id, sampled_at, water_contact_confirmed)
         SELECT ?, u.id, ?, ?, ?, ?, ?, ?, ?, TRUE
         FROM users u WHERE u.id = ? AND u.role = 'farmer' AND u.account_status = 'ACTIVE' FOR SHARE`,
        [device.id, telemetry.values.rawValue, telemetry.values.voltage, telemetry.values.ntu, telemetry.values.temperatureC, telemetry.values.ph,
          clientReadingId ?? null, Number.isFinite(sampledAtMs) ? new Date(sampledAtMs) : null, device.ownerUserId]
      );
      if (!result.affectedRows) return res.status(409).json({ message: 'Device has no active farmer. Contact the administrator.' });
      telemetryId = result.insertId;
    } catch (error) {
      if ((error as { code?: string }).code !== 'ER_DUP_ENTRY' || !clientReadingId) throw error;
      // Affected-row counts for no-op upserts differ across client flags and engines.
      const [rows] = await pool.execute<RowDataPacket[]>(
        'SELECT id, recorded_at FROM sensor_telemetry WHERE device_id = ? AND owner_user_id = ? AND client_reading_id = ? LIMIT 1',
        [device.id, device.ownerUserId, clientReadingId]
      );
      if (!rows[0]) throw error;
      duplicate = true;
      telemetryId = Number(rows[0].id);
      recordedAt = new Date(rows[0].recorded_at).toISOString();
    }
    if (!duplicate) {
      if (Number.isFinite(sampledAtMs) && Math.abs(Date.now() - sampledAtMs) <= 30_000) {
        await queueIncidentSms(pool, { owner: device.ownerUserId, deviceId: device.id, sourceId: telemetryId, sourceKind: 'telemetry',
          measurements: sensorSmsMeasurements({ temperature: telemetry.values.temperatureC, ph: telemetry.values.ph, turbidity: telemetry.values.ntu }, req.body)
        }).catch(() => console.error('Water alert could not be queued. Reading was saved.'));
        void flushWaterSms();
      }
    }

    res.status(201).json({
      saved: true,
      telemetryId,
      deviceId: device.id,
      assigned: true,
      duplicate,
      recordedAt
    });
    if (!duplicate) {
      void archiveRecommendations(pool, device.ownerUserId, 'sensor', telemetryId).catch(error => {
        console.error('Recommendation archive:', error);
      });
    }
  } catch (error) {
    console.error("Turbidity telemetry database error:", error);
    res.status(503).json({ message: "Unable to save the turbidity sensor reading." });
  }
});

function validateHarvest(body: Record<string, unknown>) {
  const species = String(body.species || "").trim().slice(0, 100);
  const fishpenName = String(body.fishpenName || "").trim().slice(0, 100);
  const targetWeightG = body.targetWeightG === null || body.targetWeightG === undefined || body.targetWeightG === "" ? null : Number(body.targetWeightG);
  const reminderSms = body.reminderSms === true;
  const stockingDate = String(body.stockingDate || "");
  const targetHarvestDate = String(body.targetHarvestDate || "");
  const actualHarvestDate = body.actualHarvestDate ? String(body.actualHarvestDate) : null;
  const stock = stockedAmount(body);
  const harvestedKg = body.harvestedKg === null || body.harvestedKg === undefined || body.harvestedKg === "" ? null : Number(body.harvestedKg);
  const sellingPrice = body.sellingPrice === null || body.sellingPrice === undefined || body.sellingPrice === "" ? null : Number(body.sellingPrice);
  const dateValid = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (!species || !dateValid(stockingDate) || !dateValid(targetHarvestDate) || targetHarvestDate < stockingDate) return null;
  if (targetWeightG !== null && (!Number.isFinite(targetWeightG) || targetWeightG <= 0 || targetWeightG > 100_000)) return null;
  if (actualHarvestDate && (!dateValid(actualHarvestDate) || actualHarvestDate < stockingDate)) return null;
  if (!stock) return null;
  if (harvestedKg !== null && (!Number.isFinite(harvestedKg) || harvestedKg < 0 || harvestedKg > 1_000_000_000)) return null;
  if (sellingPrice !== null && (!Number.isFinite(sellingPrice) || sellingPrice < 0 || sellingPrice > 1_000_000_000)) return null;
  if (!actualHarvestDate && (harvestedKg !== null || sellingPrice !== null)) return null;
  if (actualHarvestDate && harvestedKg === null) return null;
  return { species, fishpenName, targetWeightG, reminderSms, stockingDate, ...stock, targetHarvestDate, actualHarvestDate, harvestedKg, sellingPrice };
}

function validHarvestDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validPositiveInteger(value: unknown) {
  return positiveFishCount(value) !== null;
}

async function availableHarvestCount(db: PoolConnection, batchId: number, stockedCount: number | null) {
  if (stockedCount === null) return null;
  const [[totals]] = await db.execute<RowDataPacket[]>(
    `SELECT (SELECT COALESCE(SUM(dead_count),0) FROM harvest_mortalities WHERE batch_id = ?) AS dead,
            (SELECT COALESCE(SUM(fish_count),0) FROM harvest_events WHERE batch_id = ?) AS harvested`, [batchId, batchId]);
  return stockedCount - Number(totals.dead) - Number(totals.harvested);
}

function validNonnegativeMoney(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1_000_000_000;
}

app.get("/api/harvests", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, species, fishpen_name AS fishpenName, target_weight_g AS targetWeightG,
              reminder_sms AS reminderSms, DATE_FORMAT(stocking_date, '%Y-%m-%d') AS stockingDate, stocked_count AS stockedCount,
              stocked_weight_kg AS stockedWeightKg,
              DATE_FORMAT(target_harvest_date, '%Y-%m-%d') AS targetHarvestDate,
              DATE_FORMAT(actual_harvest_date, '%Y-%m-%d') AS actualHarvestDate,
              harvested_kg AS harvestedKg, selling_price AS sellingPrice, notes, sensor_device_id AS sensorDeviceId
       FROM harvest_batches WHERE owner_user_id = ? ORDER BY target_harvest_date ASC, id DESC`, [auth.sub]
    );
    const ids = rows.map((row) => Number(row.id));
    const [samples] = ids.length ? await pool.query<RowDataPacket[]>(
      `SELECT s.id, s.batch_id AS batchId, DATE_FORMAT(s.sampled_at, '%Y-%m-%d') AS sampledAt,
              s.sample_size AS sampleSize, s.average_weight_g AS averageWeightG, s.notes
       FROM harvest_samples s INNER JOIN harvest_batches b ON b.id = s.batch_id
       WHERE b.owner_user_id = ? ORDER BY s.sampled_at DESC, s.id DESC`, [auth.sub]) : [[] as RowDataPacket[]];
    const [mortalities] = ids.length ? await pool.query<RowDataPacket[]>(
      `SELECT m.id, m.batch_id AS batchId, DATE_FORMAT(m.mortality_date, '%Y-%m-%d') AS mortalityDate,
              m.dead_count AS deadCount, m.dead_weight_kg AS deadWeightKg, m.notes
       FROM harvest_mortalities m INNER JOIN harvest_batches b ON b.id = m.batch_id
       WHERE b.owner_user_id = ? ORDER BY m.mortality_date DESC, m.id DESC`, [auth.sub]) : [[] as RowDataPacket[]];
    const [events] = ids.length ? await pool.query<RowDataPacket[]>(
      `SELECT e.id, e.batch_id AS batchId, e.harvest_type AS harvestType,
              DATE_FORMAT(e.harvest_date, '%Y-%m-%d') AS harvestDate, e.fish_count AS fishCount,
              e.weight_kg AS weightKg, e.price_per_kg AS pricePerKg, e.notes
       FROM harvest_events e INNER JOIN harvest_batches b ON b.id = e.batch_id
       WHERE b.owner_user_id = ? ORDER BY e.harvest_date DESC, e.id DESC`, [auth.sub]) : [[] as RowDataPacket[]];
    const waterContexts = new Map<number, Awaited<ReturnType<typeof planningContext>>>();
    for (const row of rows) waterContexts.set(Number(row.id), await planningContext(pool, auth.sub, Number(row.id), Date.now(), undefined, shared));
    res.json({ fishpenAssignment: res.locals.fishpenAssignment, harvests: rows.map((row) => ({
      ...row,
      stockingMethod: row.stockedCount === null ? 'weight' : 'quantity',
      stockedWeightKg: row.stockedWeightKg === null ? null : Number(row.stockedWeightKg),
      waterContext: waterContexts.get(Number(row.id)),
      stockingDate: String(row.stockingDate).slice(0, 10),
      targetHarvestDate: String(row.targetHarvestDate).slice(0, 10),
      actualHarvestDate: row.actualHarvestDate ? String(row.actualHarvestDate).slice(0, 10) : null,
      samples: samples.filter((item) => Number(item.batchId) === Number(row.id)),
      mortalities: mortalities.filter((item) => Number(item.batchId) === Number(row.id))
        .map(item => ({ ...item, deadWeightKg: item.deadWeightKg === null ? null : Number(item.deadWeightKg) })),
      harvestEvents: events.filter((item) => Number(item.batchId) === Number(row.id))
    })), waterStatus: null });
  } catch (error) {
    console.error("Harvest list error:", error);
    res.status(503).json({ message: "Unable to load harvest records." });
  }
});

app.post("/api/harvests", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth || auth.role !== 'farmer') return res.status(401).json({ message: 'Farmer login required.' });
  if (!pool) return res.status(503).json({ message: 'Database unavailable.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const pen = await assignedFishpen(connection, auth.sub, true, shared);
    if (!pen) { await connection.rollback(); return res.status(409).json({ message: 'Ask the administrator to assign your fishpen first.' }); }
    const harvest = validateHarvest({ ...req.body, fishpenName: pen.name });
    if (!harvest || harvest.actualHarvestDate) { await connection.rollback(); return res.status(400).json({ message: 'Check the kind of fish, stocked quantity or weight, and planned harvest dates. Record actual harvests separately.' }); }
    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO harvest_batches (owner_user_id, species, fishpen_name, target_weight_g, reminder_sms, stocking_date, stocked_count, stocked_weight_kg, target_harvest_date, actual_harvest_date, harvested_kg, selling_price, notes, sensor_device_id, fishpen_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [auth.sub, harvest.species, pen.name, harvest.targetWeightG, harvest.reminderSms, harvest.stockingDate, harvest.stockedCount, harvest.stockedWeightKg, harvest.targetHarvestDate, null, harvest.harvestedKg, harvest.sellingPrice, String(req.body.notes || '').trim().slice(0, 1000), pen.deviceId, pen.id]);
    await connection.commit();
    res.status(201).json({ id: result.insertId });
  } catch (error) {
    await connection.rollback(); console.error('Fish group creation failed:', error);
    res.status(503).json({ message: 'Unable to save your fish group. Please try again.' });
  } finally { connection.release(); }
});

app.put("/api/harvests/:id", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const id = Number(req.params.id);
  const harvest = validateHarvest({ ...req.body, fishpenName: res.locals.fishpenAssignment.name });
  if (!Number.isSafeInteger(id) || !harvest) return res.status(400).json({ message: "Check the harvest record values." });
  const connection = await pool.getConnection();
  try {
  await connection.beginTransaction();
  const [existing] = await connection.query<RowDataPacket[]>('SELECT actual_harvest_date, stocked_count, fishpen_name, sensor_device_id FROM harvest_batches WHERE id = ? AND owner_user_id = ? FOR UPDATE', [id, auth.sub]);
  if (!existing[0]) { await connection.rollback(); return res.status(404).json({ message: 'Batch not found.' }); }
  const remaining = await availableHarvestCount(connection, id, harvest.stockedCount);
  if (remaining !== null && remaining < 0) { await connection.rollback(); return res.status(400).json({ message: 'Stock count cannot be less than recorded mortality and harvested fish.' }); }
  const [dates] = await connection.query<RowDataPacket[]>(`SELECT MIN(event_date) AS first_record FROM (
    SELECT mortality_date AS event_date FROM harvest_mortalities WHERE batch_id = ? UNION ALL SELECT harvest_date FROM harvest_events WHERE batch_id = ?
    UNION ALL SELECT sampled_at FROM harvest_samples WHERE batch_id = ? UNION ALL SELECT observed_at FROM harvest_observations WHERE batch_id = ?
  ) dates`, [id, id, id, id]);
  if ((dates[0].first_record || existing[0].actual_harvest_date) && (existing[0].stocked_count === null) !== (harvest.stockedCount === null)) {
    await connection.rollback();
    return res.status(400).json({ message: 'Stocking method cannot change after records have been saved for this fish group.' });
  }
  if (dates[0].first_record && harvest.stockingDate > new Date(dates[0].first_record).toLocaleDateString('en-CA')) { await connection.rollback(); return res.status(400).json({ message: 'Stocking date cannot follow existing batch records.' }); }
  if (Boolean(existing[0].actual_harvest_date) !== Boolean(harvest.actualHarvestDate)) { await connection.rollback(); return res.status(400).json({ message: 'Use Record Harvest to close a batch. Completed batches cannot be reopened here.' }); }
  const sensorDeviceId = existing[0].sensor_device_id;
  if (sensorDeviceId && !shared) {
    const [devices] = await connection.query<RowDataPacket[]>('SELECT id FROM sensor_devices WHERE id = ? AND owner_user_id = ? AND is_active = 1', [sensorDeviceId, auth.sub]);
    if (!devices.length) { await connection.rollback(); return res.status(400).json({ message: 'Choose a device assigned to your account.' }); }
  }
  const [result] = await connection.execute<ResultSetHeader>(
    `UPDATE harvest_batches SET species = ?, fishpen_name = ?, target_weight_g = ?, reminder_sms = ?, stocking_date = ?, stocked_count = ?, stocked_weight_kg = ?, target_harvest_date = ?,
       actual_harvest_date = ?, harvested_kg = ?, selling_price = ?, notes = ?, sensor_device_id = ? WHERE id = ? AND owner_user_id = ?`,
    [harvest.species, existing[0].fishpen_name, harvest.targetWeightG, harvest.reminderSms, harvest.stockingDate, harvest.stockedCount, harvest.stockedWeightKg, harvest.targetHarvestDate, harvest.actualHarvestDate, harvest.harvestedKg, harvest.sellingPrice, String(req.body.notes || '').trim().slice(0, 1000), sensorDeviceId, id, auth.sub]
  );
  await connection.commit();
  if (!result.affectedRows) return res.status(404).json({ message: "Harvest record not found." });
  res.json({ saved: true });
  } catch (error) { await connection.rollback(); console.error('Batch edit:', error); res.status(503).json({ message: 'Unable to update batch.' }); }
  finally { connection.release(); }
});

app.delete("/api/harvests/:id", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return res.status(400).json({ message: "Invalid harvest record." });
  const [result] = await pool.execute<ResultSetHeader>("DELETE FROM harvest_batches WHERE id = ? AND owner_user_id = ?", [id, auth.sub]);
  if (!result.affectedRows) return res.status(404).json({ message: "Harvest record not found." });
  res.json({ deleted: true });
});

app.post("/api/harvests/:id/samples", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const batchId = Number(req.params.id);
  const { sampledAt, sampleSize, averageWeightG } = req.body || {};
  if (sampledAt > new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })) return res.status(400).json({ message: 'Samples cannot be recorded in the future.' });
  if (!Number.isSafeInteger(batchId) || !validHarvestDate(sampledAt) || !validPositiveInteger(sampleSize) ||
      !Number.isFinite(Number(averageWeightG)) || Number(averageWeightG) <= 0 || Number(averageWeightG) > 100_000) {
    return res.status(400).json({ message: "Check the sample date, number sampled, and average weight." });
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      "SELECT stocked_count, DATE_FORMAT(stocking_date, '%Y-%m-%d') AS stocking_date, actual_harvest_date FROM harvest_batches WHERE id = ? AND owner_user_id = ? FOR UPDATE",
      [batchId, auth.sub]);
    const batch = rows[0];
    if (!batch || batch.actual_harvest_date) { await connection.rollback(); return res.status(404).json({ message: "Active batch not found." }); }
    if (sampledAt < String(batch.stocking_date).slice(0, 10)) { await connection.rollback(); return res.status(400).json({ message: "Sample date cannot precede stocking." }); }
    const remaining = await availableHarvestCount(connection, batchId, batch.stocked_count);
    if (remaining !== null && Number(sampleSize) > remaining) { await connection.rollback(); return res.status(400).json({ message: "Sample size exceeds estimated remaining stock." }); }
    const [result] = await connection.execute<ResultSetHeader>(
      "INSERT INTO harvest_samples (batch_id, sampled_at, sample_size, average_weight_g, notes) VALUES (?, ?, ?, ?, ?)",
      [batchId, sampledAt, Number(sampleSize), Number(averageWeightG), String(req.body.notes || '').trim().slice(0, 1000)]);
    await connection.commit();
    res.status(201).json({ id: result.insertId });
  } catch (error) {
    await connection.rollback();
    console.error("Sampling record error:", error);
    res.status(503).json({ message: "Unable to save sampling record." });
  } finally { connection.release(); }
});

app.post("/api/harvests/:id/mortalities", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const batchId = Number(req.params.id);
  const { mortalityDate, deadCount, deadWeightKg } = req.body || {};
  if (mortalityDate > new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })) return res.status(400).json({ message: 'Mortality cannot be recorded in the future.' });
  const notes = String(req.body?.notes || "").trim().slice(0, 500);
  const count = positiveFishCount(deadCount);
  const weight = positiveStockKg(deadWeightKg);
  if (!Number.isSafeInteger(batchId) || !validHarvestDate(mortalityDate) ||
      (deadCount != null && deadCount !== '' && count === null) || (deadWeightKg != null && deadWeightKg !== '' && weight === null) ||
      (count === null && weight === null)) {
    return res.status(400).json({ message: "Enter the mortality date and an actual fish count or weight." });
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      "SELECT stocked_count, DATE_FORMAT(stocking_date, '%Y-%m-%d') AS stocking_date, actual_harvest_date FROM harvest_batches WHERE id = ? AND owner_user_id = ? FOR UPDATE", [batchId, auth.sub]);
    const batch = rows[0];
    if (!batch || batch.actual_harvest_date) { await connection.rollback(); return res.status(404).json({ message: "Active batch not found." }); }
    if (mortalityDate < String(batch.stocking_date).slice(0, 10)) { await connection.rollback(); return res.status(400).json({ message: "Date cannot precede stocking." }); }
    const remaining = await availableHarvestCount(connection, batchId, batch.stocked_count);
    if (remaining !== null && count === null) { await connection.rollback(); return res.status(400).json({ message: "Enter the number of dead fish for a group stocked by quantity." }); }
    if (remaining !== null && count !== null && count > remaining) { await connection.rollback(); return res.status(400).json({ message: "Dead fish count exceeds estimated remaining stock." }); }
    const [result] = await connection.execute<ResultSetHeader>(
      "INSERT INTO harvest_mortalities (batch_id, mortality_date, dead_count, dead_weight_kg, notes) VALUES (?, ?, ?, ?, ?)",
      [batchId, mortalityDate, count, weight, notes || null]);
    await connection.commit();
    res.status(201).json({ id: result.insertId, remainingStock: remaining === null ? null : remaining - (count ?? 0) });
  } catch (error) {
    await connection.rollback();
    console.error("Mortality record error:", error);
    res.status(503).json({ message: "Unable to save mortality record." });
  } finally { connection.release(); }
});

app.post("/api/harvests/:id/events", async (req, res) => {
  const auth = verifyAuthToken(req);
  if (!auth) return res.status(401).json({ message: "Login required." });
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const batchId = Number(req.params.id);
  const { harvestType, harvestDate, fishCount, weightKg, pricePerKg } = req.body || {};
  if (harvestType === 'complete' && req.body.confirmComplete !== true) return res.status(400).json({ message: 'Confirm complete harvest before closing this batch.' });
  if (harvestDate > new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })) return res.status(400).json({ message: 'Actual harvest cannot be in the future.' });
  const count = fishCount === "" || fishCount === null || fishCount === undefined ? null
    : typeof fishCount === 'number' || typeof fishCount === 'string' ? Number(fishCount) : NaN;
  const price = pricePerKg === "" || pricePerKg === null || pricePerKg === undefined ? null : Number(pricePerKg);
  if (!Number.isSafeInteger(batchId) || !["partial", "complete"].includes(harvestType) || !validHarvestDate(harvestDate) ||
      (count !== null && !validPositiveInteger(count)) || !Number.isFinite(Number(weightKg)) || Number(weightKg) <= 0 ||
      Number(weightKg) > 1_000_000_000 || (price !== null && !validNonnegativeMoney(price))) {
    return res.status(400).json({ message: "Check harvest type, date, fish count, weight, and price." });
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      "SELECT stocked_count, DATE_FORMAT(stocking_date, '%Y-%m-%d') AS stocking_date, actual_harvest_date FROM harvest_batches WHERE id = ? AND owner_user_id = ? FOR UPDATE", [batchId, auth.sub]);
    const batch = rows[0];
    if (!batch || batch.actual_harvest_date) { await connection.rollback(); return res.status(404).json({ message: "Active batch not found." }); }
    if (harvestDate < String(batch.stocking_date).slice(0, 10)) { await connection.rollback(); return res.status(400).json({ message: "Date cannot precede stocking." }); }
    if (batch.stocked_count !== null && harvestType === 'partial' && count === null) {
      await connection.rollback(); return res.status(400).json({ message: 'Enter the number of fish harvested for a partial harvest.' });
    }
    if (harvestType === 'complete') {
      const [later] = await connection.query<RowDataPacket[]>(`SELECT MAX(event_date) AS lastDate FROM (
        SELECT mortality_date AS event_date FROM harvest_mortalities WHERE batch_id = ?
        UNION ALL SELECT harvest_date FROM harvest_events WHERE batch_id = ?
        UNION ALL SELECT sampled_at FROM harvest_samples WHERE batch_id = ?
        UNION ALL SELECT observed_at FROM harvest_observations WHERE batch_id = ?
      ) records`, [batchId, batchId, batchId, batchId]);
      if (later[0].lastDate && harvestDate < new Date(later[0].lastDate).toLocaleDateString('en-CA')) {
        await connection.rollback(); return res.status(400).json({ message: 'Completion cannot precede existing batch records.' });
      }
    }
    const remaining = await availableHarvestCount(connection, batchId, batch.stocked_count);
    if (remaining !== null && count !== null && count > remaining) { await connection.rollback(); return res.status(400).json({ message: "Harvested fish count exceeds estimated remaining stock." }); }
    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO harvest_events (batch_id, harvest_type, harvest_date, fish_count, weight_kg, price_per_kg, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`, [batchId, harvestType, harvestDate, count, Number(weightKg), price, String(req.body.notes || '').trim().slice(0, 1000)]);
    if (harvestType === "complete") await connection.execute(
      "UPDATE harvest_batches SET actual_harvest_date = ? WHERE id = ?", [harvestDate, batchId]);
    await connection.commit();
    res.status(201).json({ id: result.insertId, remainingStock: remaining === null ? null : harvestType === 'complete' ? 0 : remaining - (count ?? 0) });
  } catch (error) {
    await connection.rollback();
    console.error("Harvest event error:", error);
    res.status(503).json({ message: "Unable to save harvest event." });
  } finally { connection.release(); }
});

app.post(["/api/sensor/readings", "/api/v1/sensors/data"], async (req, res) => {
  if (shared) return res.status(410).json({ message: 'Update the ESP32 to use registered hardware assignments.' });
  const providedKey = String(req.headers["x-api-key"] || req.headers["x-sensor-key"] || req.body?.deviceKey || "");
  if (!providedKey) return res.status(401).json({ message: "Sensor API key is required." });
  if (!pool) return res.status(503).json({ message: "Database is required for sensor readings." });

  const reading = req.body ?? {};
  const validation = validateReadingPayload(reading);
  if (validation.error || !validation.values) return res.status(400).json({ message: validation.error });

  try {
    const device = await authenticateSensorDevice(providedKey);
    if (!device) return res.status(401).json({ message: "Invalid or inactive sensor device." });

    if (!device.ownerUserId) return res.status(409).json({ message: "Device has no assigned farmer. Contact the administrator." });
    const userId = device.ownerUserId;

    const analysis = decisionSupport.analyze(validation.values, (await loadFishCatalog(pool)).profiles);

    const [result] = await pool.execute<ResultSetHeader>(
      `INSERT INTO water_readings
        (user_id, input_mode, ph, temperature, turbidity, dissolved_oxygen,
         best_fish, best_score, confidence, status)
       VALUES (?, 'sensor', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        validation.values.ph,
        validation.values.temperature,
        validation.values.turbidity,
        validation.values.dissolvedOxygen,
        analysis.bestFish,
        analysis.bestScore,
        analysis.confidence,
        analysis.status
      ]
    );

    const smsResult = { configured: isSmsConfigured(), ok: false, message: 'Reading saved. Eligible fishpen SMS alerts are processed separately; delivery is not confirmed.' };
    const shouldSendSms = false;
    await queueIncidentSms(pool, { owner: userId, deviceId: device.id, sourceId: result.insertId, sourceKind: 'sensor-full',
      measurements: sensorSmsMeasurements(validation.values, reading)
    }).catch(() => console.error('Water alert could not be queued. Reading was saved.'));
    void flushWaterSms();

    await logReadingAlerts(result.insertId, userId, analysis.alerts, smsResult, shouldSendSms);

    res.json({
      saved: true,
      readingId: result.insertId,
      inputMode: "sensor",
      device: { id: device.id, name: device.deviceName },
      analysis: {
        status: analysis.status,
        bestFish: analysis.bestFish,
        score: analysis.bestScore,
        confidence: analysis.confidence,
        alerts: analysis.alerts
      },
      sms: smsResult
    });
  } catch (error) {
    console.error("Sensor reading database error:", error);
    res.status(503).json({ message: "Unable to save sensor reading." });
  }
});

app.post("/api/sms/test", (_req, res) => res.status(410).json({ message: "SMS diagnostics are available only to administrators." }));
app.post('/api/admin/sms/test', requireAdmin, (_req, res) => res.status(410).json({ message: 'Manual test sends are disabled. Use the automatic SMS demo.' }));
app.use('/api', adminSmsDemoRouter(pool, shared));

app.post("/api/admin/login", async (req, res) => {
  if (!isTrustedJsonRequest(req)) return res.status(403).json({ message: 'Untrusted request origin.' });
  const { identifier, password, pin, preparePasskey } = req.body ?? {};
  if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 200 ||
      typeof password !== 'string' || !password || password.length > 1024 || typeof pin !== 'string' || !pin || pin.length > 100) {
    return res.status(400).json({ message: "Username/email, password, and admin PIN are required." });
  }
  if (!pool) return res.status(503).json({ message: "Database is required for admin login." });

  try {
    const limited = () => res.status(429).set('Retry-After', '300').json({ message: 'Too many admin sign-in attempts. Wait five minutes.' });
    const denied = () => res.status(401).json({ message: 'Unable to sign in. Check your credentials.' });
    if (!await allowSource(pool, req, 'admin-login', 30)) return limited();

    const loginId = String(identifier).trim();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.username, u.email, u.phone, u.password_hash, u.role, u.created_at, u.auth_version, s.enforced
       FROM users u JOIN admin_security s ON s.admin_id = u.id AND s.id = 1
       WHERE u.role = 'admin' AND (u.username = ? OR u.email = ? OR u.phone = ?)
       LIMIT 1`,
      [loginId, loginId, loginId]
    );
    const admin = rows[0];
    if (!admin) return denied();
    if (!await allowAttempt(pool, 'admin-login:account', String(admin.id), 12)) return limited();

    const [settings] = await pool.execute<RowDataPacket[]>("SELECT setting_val FROM admin_settings WHERE setting_key = 'admin_pin' LIMIT 1");
    const savedPin = String(settings[0]?.setting_val || process.env.ADMIN_PIN || '');
    if (!savedPin) return res.status(503).json({ message: 'Administrator PIN is not configured. Contact the system operator.' });
    const pinDigest = (value: string) => crypto.createHash('sha256').update(value).digest();
    const validPin = crypto.timingSafeEqual(pinDigest(pin), pinDigest(savedPin));
    const validPassword = await bcrypt.compare(password, String(admin.password_hash));
    if (!validPin || !validPassword) return denied();

    if (admin.enforced && preparePasskey === true) {
      const verification = await prepareAdminPasskeyLogin(pool, Number(admin.id), req.headers.origin);
      if (!verification) return res.status(403).json({ message: 'No authorized passkey is available. Open the registered Admin Login address or use admin recovery.' });
      return res.json({ webauthnRequired: true, ...verification });
    }
    const token = await passwordVerifiedFlow(pool, Number(admin.id));
    if (admin.enforced) return res.json({ webauthnRequired: true, token });

    if (allowFixtureAdmin()) {
      createAuthSession(res, Number(admin.id), 'admin', Number(admin.auth_version));
      return res.json({ fixtureSession: true });
    }
    res.json({ bootstrapRequired: true, token });
  } catch {
    console.error('Admin sign-in unavailable.');
    res.status(503).json({ message: "Admin login failed. Check MySQL and admin schema." });
  }
});

app.post("/api/admin/logout", requireAdmin, (req, res) => revokeSession(req, res));

app.get("/api/admin/session", requireAdmin, async (req: AuthRequest, res) => {
  if (!pool || !req.auth) return res.status(503).json({ message: "Database is required for admin session." });
  const [rows] = await pool.execute<RowDataPacket[]>(
    "SELECT id, full_name, username, email, phone, role, created_at FROM users WHERE id = ? LIMIT 1",
    [req.auth.sub]
  );
  res.json({ admin: rows[0] ? adminPublicUser(rows[0]) : null });
});

app.patch('/api/admin/users/:id/status', requireAdmin, async (req: AuthRequest, res) => {
  if (!pool) return res.status(503).json({ message: 'Database unavailable.' });
  if (!isTrustedJsonRequest(req)) return res.status(403).json({ message: 'Untrusted request origin.' });
  const id = Number(req.params.id);
  const status = req.body?.status;
  if (!Number.isSafeInteger(id) || id <= 0 || !['ACTIVE', 'SUSPENDED'].includes(status)) return res.status(400).json({ message: 'Invalid owner or status.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<RowDataPacket[]>('SELECT account_status FROM users WHERE id = ? AND role = ? FOR UPDATE', [id, 'farmer']);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ message: 'Farmer not found.' }); }
    const previous = String(rows[0].account_status);
    const permitted: Record<string, string[]> = { PENDING: ['ACTIVE'], ACTIVE: ['SUSPENDED'], SUSPENDED: ['ACTIVE'], REJECTED: ['ACTIVE'] };
    if (!permitted[previous]?.includes(status)) { await connection.rollback(); return res.status(409).json({ message: 'Account status changed. Refresh and try again.' }); }
    if (status === 'ACTIVE' && !await assignedFishpen(connection, id, true, shared)) { await connection.rollback(); return res.status(409).json({ message: 'Assign a valid fishpen before reactivating this owner.' }); }
    await connection.execute('UPDATE users SET account_status = ?, auth_version = auth_version + 1 WHERE id = ?', [status, id]);
    await connection.execute('INSERT INTO admin_audit_logs (admin_id, action, details) VALUES (?, ?, ?)', [req.auth!.sub, 'farmer_status_changed', JSON.stringify({ userId: id, previous, status })]);
    await connection.commit();
    res.json({ ok: true });
  } catch { await connection.rollback(); res.status(503).json({ message: 'Unable to update account.' }); }
  finally { connection.release(); }
});

app.get("/api/admin/users", requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ message: "Database is required." });
  try {
    const [rows] = await pool.query<RowDataPacket[]>(`SELECT u.id, u.full_name, u.username, u.email, u.phone, u.role, u.account_status, u.created_at,
      p.name AS fishpen_name, ${sharedRegistry ? 'h.id' : 'd.id'} AS device_id FROM users u
      LEFT JOIN owner_fishpen_assignments a ON a.owner_user_id = u.id
      LEFT JOIN sms_fishpens p ON p.id = a.fishpen_id AND p.owner_user_id = u.id
      ${sharedRegistry ? `LEFT JOIN hardware_assignments m ON m.active_fishpen_id = p.id AND m.owner_user_id = u.id
      LEFT JOIN registered_hardware h ON h.id = m.hardware_id` : 'LEFT JOIN sensor_devices d ON d.id = p.device_id AND d.owner_user_id = u.id AND d.is_active = 1'}
      ORDER BY u.created_at DESC, u.id DESC`);
    res.set('Cache-Control', 'no-store').json({ users: rows.map(row => ({ ...adminPublicUser(row), fishpenName: row.fishpen_name, deviceId: row.device_id })) });
  } catch { res.status(503).json({ message: 'Could not load accounts.' }); }
});

app.get("/api/admin/logs", requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const mode = req.query.mode === 'manual' || req.query.mode === 'sensor' ? req.query.mode : null;
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT wr.id, wr.user_id, wr.input_mode, wr.recorded_at, wr.ph, wr.temperature, wr.turbidity,
       wr.dissolved_oxygen, wr.best_fish, wr.best_score, wr.confidence, wr.status, u.full_name, u.phone
     FROM water_readings wr
     LEFT JOIN users u ON u.id = wr.user_id
     ${mode ? 'WHERE wr.input_mode = ?' : ''}
     ORDER BY wr.recorded_at DESC, wr.id DESC
     LIMIT 250`, mode ? [mode] : []
  );
  res.json({ logs: rows });
});

app.get("/api/admin/alerts", requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT a.*, u.full_name, u.phone
     FROM alerts a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE NOT (LOWER(a.alert_type) LIKE '%ammonia%' OR LOWER(a.message) REGEXP 'ammonia|nh3')
     ORDER BY a.sent_at DESC
     LIMIT 250`
  );
  res.json({ alerts: rows });
});

app.get('/api/admin/planning-sms', requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ message: 'Database is required.' });
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT s.id, s.owner_user_id, s.kind, s.status, s.error_message,
    s.created_at, u.full_name, u.phone FROM planning_sms_log s
    LEFT JOIN users u ON u.id = s.owner_user_id ORDER BY s.id DESC LIMIT 250`);
  res.json({ logs: rows });
});

app.get("/api/admin/audit-logs", requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT aal.*, u.full_name, u.username
     FROM admin_audit_logs aal
     LEFT JOIN users u ON u.id = aal.admin_id
     ORDER BY aal.created_at DESC
     LIMIT 250`
  );
  res.json({ auditLogs: rows });
});

const getTurbidityProposal: express.RequestHandler = async (_req, res) => {
  if (!pool) return res.status(503).json({ message: 'Database is required.' });
  try { res.json({ rule: await loadTurbidityProposal(pool) }); }
  catch { res.status(503).json({ message: 'Could not load the turbidity proposal.' }); }
};
app.get('/api/turbidity-alert-rule', getTurbidityProposal); // Owner-access middleware applies above.
app.get('/api/admin/turbidity-alert-rule', requireAdmin, getTurbidityProposal);
app.patch('/api/admin/turbidity-alert-rule', requireAdmin, async (req: AuthRequest, res) => {
  if (!isTrustedJsonRequest(req)) return res.status(403).json({ message: 'Untrusted request origin.' });
  if (!pool) return res.status(503).json({ message: 'Database is required.' });
  const thresholds = parseTurbidityThresholds(req.body);
  if (!thresholds || Object.keys(req.body).some(key => key !== 'warningFrom' && key !== 'criticalAbove')) {
    return res.status(400).json({ message: 'Enter two increasing NTU thresholds above zero, up to 1000, with at most two decimals.' });
  }
  try {
    const rule = await saveTurbidityProposal(pool, thresholds);
    await logAdminAction(req, 'turbidity_proposal_update', `Warning above ${rule.warningFrom} NTU; Critical above ${rule.criticalAbove} NTU; approval pending`);
    res.json({ rule });
  } catch { res.status(503).json({ message: 'Could not save the turbidity proposal.' }); }
});

app.get("/api/admin/thresholds", requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ message: "Database is required." });
  res.json(await loadFishCatalog(pool));
});

app.patch("/api/admin/thresholds/:id", requireAdmin, async (req: AuthRequest, res) => {
  if (!pool) return res.status(503).json({ message: "Database is required." });
  const update = req.body as FishThresholdUpdate;
  const allowed = [
    "optimal_ph_min",
    "optimal_ph_max",
    "optimal_temp_min",
    "optimal_temp_max",
    "optimal_do_min",
    "optimal_do_max",
    "optimal_turb_min",
    "optimal_turb_max"
  ] as const;
  const fields = allowed.filter((key) => update[key] !== undefined);
  if (!fields.length) return res.status(400).json({ message: "No threshold values provided." });
  const values: SqlValue[] = [...fields.map((field) => Number(update[field])), Number(req.params.id)];
  await pool.execute(
    `UPDATE fish_species SET ${fields.map((field) => `${field} = ?`).join(", ")} WHERE id = ?`,
    values
  );
  await logAdminAction(req, "threshold_update", `Updated fish_species id ${req.params.id}: ${fields.join(", ")}`);
  res.json({ saved: true });
});

app.post('/api/admin/settings/pin', requireAdmin, (_req, res) => res.status(410).json({ message: 'Use the authorized operator recovery procedure.' }));
app.delete(['/api/admin/logs', '/api/admin/factory-reset'], requireAdmin,
  (_req, res) => res.status(410).json({ message: 'This destructive operation has been retired.' }));

app.get("/api/fish-species", async (_req, res) => {
  if (!pool) return res.json({ demo: true, fish: [] });
  res.json(await loadFishCatalog(pool));
});

app.get("/api/admin/stats", requireAdmin, async (_req, res) => {
  if (!pool) {
    return res.json({ demo: true, users: 0, readings: 0, alerts: 0, correctiveActions: 0 });
  }

  const [[users], [readings], [alerts], [actions], [criticalToday], [smsToday]] = await Promise.all([
    pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM users"),
    pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM water_readings"),
    pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM alerts"),
    pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM corrective_action_log"),
    pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM water_readings WHERE status = 'Critical' AND DATE(recorded_at) = CURDATE()"),
    pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM alerts WHERE sms_sent = 1 AND DATE(sent_at) = CURDATE()")
  ]);

  res.json({
    users: users[0]?.total ?? 0,
    readings: readings[0]?.total ?? 0,
    alerts: alerts[0]?.total ?? 0,
    correctiveActions: actions[0]?.total ?? 0,
    criticalToday: criticalToday[0]?.total ?? 0,
    smsToday: smsToday[0]?.total ?? 0
  });
});

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(new Error('API request failed.'));
  const type = (error as { type?: string } | null)?.type;
  if (type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON request.' });
  if (type === 'entity.too.large') return res.status(413).json({ message: 'Request body is too large.' });
  if (type === 'encoding.unsupported' || type === 'charset.unsupported') return res.status(415).json({ message: 'Unsupported request encoding.' });
  console.error('API request failed.');
  res.status(500).json({ message: 'Unable to complete the request.' });
});

async function sendDueHarvestReminders() {
  if (!pool || !isSmsConfigured()) return;
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT b.id, b.owner_user_id, b.species, b.fishpen_name, b.target_harvest_date, u.phone,
            DATEDIFF(b.target_harvest_date, DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)) AS days_left
     FROM harvest_batches b INNER JOIN users u ON u.id = b.owner_user_id
     WHERE b.reminder_sms = 1 AND b.actual_harvest_date IS NULL
       AND (DATEDIFF(b.target_harvest_date, DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)) IN (7, 1, 0)
         OR b.target_harvest_date < DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR))
     ORDER BY b.target_harvest_date, b.id`
  );
  for (const row of rows) {
    const day = Number(row.days_left) < 0 ? -1 : Number(row.days_left);
    if (await hasSentWaterAlertToday(Number(row.owner_user_id))) continue;
    const [quota] = await pool.query<RowDataPacket[]>('SELECT id FROM planning_sms_log WHERE owner_user_id = ? AND send_day = ?', [row.owner_user_id, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })]);
    if (quota.length) continue;
    const [claim] = await pool.execute<ResultSetHeader>(
      `INSERT IGNORE INTO harvest_reminder_log (batch_id, reminder_day, target_date, sms_status)
       VALUES (?, ?, ?, 'failed')`, [row.id, day, row.target_harvest_date]);
    if (!claim.affectedRows) continue;
    const message = harvestReminderSms(row.species, row.fishpen_name ?? null, day);
    const result = await sendDailySms(pool, Number(row.owner_user_id), String(row.phone), message, 'harvest');
    if (result.ok) await pool.execute("UPDATE harvest_reminder_log SET sms_status = 'sent' WHERE batch_id = ? AND reminder_day = ? AND target_date = ?", [row.id, day, row.target_harvest_date]);
    else console.warn(`Harvest SMS failed for batch ${row.id}: ${result.message}`);
  }
}

if (pool) {
  await verifyStartupSchema(pool);
} else if (process.env.NODE_ENV === 'production') {
  throw new Error('PondSense startup blocked: configure the MySQL connection before starting production.');
}

void sendDueHarvestReminders().catch((error) => console.error("Harvest reminder check failed:", error));

const onListening = () => {
  console.log(`PondSense API running on http://localhost:${port}`);
};
if (process.env.NODE_ENV === 'test' && process.env.PONDSENSE_LOCAL_BENCH === '1') app.listen(port, '127.0.0.1', onListening);
else app.listen(port, onListening);
setInterval(() => void sendDueHarvestReminders().catch((error) => console.error("Harvest reminder check failed:", error)), 60 * 60 * 1000);
setInterval(() => void flushWaterSms(), 5000).unref();
setInterval(() => void flushDemoSms(), 5000).unref();
