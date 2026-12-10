import { db } from '../config/db.js';
import { validateTimeRange, pickPanelists } from '../utils/conflicts.js';
import { AppError, badRequest, notFound, conflict } from '../utils/errors.js';
import { findHoliday } from './holidays.service.js';

export const PANEL_SIZE = Number(process.env.PANEL_SIZE) || 3;

function checkTimes(start, end) {
  try {
    validateTimeRange(start, end);
  } catch (error) {
    throw badRequest(error.message);
  }
}

// Panelists who (1) submitted availability that covers the whole slot and
// (2) have no other non-cancelled defense overlapping it. `load` = defenses
// they already have that day, used to spread the work fairly.
export async function findEligiblePanelists(client, { defense_date, start_time, end_time }, excludeDefenseId = null) {
  const result = await client.query(
    `SELECT u.id, u.full_name, u.email,
            (SELECT COUNT(*) FROM defenses d2
               JOIN defense_panelists dp2 ON dp2.defense_id = d2.id
              WHERE dp2.panelist_id = u.id AND d2.defense_date = $1
                AND d2.status <> 'cancelled'
                AND ($4::int IS NULL OR d2.id <> $4))::int AS load
       FROM users u
      WHERE u.role = 'panelist'
        AND EXISTS (
          SELECT 1 FROM panelist_availability pa
           WHERE pa.panelist_id = u.id
             AND pa.available_date = $1
             AND pa.start_time <= $2::time
             AND pa.end_time >= $3::time)
        AND NOT EXISTS (
          SELECT 1 FROM defenses d
            JOIN defense_panelists dp ON dp.defense_id = d.id
           WHERE dp.panelist_id = u.id
             AND d.defense_date = $1
             AND d.status <> 'cancelled'
             AND ($4::int IS NULL OR d.id <> $4)
             AND d.start_time < $3::time
             AND d.end_time > $2::time)
      ORDER BY u.full_name`,
    [defense_date, start_time, end_time, excludeDefenseId]
  );
  return result.rows;
}

async function checkRoom(client, roomId, { defense_date, start_time, end_time }, excludeDefenseId = null) {
  const room = await client.query('SELECT id, is_active FROM rooms WHERE id = $1', [roomId]);
  if (!room.rowCount || !room.rows[0].is_active) throw notFound('Room not found or inactive.');

  const result = await client.query(
    `SELECT id FROM defenses
      WHERE room_id = $1 AND defense_date = $2 AND status <> 'cancelled'
        AND ($5::int IS NULL OR id <> $5)
        AND start_time < $4::time AND end_time > $3::time
      FOR UPDATE`,
    [roomId, defense_date, start_time, end_time, excludeDefenseId]
  );
  if (result.rowCount) throw conflict('Room is already booked during this time.');
}

async function checkGroup(client, groupId, { defense_date, start_time, end_time }, excludeDefenseId = null) {
  const group = await client.query('SELECT id FROM student_groups WHERE id = $1', [groupId]);
  if (!group.rowCount) throw notFound('Student group not found.');
  const existing = await client.query(
    `SELECT id FROM defenses
      WHERE group_id = $1 AND defense_date = $2 AND status <> 'cancelled'
        AND ($5::int IS NULL OR id <> $5)
        AND start_time < $4::time AND end_time > $3::time`,
    [groupId, defense_date, start_time, end_time, excludeDefenseId]
  );
  if (existing.rowCount) throw conflict('This student group already has a defense at this time.');
}

async function checkHoliday(defenseDate) {
  const holiday = await findHoliday(defenseDate);
  if (holiday && !holiday.unavailable) {
    throw conflict(`${String(defenseDate).slice(0, 10)} is a public holiday (${holiday.name}). Choose another date.`);
  }
  return holiday?.unavailable
    ? 'Holiday check was skipped because the holiday service is unavailable.'
    : null;
}

// Choose the panel: use the coordinator's picks if given (each must be
// eligible), otherwise auto-pick PANEL_SIZE panelists.
function choosePanel(eligible, requestedIds) {
  if (Array.isArray(requestedIds) && requestedIds.length) {
    const ids = requestedIds.map(Number);
    if (new Set(ids).size !== ids.length) throw badRequest('Duplicate panelists selected.');
    const eligibleIds = new Set(eligible.map(p => p.id));
    const blocked = ids.filter(id => !eligibleIds.has(id));
    if (blocked.length) {
      throw conflict(`Panelist(s) ${blocked.join(', ')} are not available for this slot (no availability or another defense).`);
    }
    return ids;
  }
  try {
    return pickPanelists(eligible, PANEL_SIZE);
  } catch (error) {
    throw conflict(error.message);
  }
}

