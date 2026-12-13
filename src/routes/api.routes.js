import { Router } from 'express';
import { body, param, query as queryParam } from 'express-validator';
import { query } from '../config/db.js';
import { authenticate, authorize, ADMIN_ROLES } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notFound, badRequest, AppError } from '../utils/errors.js';
import { isValidTime, timeToMinutes } from '../utils/conflicts.js';
import {
  createDefense,
  updateDefense,
  deleteDefense,
  setDefensePanel,
  findEligiblePanelists,
  PANEL_SIZE
} from '../services/scheduling.service.js';
import { getPhHolidays } from '../services/holidays.service.js';
import { buildIcs } from '../services/ics.service.js';
import { sendScheduleEmail } from '../services/email.service.js';
import { buildSchedulePdf } from '../services/pdf.service.js';

const router = Router();
router.use(authenticate);

const adminOnly = authorize(...ADMIN_ROLES);
const isAdminRole = role => ADMIN_ROLES.includes(String(role).toLowerCase());

// Reusable validation rules
const idParam = param('id').isInt({ min: 1 }).withMessage('ID must be a positive whole number.').toInt();
const timeField = name => body(name)
  .custom(isValidTime).withMessage(`${name.replace('_', ' ')} must use the HH:MM format.`);
const endAfterStart = body('end_time').custom((end, { req }) => {
  if (isValidTime(req.body.start_time) && isValidTime(end) &&
    timeToMinutes(end) <= timeToMinutes(req.body.start_time)) {
    throw new Error('End time must be later than start time.');
  }
  return true;
});
const dateField = name => body(name).isDate({ format: 'YYYY-MM-DD', strictMode: true })
  .withMessage(`${name.replace('_', ' ')} must be a valid date (YYYY-MM-DD).`);

const roomRules = [
  body('name').trim().notEmpty().withMessage('Room name is required.').isLength({ max: 80 }),
  body('location').optional({ checkFalsy: true }).trim().isLength({ max: 160 }),
  body('capacity').isInt({ min: 1, max: 1000 }).withMessage('Capacity must be a whole number from 1 to 1000.').toInt()
];
const groupRules = [
  body('group_name').trim().notEmpty().withMessage('Group name is required.').isLength({ max: 100 }),
  body('project_title').trim().notEmpty().withMessage('Project title is required.').isLength({ max: 250 }),
  body('adviser').optional({ checkFalsy: true }).trim().isLength({ max: 120 }),
  body('student_names').optional({ checkFalsy: true }).trim()
];
const defenseRules = [
  body('group_id').isInt({ min: 1 }).withMessage('Choose a student group.').toInt(),
  body('room_id').isInt({ min: 1 }).withMessage('Choose a room.').toInt(),
  dateField('defense_date'),
  timeField('start_time'),
  timeField('end_time'),
  endAfterStart,
  body('notes').optional({ checkFalsy: true }).trim().isLength({ max: 1000 }),
  body('panelist_ids').optional().isArray().withMessage('panelist_ids must be a list of panelist IDs.'),
  body('panelist_ids.*').optional().isInt({ min: 1 }).toInt()
];

// Shared SELECT that returns a defense with its group, room and panelists.
const DEFENSE_SELECT = `
  SELECT d.*, sg.group_name, sg.project_title, r.name AS room_name,
         COALESCE(json_agg(json_build_object('id', u.id, 'name', u.full_name))
                  FILTER (WHERE u.id IS NOT NULL), '[]') AS panelists
    FROM defenses d
    JOIN student_groups sg ON sg.id = d.group_id
    JOIN rooms r ON r.id = d.room_id
    LEFT JOIN defense_panelists dp ON dp.defense_id = d.id
    LEFT JOIN users u ON u.id = dp.panelist_id`;
const DEFENSE_GROUP = 'GROUP BY d.id, sg.group_name, sg.project_title, r.name';

async function publishedScheduleFor(panelistId) {
  const result = await query(
    `${DEFENSE_SELECT}
      WHERE d.status = 'published'
        AND EXISTS (SELECT 1 FROM defense_panelists mine
                     WHERE mine.defense_id = d.id AND mine.panelist_id = $1)
      ${DEFENSE_GROUP}
      ORDER BY d.defense_date, d.start_time`,
    [panelistId]
  );
  return result.rows;
}

