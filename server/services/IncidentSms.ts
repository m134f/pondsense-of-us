import type { Pool } from 'mysql2/promise';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { isWaterParameter, type Measurements, type Parameter } from '../../src/lib/recommendations';
import { assignedFishpen } from './OwnerFishpen';
import { isSmsConfigured, sendSms } from '../sms';
import { incidentRecipients, waterSmsPolicy } from './FishpenSms';
import { advanceIncident, chooseNotification, sensorSnapshot, ROLLING_DAY_MS, SNAPSHOT_MAX_AGE_MS, type IncidentState } from './IncidentPolicy';
import { criticalWaterSms, type IncidentNotificationKind } from './SmsTemplates';
import { configuredSmsDemo, defenseSmsProvider, demoSmsTables, smsDemoIsActive, type SmsDemo } from './DefenseSms';

const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace('T', ' ');
const liveTables = { state: 'sms_critical_state', incidents: 'sms_critical_incidents', notifications: 'sms_critical_notifications' };
const parseJson = <T>(value: unknown, fallback: T): T => {
  try { return typeof value === 'string' ? JSON.parse(value) as T : value as T ?? fallback; }
  catch { return fallback; }
};
const asMs = (value: unknown) => value ? Date.parse(String(value)) : null;

type IncidentInput = { owner: number; deviceId: number; fishpenId?: number; assignmentId?: string; sourceId: number; sourceKind: 'telemetry' | 'sensor-full'; measurements: Measurements };

export function queueIncidentSms(db: Pool, input: IncidentInput, now = Date.now()) {
  if (!waterSmsPolicy().reviewed) return Promise.resolve();
  return queueIncident(db, input, now, null);
}

export function queueDemoIncidentSms(db: Pool, input: IncidentInput, now = Date.now()) {
  const demo = configuredSmsDemo();
  if (!demo || !smsDemoIsActive(demo, now) || waterSmsPolicy().reviewed || !input.assignmentId ||
    input.sourceKind !== 'telemetry' || input.deviceId !== demo.deviceId || input.fishpenId !== demo.fishpenId) return Promise.resolve();
  return queueIncident(db, input, now, demo);
}