async function withTransaction(work) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function savePanel(client, defenseId, panelistIds) {
  await client.query('DELETE FROM defense_panelists WHERE defense_id = $1', [defenseId]);
  for (const panelistId of panelistIds) {
    await client.query(
      'INSERT INTO defense_panelists (defense_id, panelist_id) VALUES ($1, $2)',
      [defenseId, panelistId]
    );
  }
}

export async function createDefense(data, createdBy) {
  const { group_id, room_id, defense_date, start_time, end_time, notes = '', panelist_ids } = data;
  checkTimes(start_time, end_time);
  const warning = await checkHoliday(defense_date);

  return withTransaction(async client => {
    await checkGroup(client, group_id, data);
    await checkRoom(client, room_id, data);
    const eligible = await findEligiblePanelists(client, data);
    const panel = choosePanel(eligible, panelist_ids);

    const defense = await client.query(
      `INSERT INTO defenses (group_id, room_id, defense_date, start_time, end_time, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [group_id, room_id, defense_date, start_time, end_time, notes, createdBy]
    );
    await savePanel(client, defense.rows[0].id, panel);

    const names = eligible.filter(p => panel.includes(p.id)).map(p => p.full_name);
    return { ...defense.rows[0], assigned_panelists: panel, assigned_panelist_names: names, warning };
  });
}

export async function updateDefense(defenseId, data) {
  const { group_id, room_id, defense_date, start_time, end_time, notes = '', panelist_ids } = data;
  checkTimes(start_time, end_time);
  const warning = await checkHoliday(defense_date);

  return withTransaction(async client => {
    const existing = await client.query('SELECT id FROM defenses WHERE id = $1 FOR UPDATE', [defenseId]);
    if (!existing.rowCount) throw notFound('Defense schedule not found.');

    await checkGroup(client, group_id, data, defenseId);
    await checkRoom(client, room_id, data, defenseId);
    // Keep the current panelists when they are still eligible for the new slot.
    const current = await client.query('SELECT panelist_id FROM defense_panelists WHERE defense_id = $1', [defenseId]);
    const currentIds = new Set(current.rows.map(row => row.panelist_id));
    const eligible = (await findEligiblePanelists(client, data, defenseId))
      .map(p => (currentIds.has(p.id) ? { ...p, load: -1 } : p));
    const panel = choosePanel(eligible, panelist_ids);

    const updated = await client.query(
      `UPDATE defenses SET group_id = $1, room_id = $2, defense_date = $3,
              start_time = $4, end_time = $5, notes = $6
        WHERE id = $7 RETURNING *`,
      [group_id, room_id, defense_date, start_time, end_time, notes, defenseId]
    );
    await savePanel(client, defenseId, panel);
    return { ...updated.rows[0], assigned_panelists: panel, warning };
  });
}

// Coordinator swaps the panel of a draft defense by hand.
export async function setDefensePanel(defenseId, panelistIds) {
  if (!Array.isArray(panelistIds) || !panelistIds.length) {
    throw badRequest('Select at least one panelist.');
  }
  return withTransaction(async client => {
    const found = await client.query('SELECT * FROM defenses WHERE id = $1 FOR UPDATE', [defenseId]);
    if (!found.rowCount) throw notFound('Defense schedule not found.');
    const defense = found.rows[0];
    if (defense.status !== 'draft') {
      throw conflict('Manual panelist changes are only allowed for draft schedules.');
    }
    const eligible = await findEligiblePanelists(client, defense, defenseId);
    const panel = choosePanel(eligible, panelistIds);
    await savePanel(client, defenseId, panel);
    return { message: 'Panelists updated successfully.', panelist_ids: panel };
  });
}

export async function deleteDefense(defenseId) {
  const result = await db.query('DELETE FROM defenses WHERE id = $1 RETURNING id', [defenseId]);
  if (!result.rowCount) throw notFound('Defense schedule not found.');
  return { message: 'Defense schedule deleted successfully.' };
}

export { AppError };