// ========== OVERVIEW ==========
router.get('/overview', adminOnly, async (req, res, next) => {
  try {
    const result = await query(`
      SELECT
        (SELECT COUNT(*) FROM student_groups)::int AS groups,
        (SELECT COUNT(*) FROM users WHERE role = 'panelist')::int AS panelists,
        (SELECT COUNT(*) FROM rooms WHERE is_active = TRUE)::int AS rooms,
        (SELECT COUNT(*) FROM defenses WHERE status <> 'cancelled')::int AS defenses,
        (SELECT COUNT(*) FROM defenses WHERE status = 'draft')::int AS drafts,
        (SELECT COUNT(*) FROM defenses WHERE status = 'published')::int AS published`);
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

// ========== HOLIDAYS (external API: Nager.Date) ==========
router.get('/holidays', [queryParam('year').optional().isInt({ min: 2000, max: 2100 }).withMessage('Year must be between 2000 and 2100.')],
  validate, async (req, res) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    try {
      res.json({ year, holidays: await getPhHolidays(year) });
    } catch (error) {
      // Friendly message, never a crash: the rest of the system keeps working.
      res.status(503).json({ error: error.message });
    }
  });

// ========== ROOMS ==========
router.get('/rooms', async (req, res, next) => {
  try {
    const result = await query('SELECT * FROM rooms WHERE is_active = TRUE ORDER BY name');
    res.json(result.rows);
  } catch (error) { next(error); }
});

router.get('/rooms/:id', idParam, validate, async (req, res, next) => {
  try {
    const result = await query('SELECT * FROM rooms WHERE id = $1', [req.params.id]);
    if (!result.rowCount) throw notFound('Room not found.');
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

router.post('/rooms', adminOnly, roomRules, validate, async (req, res, next) => {
  try {
    const { name, location = '', capacity } = req.body;
    const result = await query(
      'INSERT INTO rooms(name, location, capacity) VALUES($1, $2, $3) RETURNING *',
      [name, location, capacity]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) { next(error); }
});

router.put('/rooms/:id', adminOnly, idParam, roomRules, validate, updateRoom);
router.patch('/rooms/:id', adminOnly, idParam, roomRules, validate, updateRoom);
async function updateRoom(req, res, next) {
  try {
    const { name, location = '', capacity } = req.body;
    const result = await query(
      'UPDATE rooms SET name = $1, location = $2, capacity = $3 WHERE id = $4 RETURNING *',
      [name, location, capacity, req.params.id]
    );
    if (!result.rowCount) throw notFound('Room not found.');
    res.json(result.rows[0]);
  } catch (error) { next(error); }
}

router.delete('/rooms/:id', adminOnly, idParam, validate, async (req, res, next) => {
  try {
    const used = await query('SELECT 1 FROM defenses WHERE room_id = $1 LIMIT 1', [req.params.id]);
    if (used.rowCount) {
      return res.status(409).json({
        error: 'This room is used by a defense schedule. Update or delete that schedule first.'
      });
    }
    const result = await query('DELETE FROM rooms WHERE id = $1 RETURNING id', [req.params.id]);
    if (!result.rowCount) throw notFound('Room not found.');
    res.json({ message: 'Room deleted successfully.' });
  } catch (error) { next(error); }
});

// ========== STUDENT GROUPS ==========
router.get('/groups', async (req, res, next) => {
  try {
    const result = await query('SELECT * FROM student_groups ORDER BY id');
    res.json(result.rows);
  } catch (error) { next(error); }
});

router.get('/groups/:id', idParam, validate, async (req, res, next) => {
  try {
    const result = await query('SELECT * FROM student_groups WHERE id = $1', [req.params.id]);
    if (!result.rowCount) throw notFound('Student group not found.');
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

router.post('/groups', adminOnly, groupRules, validate, async (req, res, next) => {
  try {
    const { group_name, project_title, adviser = '', student_names = '' } = req.body;
    const result = await query(
      `INSERT INTO student_groups (group_name, project_title, adviser, student_names)
       VALUES($1, $2, $3, $4) RETURNING *`,
      [group_name, project_title, adviser, student_names]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) { next(error); }
});

router.put('/groups/:id', adminOnly, idParam, groupRules, validate, updateGroup);
router.patch('/groups/:id', adminOnly, idParam, groupRules, validate, updateGroup);
async function updateGroup(req, res, next) {
  try {
    const { group_name, project_title, adviser = '', student_names = '' } = req.body;
    const result = await query(
      `UPDATE student_groups SET group_name = $1, project_title = $2, adviser = $3, student_names = $4
        WHERE id = $5 RETURNING *`,
      [group_name, project_title, adviser, student_names, req.params.id]
    );
    if (!result.rowCount) throw notFound('Student group not found.');
    res.json(result.rows[0]);
  } catch (error) { next(error); }
}

router.delete('/groups/:id', adminOnly, idParam, validate, async (req, res, next) => {
  try {
    const used = await query('SELECT 1 FROM defenses WHERE group_id = $1 LIMIT 1', [req.params.id]);
    if (used.rowCount) {
      return res.status(409).json({
        error: 'This student group has a defense schedule. Update or delete that schedule first.'
      });
    }
    const result = await query('DELETE FROM student_groups WHERE id = $1 RETURNING id', [req.params.id]);
    if (!result.rowCount) throw notFound('Student group not found.');
    res.json({ message: 'Student group deleted successfully.' });
  } catch (error) { next(error); }
});

// ========== PANELISTS ==========
router.get('/panelists', adminOnly, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT u.id, u.full_name, u.email,
              (SELECT COUNT(*) FROM panelist_availability pa WHERE pa.panelist_id = u.id)::int AS availability_count,
              (SELECT COUNT(*) FROM defense_panelists dp WHERE dp.panelist_id = u.id)::int AS defense_count,
              (SELECT COUNT(*) FROM defense_panelists dp JOIN defenses d ON d.id = dp.defense_id
                WHERE dp.panelist_id = u.id AND d.status = 'published')::int AS published_count,
              (SELECT COUNT(*) FROM defense_panelists dp JOIN defenses d ON d.id = dp.defense_id
                WHERE dp.panelist_id = u.id AND d.status = 'draft')::int AS draft_count
         FROM users u WHERE u.role = 'panelist' ORDER BY u.full_name`);
    res.json(result.rows);
  } catch (error) { next(error); }
});

// Printable schedule of one panelist (coordinator view).
router.get('/panelists/:id/schedule', adminOnly, idParam, validate, async (req, res, next) => {
  try {
    const panelist = await query(
      "SELECT id, full_name, email FROM users WHERE id = $1 AND role = 'panelist'", [req.params.id]
    );
    if (!panelist.rowCount) throw notFound('Panelist not found.');
    res.json({ panelist: panelist.rows[0], defenses: await publishedScheduleFor(req.params.id) });
  } catch (error) { next(error); }
});

// Same printable schedule as a PDF download (coordinator view).
router.get('/panelists/:id/schedule.pdf', adminOnly, idParam, validate, async (req, res, next) => {
  try {
    const panelist = await query(
      "SELECT id, full_name FROM users WHERE id = $1 AND role = 'panelist'", [req.params.id]
    );
    if (!panelist.rowCount) throw notFound('Panelist not found.');
    const pdf = await buildSchedulePdf(panelist.rows[0].full_name, await publishedScheduleFor(req.params.id));
    res.type('application/pdf').attachment('defense-schedule.pdf').send(pdf);
  } catch (error) { next(error); }
});

// Panelists free for a slot (availability covers it and no other defense).
router.get('/panelist-suggestions', adminOnly, [
  queryParam('defense_date').isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('A valid defense date is required.'),
  queryParam('start_time').custom(isValidTime).withMessage('A valid start time is required.'),
  queryParam('end_time').custom(isValidTime).withMessage('A valid end time is required.'),
  queryParam('exclude_id').optional().isInt({ min: 1 }).toInt()
], validate, async (req, res, next) => {
  try {
    const { defense_date, start_time, end_time, exclude_id = null } = req.query;
    if (timeToMinutes(end_time) <= timeToMinutes(start_time)) {
      throw badRequest('End time must be later than start time.');
    }
    const rows = await findEligiblePanelists({ query }, { defense_date, start_time, end_time }, exclude_id);
    res.json({ panel_size: PANEL_SIZE, panelists: rows });
  } catch (error) { next(error); }
});

// ========== PANELIST AVAILABILITY ==========
router.get('/availability', async (req, res, next) => {
  try {
    let result;
    if (req.user.role === 'panelist') {
      result = await query(
        `SELECT * FROM panelist_availability WHERE panelist_id = $1
          ORDER BY available_date, start_time`, [req.user.id]);
    } else if (isAdminRole(req.user.role)) {
      result = await query(
        `SELECT pa.*, u.full_name FROM panelist_availability pa
           JOIN users u ON u.id = pa.panelist_id
          ORDER BY pa.available_date, pa.start_time, u.full_name`);
    } else {
      return res.status(403).json({ error: 'You are not allowed to view availability.' });
    }
    res.json(result.rows);
  } catch (error) { next(error); }
});

router.post('/availability', [
  dateField('available_date'),
  timeField('start_time'),
  timeField('end_time'),
  endAfterStart,
  body('panelist_id').optional({ checkFalsy: true }).isInt({ min: 1 }).toInt()
], validate, async (req, res, next) => {
  try {
    const { available_date, start_time, end_time } = req.body;
    const role = String(req.user.role).toLowerCase();
    let panelistId;
    if (role === 'panelist') panelistId = req.user.id;
    else if (isAdminRole(role)) panelistId = req.body.panelist_id;
    else return res.status(403).json({ error: 'You are not allowed to add availability.' });

    if (!panelistId) throw badRequest('Choose a panelist.');
    const panelist = await query("SELECT id FROM users WHERE id = $1 AND role = 'panelist'", [panelistId]);
    if (!panelist.rowCount) throw notFound('Panelist not found.');

    const overlap = await query(
      `SELECT id FROM panelist_availability
        WHERE panelist_id = $1 AND available_date = $2
          AND start_time < $4::time AND end_time > $3::time`,
      [panelistId, available_date, start_time, end_time]);
    if (overlap.rowCount) {
      return res.status(409).json({ error: 'This overlaps an availability window already saved for that day.' });
    }

    const result = await query(
      `INSERT INTO panelist_availability (panelist_id, available_date, start_time, end_time)
       VALUES($1, $2, $3, $4) RETURNING *`,
      [panelistId, available_date, start_time, end_time]);
    res.status(201).json(result.rows[0]);
  } catch (error) { next(error); }
});

router.delete('/availability/:id', idParam, validate, async (req, res, next) => {
  try {
    const role = String(req.user.role).toLowerCase();
    let result;
    if (role === 'panelist') {
      result = await query(
        'DELETE FROM panelist_availability WHERE id = $1 AND panelist_id = $2 RETURNING id',
        [req.params.id, req.user.id]);
    } else if (isAdminRole(role)) {
      result = await query('DELETE FROM panelist_availability WHERE id = $1 RETURNING id', [req.params.id]);
    } else {
      return res.status(403).json({ error: 'You are not allowed to delete availability.' });
    }
    if (!result.rowCount) throw notFound('Availability record not found.');
    res.json({ message: 'Availability deleted successfully.' });
  } catch (error) { next(error); }
});

// ========== DEFENSE SCHEDULES ==========
router.get('/defenses', async (req, res, next) => {
  try {
    // Students and panelists only see published schedules here.
    const where = isAdminRole(req.user.role) ? '' : "WHERE d.status = 'published'";
    const result = await query(`${DEFENSE_SELECT} ${where} ${DEFENSE_GROUP}
      ORDER BY d.defense_date DESC, d.start_time`);
    res.json(result.rows);
  } catch (error) { next(error); }
});

router.get('/defenses/:id', idParam, validate, async (req, res, next) => {
  try {
    const result = await query(`${DEFENSE_SELECT} WHERE d.id = $1 ${DEFENSE_GROUP}`, [req.params.id]);
    const defense = result.rows[0];
    if (!defense || (defense.status !== 'published' && !isAdminRole(req.user.role))) {
      throw notFound('Defense schedule not found.');
    }
    res.json(defense);
  } catch (error) { next(error); }
});

router.post('/defenses', adminOnly, defenseRules, validate, async (req, res, next) => {
  try {
    res.status(201).json(await createDefense(req.body, req.user.id));
  } catch (error) { next(error); }
});

router.put('/defenses/:id', adminOnly, idParam, defenseRules, validate, editDefense);
router.patch('/defenses/:id', adminOnly, idParam, defenseRules, validate, editDefense);
async function editDefense(req, res, next) {
  try {
    res.json(await updateDefense(req.params.id, req.body));
  } catch (error) { next(error); }
}

router.delete('/defenses/:id', adminOnly, idParam, validate, async (req, res, next) => {
  try {
    res.json(await deleteDefense(req.params.id));
  } catch (error) { next(error); }
});

router.patch('/defenses/:id/panelists', adminOnly, idParam,
  body('panelist_ids').isArray({ min: 1 }).withMessage('Select at least one panelist.'),
  body('panelist_ids.*').isInt({ min: 1 }).withMessage('Invalid panelist ID.').toInt(),
  validate, async (req, res, next) => {
    try {
      res.json(await setDefensePanel(req.params.id, req.body.panelist_ids));
    } catch (error) { next(error); }
  });

router.patch('/defenses/:id/publish', adminOnly, idParam, validate, async (req, res, next) => {
  try {
    const result = await query(
      `UPDATE defenses SET status = 'published' WHERE id = $1 AND status = 'draft' RETURNING *`,
      [req.params.id]);
    if (!result.rowCount) throw notFound('Draft schedule not found.');
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

router.patch('/defenses/:id/status', adminOnly, idParam,
  body('status').isIn(['draft', 'published', 'completed', 'cancelled']).withMessage('Invalid status.'),
  validate, async (req, res, next) => {
    try {
      const result = await query('UPDATE defenses SET status = $1 WHERE id = $2 RETURNING *',
        [req.body.status, req.params.id]);
      if (!result.rowCount) throw notFound('Defense schedule not found.');
      res.json(result.rows[0]);
    } catch (error) { next(error); }
  });

// ========== MY SCHEDULE ==========
async function mySchedule(user) {
  if (user.role === 'panelist') return publishedScheduleFor(user.id);
  const result = await query(`${DEFENSE_SELECT} WHERE d.status = 'published' ${DEFENSE_GROUP}
    ORDER BY d.defense_date, d.start_time`);
  return result.rows;
}

router.get('/my-schedule', async (req, res, next) => {
  try {
    res.json(await mySchedule(req.user));
  } catch (error) { next(error); }
});

// Calendar file (.ics) of the signed-in user's published schedule.
router.get('/my-schedule.ics', async (req, res, next) => {
  try {
    const ics = buildIcs(await mySchedule(req.user), `Defense schedule - ${req.user.name}`);
    res.type('text/calendar').attachment('defense-schedule.ics').send(ics);
  } catch (error) { next(error); }
});

// Printable schedule of the signed-in user as a PDF download.
router.get('/my-schedule.pdf', async (req, res, next) => {
  try {
    const pdf = await buildSchedulePdf(req.user.name, await mySchedule(req.user));
    res.type('application/pdf').attachment('defense-schedule.pdf').send(pdf);
  } catch (error) { next(error); }
});

// Emails the signed-in user's published schedule (PDF and .ics attached)
// to the address on their account. One email per user per minute.
const EMAIL_COOLDOWN_MS = 60 * 1000;
const lastEmailAt = new Map();

router.post('/my-schedule/email', async (req, res, next) => {
  try {
    const wait = (lastEmailAt.get(req.user.id) || 0) + EMAIL_COOLDOWN_MS - Date.now();
    if (wait > 0) {
      throw new AppError(429, `Your schedule was just emailed. Try again in ${Math.ceil(wait / 1000)} seconds.`);
    }
    const account = await query('SELECT full_name, email FROM users WHERE id = $1', [req.user.id]);
    if (!account.rowCount) throw notFound('Your account was not found.');
    const { full_name: name, email } = account.rows[0];

    const defenses = await mySchedule(req.user);
    const ics = buildIcs(defenses, `Defense schedule - ${name}`);
    const pdf = await buildSchedulePdf(name, defenses);
    const sent = await sendScheduleEmail({ to: email, name, defenses, ics, pdf });
    lastEmailAt.set(req.user.id, Date.now());
    res.json({ message: `Schedule sent to ${email}.`, to: email, defenses: defenses.length, id: sent.id });
  } catch (error) { next(error); }
});

export default router;