async function queueIncident(db: Pool, input: IncidentInput, now: number, demo: SmsDemo | null) {
  const { state, incidents, notifications } = demo ? demoSmsTables : liveTables;
  const snapshot = sensorSnapshot(input.measurements, now);
  if (demo && snapshot && (snapshot.at < demo.startsAt || snapshot.at >= demo.endsAt)) return;
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const assignment = await assignedFishpen(connection, input.owner, true, !!input.assignmentId);
    if (!assignment || assignment.deviceId !== input.deviceId || (input.assignmentId &&
        (!('assignmentId' in assignment) || assignment.assignmentId !== input.assignmentId || assignment.id !== input.fishpenId))) {
      await connection.rollback(); return;
    }
    const [pens] = await connection.query<RowDataPacket[]>(`SELECT p.*, u.phone AS owner_phone FROM sms_fishpens p JOIN users u ON u.id = p.owner_user_id
      WHERE p.id = ? AND p.owner_user_id = ? AND u.role = 'farmer' AND u.account_status = 'ACTIVE' FOR UPDATE`, [assignment.id, input.owner]);
    const pen = pens[0];
    if (!pen) { await connection.rollback(); return; }
    await connection.execute(`INSERT IGNORE INTO ${state}
      (fishpen_id, owner_user_id, device_id, counts_json, confirmed_json, ever_critical_json, values_json)
      VALUES (?, ?, ?, '{}', '[]', '[]', '{}')`, [pen.id, input.owner, input.deviceId]);
    const [states] = await connection.query<RowDataPacket[]>(`SELECT *, DATE_FORMAT(last_sampled_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS sampled_iso,
      DATE_FORMAT(recovery_started_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS recovery_iso FROM ${state} WHERE fishpen_id = ? FOR UPDATE`, [pen.id]);
    const row = states[0];
    if (Number(row.device_id) !== input.deviceId || (row.assignment_id ?? null) !== (input.assignmentId ?? null) ||
      (demo && row.sampled_iso && Date.parse(row.sampled_iso) < demo.startsAt)) {
      if (row.incident_id) await connection.execute(`UPDATE ${incidents} SET status = 'ended', resolved_at = UTC_TIMESTAMP(3) WHERE id = ?`, [row.incident_id]);
      await connection.execute(`UPDATE ${notifications} SET status = 'cancelled', provider_response = ? WHERE incident_id = ? AND status = 'pending'`,
        [demo ? 'Monitoring assignment or demo window changed.' : 'Monitoring device changed.', row.incident_id || 0]);
      row.incident_id = null;
      row.sampled_iso = null;
      row.counts_json = '{}'; row.confirmed_json = '[]'; row.ever_critical_json = '[]'; row.recovery_iso = null;
    }
    if (!snapshot) {
      await connection.execute(`UPDATE ${state} SET device_id = ?, assignment_id = ?, incident_id = ?, last_sampled_at = ?, counts_json = '{}',
        confirmed_json = ?, ever_critical_json = ?, recovery_started_at = NULL WHERE fishpen_id = ?`,
        [input.deviceId, input.assignmentId ?? null, row.incident_id ?? null, row.sampled_iso ? sqlTime(Date.parse(row.sampled_iso)) : null, row.confirmed_json, row.ever_critical_json, pen.id]);
      await connection.commit(); return;
    }
    const historicalKeys = parseJson<unknown[]>(row.ever_critical_json, []);
    const activeKeys = historicalKeys.filter(isWaterParameter);
    const retiredIncident = Boolean(row.incident_id && historicalKeys.length && !activeKeys.length);
    const previous: IncidentState = {
      lastAt: asMs(row.sampled_iso),
      counts: parseJson(row.counts_json, {}),
      confirmed: parseJson<unknown[]>(row.confirmed_json, []).filter(isWaterParameter),
      everCritical: activeKeys,
      recoverySince: asMs(row.recovery_iso)
    };
    const result = advanceIncident(previous, snapshot);
    if (!result) { await connection.rollback(); return; }
    let incidentId: number | null = row.incident_id ? Number(row.incident_id) : null;
    if (retiredIncident) {
      await connection.execute(`UPDATE ${incidents} SET status = 'ended', resolved_at = UTC_TIMESTAMP(3) WHERE id = ?`, [incidentId]);
      await connection.execute(`UPDATE ${notifications} SET status = 'cancelled', provider_response = 'Monitoring parameter retired.' WHERE incident_id = ? AND status = 'pending'`, [incidentId]);
      incidentId = null;
    }
    if (result.resolved && incidentId) {
      await connection.execute(`UPDATE ${incidents} SET status = 'resolved', resolved_at = ? WHERE id = ?`, [sqlTime(snapshot.at), incidentId]);
      await connection.execute(`UPDATE ${notifications} SET status = 'cancelled', provider_response = 'Incident resolved.' WHERE incident_id = ? AND status = 'pending'`, [incidentId]);
      incidentId = null;
      result.state.counts = {}; result.state.confirmed = []; result.state.everCritical = []; result.state.recoverySince = null;
    } else if (!incidentId && result.state.confirmed.length) {
      const [created] = await connection.execute<ResultSetHeader>(`INSERT INTO ${incidents} (fishpen_id, owner_user_id, device_id, opened_at) VALUES (?, ?, ?, ?)`, [pen.id, input.owner, input.deviceId, sqlTime(snapshot.at)]);
      incidentId = created.insertId;
    }
    await connection.execute(`UPDATE ${state} SET owner_user_id = ?, device_id = ?, assignment_id = ?, incident_id = ?, last_sampled_at = ?,
      counts_json = ?, confirmed_json = ?, ever_critical_json = ?, values_json = ?, recovery_started_at = ? WHERE fishpen_id = ?`,
      [input.owner, input.deviceId, input.assignmentId ?? null, incidentId, sqlTime(snapshot.at), JSON.stringify(result.state.counts), JSON.stringify(result.state.confirmed),
        JSON.stringify(result.state.everCritical), JSON.stringify(snapshot.values), result.state.recoverySince === null ? null : sqlTime(result.state.recoverySince), pen.id]);
    if (!incidentId || !result.state.confirmed.length) { await connection.commit(); return; }
    const keys = result.state.confirmed;
    const message = (kind: IncidentNotificationKind) => demo
      ? `TEST ALERT - ${criticalWaterSms(kind, 'Demo', keys, snapshot.values, snapshot.at)}`.slice(0, 480)
      : criticalWaterSms(kind, pen.name, keys, snapshot.values, snapshot.at);
    const recipients = demo ? [{ type: 'demo', phone: demo.phone }] : incidentRecipients(pen as Parameters<typeof incidentRecipients>[0]);
    for (const recipient of recipients) {
      const [prior] = await connection.query<RowDataPacket[]>(`SELECT id, kind, critical_keys, status,
        DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS created_iso FROM ${notifications}
        WHERE incident_id = ? AND recipient_phone = ? ORDER BY id`, [incidentId, recipient.phone]);
      const pending = prior.find(item => item.status === 'pending');
      if (pending) {
        await connection.execute(`UPDATE ${notifications} SET critical_keys = ?, source_kind = ?, source_id = ?, measured_at = ?, message = ?
          WHERE id = ? AND status = 'pending'`, [keys.join(','), input.sourceKind, input.sourceId, sqlTime(snapshot.at),
          message(pending.kind as IncidentNotificationKind), pending.id]);
        continue;
      }
      const [budgetRows] = await connection.query<RowDataPacket[]>(`SELECT kind, status,
        DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS created_iso FROM ${notifications}
        WHERE recipient_phone = ? AND created_at > ? AND status <> 'cancelled'`, [recipient.phone, sqlTime(now - ROLLING_DAY_MS)]);
      const history = budgetRows.map(item => ({ kind: String(item.kind), at: Date.parse(item.created_iso), status: String(item.status) }));
      const announced = new Set(prior.filter(item => item.status !== 'cancelled').flatMap(item => String(item.critical_keys).split(',').filter(Boolean)));
      const kind = !prior.some(item => item.kind === 'initial' && item.status !== 'cancelled') ? 'initial'
        : keys.some(key => !announced.has(key)) ? 'update' : 'reminder';
      if (!chooseNotification(kind, history, now)) continue;
      await connection.execute(`INSERT IGNORE INTO ${notifications}
        (incident_id, fishpen_id, owner_user_id, device_id, fishpen_name, recipient_type, recipient_phone,
         kind, critical_keys, source_kind, source_id, measured_at, message, assignment_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [incidentId, pen.id, input.owner, input.deviceId, demo ? 'Demo' : pen.name, recipient.type, recipient.phone, kind, keys.join(','),
          input.sourceKind, input.sourceId, sqlTime(snapshot.at), message(kind), input.assignmentId ?? null]);
    }
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}

export function drainIncidentSms(db: Pool, sender = sendSms, configured = isSmsConfigured(), shared = false) {
  return drainIncidentQueue(db, sender, configured && waterSmsPolicy().reviewed, shared);
}

export function drainDemoIncidentSms(db: Pool, provider = defenseSmsProvider()) {
  const demo = configuredSmsDemo();
  if (!demo || !smsDemoIsActive(demo) || waterSmsPolicy().reviewed) return Promise.resolve();
  return drainIncidentQueue(db, sendSms, Boolean(process.env.IPROG_SMS_API_TOKEN?.trim()), true, { demo, provider });
}

type SendResult = Awaited<ReturnType<typeof sendSms>> & { cancelled?: boolean };

async function sendDemoJob(db: Pool, job: RowDataPacket, demo: SmsDemo, provider: ReturnType<typeof defenseSmsProvider>): Promise<SendResult> {
  const token = process.env.IPROG_SMS_API_TOKEN?.trim();
  if (!token) return { configured: false, ok: false, message: 'iProgSMS is not configured.' };
  const balance = await provider.credits(token);
  if (balance === null || balance < 1) {
    return { configured: true, ok: false, message: balance === null ? 'iProgSMS connectivity or balance could not be verified.' : 'Insufficient iProgSMS credits.' };
  }
  const current = configuredSmsDemo();
  const assignment = await assignedFishpen(db, Number(job.owner_user_id), false, true);
  if (!current || !smsDemoIsActive(current) || waterSmsPolicy().reviewed || current.phone !== demo.phone ||
    current.deviceId !== demo.deviceId || current.fishpenId !== demo.fishpenId ||
    current.startsAt !== demo.startsAt || current.endsAt !== demo.endsAt ||
    !(Date.now() - Date.parse(job.measured_iso) <= SNAPSHOT_MAX_AGE_MS) ||
    !assignment || assignment.id !== demo.fishpenId || assignment.deviceId !== demo.deviceId ||
    !('assignmentId' in assignment) || assignment.assignmentId !== job.assignment_id) {
    return { configured: true, ok: false, cancelled: true, message: 'Demo scope, assignment, or sample freshness changed before sending.' };
  }
  const result = await provider.send(token, demo.phone, job.message, process.env.IPROG_SMS_PROVIDER);
  return {
    configured: true, ok: result === 'accepted', uncertain: result === 'unknown',
    message: result === 'accepted' ? 'iProgSMS accepted the demo SMS; handset delivery is not confirmed.'
      : result === 'rejected' ? 'iProgSMS rejected the demo SMS.' : 'iProgSMS submission was not confirmed. No automatic retry.'
  };
}

async function drainIncidentQueue(db: Pool, sender: typeof sendSms, configured: boolean, shared: boolean,
  mode?: { demo: SmsDemo; provider: ReturnType<typeof defenseSmsProvider> }) {
  const { state, notifications } = mode ? demoSmsTables : liveTables;
  await db.execute(`UPDATE ${notifications} SET status = 'cancelled', provider_response = 'Snapshot expired before submission.'
    WHERE status = 'pending' AND measured_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 30 SECOND)`);
  await db.execute(`UPDATE ${notifications} SET status = 'unknown', provider_response = 'Worker interrupted; delivery unknown. No automatic retry.'
    WHERE status = 'sending' AND attempted_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 2 MINUTE)`);
  if (!configured) return;
  for (let index = 0; index < 10; index++) {
    const connection = await db.getConnection();
    let job: RowDataPacket | undefined;
    try {
      await connection.beginTransaction();
      const [rows] = await connection.query<RowDataPacket[]>(`SELECT n.*, DATE_FORMAT(n.measured_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS measured_iso
        FROM ${notifications} n WHERE n.status = 'pending' ORDER BY n.id LIMIT 1 FOR UPDATE`);
      job = rows[0];
      if (!job) { await connection.commit(); break; }
      const [pens] = shared ? await connection.query<RowDataPacket[]>(`SELECT p.*, u.phone AS owner_phone FROM hardware_assignments m
        JOIN registered_hardware h ON h.id = m.hardware_id
        JOIN sensor_devices d ON d.id = h.credential_device_id AND d.is_active = 1
        JOIN sms_fishpens p ON p.id = m.fishpen_id AND p.owner_user_id = m.owner_user_id
        JOIN users u ON u.id = m.owner_user_id AND u.role = 'farmer' AND u.account_status = 'ACTIVE'
        JOIN owner_fishpen_assignments a ON a.owner_user_id = u.id AND a.fishpen_id = p.id
        WHERE m.id = ? AND m.ended_at IS NULL AND p.id = ? AND p.owner_user_id = ? AND d.id = ?`,
        [job.assignment_id, job.fishpen_id, job.owner_user_id, job.device_id]) : await connection.query<RowDataPacket[]>(`SELECT p.*, u.phone AS owner_phone FROM sms_fishpens p
        JOIN users u ON u.id = p.owner_user_id JOIN owner_fishpen_assignments a ON a.fishpen_id = p.id AND a.owner_user_id = u.id
        JOIN sensor_devices d ON d.id = p.device_id AND d.owner_user_id = u.id AND d.is_active = 1
        WHERE p.id = ? AND p.owner_user_id = ? AND p.device_id = ? AND u.role = 'farmer' AND u.account_status = 'ACTIVE'`, [job.fishpen_id, job.owner_user_id, job.device_id]);
      const [states] = await connection.query<RowDataPacket[]>(`SELECT incident_id, confirmed_json, assignment_id,
        DATE_FORMAT(last_sampled_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS sampled_iso FROM ${state} WHERE fishpen_id = ?`, [job.fishpen_id]);
      const current = parseJson<Parameter[]>(states[0]?.confirmed_json, []);
      const permitted = pens[0] && (mode ? smsDemoIsActive(mode.demo) && job.recipient_type === 'demo' &&
        job.recipient_phone === mode.demo.phone && Number(job.device_id) === mode.demo.deviceId &&
        Number(job.fishpen_id) === mode.demo.fishpenId && Date.parse(job.measured_iso) >= mode.demo.startsAt &&
        Date.parse(job.measured_iso) < mode.demo.endsAt && String(job.message).startsWith('TEST ALERT - ')
        : incidentRecipients(pens[0] as Parameters<typeof incidentRecipients>[0]).some(r => r.phone === job!.recipient_phone && r.type === job!.recipient_type));
      const jobKeys = String(job.critical_keys).split(',').filter(Boolean);
      const currentKeys = jobKeys.length > 0 && jobKeys.every(isWaterParameter) && jobKeys.sort().join(',') === [...current].sort().join(',');
      const fresh = Date.now() - Date.parse(job.measured_iso) <= SNAPSHOT_MAX_AGE_MS &&
        states[0]?.sampled_iso && Date.now() - Date.parse(states[0].sampled_iso) <= SNAPSHOT_MAX_AGE_MS;
      const status = permitted && Number(states[0]?.incident_id) === Number(job.incident_id) &&
        (!shared || states[0]?.assignment_id === job.assignment_id) && currentKeys && fresh ? 'sending' : 'cancelled';
      await connection.execute(`UPDATE ${notifications} SET status = ?, attempted_at = UTC_TIMESTAMP(3), provider_response = ? WHERE id = ?`,
        [status, status === 'cancelled' ? 'Stale, changed, resolved, reassigned, or recipient disabled before send.' : null, job.id]);
      await connection.commit();
      if (status !== 'sending') job = undefined;
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
    if (!job) continue;
    let result: SendResult;
    try { result = mode ? await sendDemoJob(db, job, mode.demo, mode.provider) : await sender(job.recipient_phone, job.message, { singleAttempt: true }); }
    catch { result = { configured: true, ok: false, uncertain: true, message: 'Provider request interrupted.' }; }
    await db.execute(`UPDATE ${notifications} SET status = ?, provider_response = ?, provider_message_id = ?, provider = ? WHERE id = ?`,
      [result.ok ? 'accepted' : result.cancelled ? 'cancelled' : result.uncertain ? 'unknown' : 'failed', result.message.slice(0, 500), result.messageId || null, result.provider || null, job.id]);
  }
}
