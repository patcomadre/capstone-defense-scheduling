// Loads made-up sample data: 20 users per role, 20+ rooms, groups,
// availability windows and defenses. Safe to run again.
//   npm run seed            -> only seeds an empty database
//   npm run seed -- --reset -> wipes all tables first, then seeds
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';
import { createDefense } from '../services/scheduling.service.js';

const RESET = process.argv.includes('--reset');
const PER_ROLE = 20;

// Test-only passwords (documented in README). Never reuse them for real accounts.
export const SAMPLE_PASSWORDS = {
  admin: 'Admin12345!',
  coordinator: 'Coord12345!',
  panelist: 'Panel12345!',
  student: 'Student12345!'
};

const FIRST = ['Andrea', 'Benjie', 'Carmela', 'Dindo', 'Elaine', 'Ferdie', 'Gina', 'Hector', 'Irene', 'Jomar',
  'Katrina', 'Leandro', 'Maricel', 'Nestor', 'Odessa', 'Paolo', 'Queenie', 'Rodel', 'Sheila', 'Tristan',
  'Ursula', 'Vince', 'Wilma', 'Xander', 'Yvette', 'Zaldy'];
const LAST = ['Abalos', 'Bautista', 'Castillo', 'Dizon', 'Estrada', 'Fajardo', 'Garcia', 'Hernandez', 'Ilagan',
  'Jimenez', 'Lacson', 'Manalo', 'Navarro', 'Ocampo', 'Pascual', 'Quiambao', 'Ramos', 'Santos', 'Tolentino',
  'Uy', 'Villanueva', 'Yap', 'Zamora'];
const TITLE_PARTS = [
  ['Barangay', 'Campus', 'Clinic', 'Library', 'Fisheries', 'Tricycle', 'Dormitory', 'Cooperative', 'Farm', 'Canteen',
    'Evacuation', 'Thesis', 'Alumni', 'Parish'],
  ['Inventory', 'Queue', 'Attendance', 'Reservation', 'Monitoring', 'Records', 'Payment', 'Tracking', 'Advisory',
    'Ticketing'],
  ['System', 'Portal', 'Mobile App', 'Dashboard', 'Web Platform']
];
const ROOMS = ['CL-101', 'CL-102', 'CL-103', 'CL-201', 'CL-202', 'CL-203', 'IT-301', 'IT-302', 'IT-303', 'IT-304',
  'AVR-1', 'AVR-2', 'Library Conf A', 'Library Conf B', 'Dean Conf Room', 'ENG-105', 'ENG-106', 'SCI-210',
  'SCI-211', 'Research Hub'];

// Weekdays of 11-15 and 18-22 January 2027 (no PH public holidays).
const DAYS = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15',
  '2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22'];
const SLOTS = [['08:00', '10:00'], ['10:00', '12:00'], ['13:00', '15:00'], ['15:00', '17:00']];

const personName = i => `${FIRST[i % FIRST.length]} ${LAST[(i * 7 + 3) % LAST.length]}`;
const slug = text => text.toLowerCase().replace(/[^a-z]+/g, '.');

async function insertUsers(role, offset) {
  const hash = await bcrypt.hash(SAMPLE_PASSWORDS[role], 12);
  const users = [];
  for (let i = 0; i < PER_ROLE; i++) {
    const name = personName(i + offset);
    const email = `${slug(name)}.${role}${i + 1}@defense.test`;
    const result = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name RETURNING id, full_name, email`,
      [name, email, hash, role]
    );
    users.push(result.rows[0]);
  }
  return users;
}

async function main() {
  const schema = await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8');
  await pool.query(schema);

  if (RESET) {
    await pool.query(`TRUNCATE defense_panelists, defenses, panelist_availability,
      student_groups, rooms, users RESTART IDENTITY CASCADE`);
    console.log('Existing data removed (--reset).');
  } else {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM defenses');
    if (rows[0].n > 0) {
      console.log('Database already has defenses. Run "npm run seed -- --reset" to start over.');
      return;
    }
  }

  const admins = await insertUsers('admin', 0);
  const coordinators = await insertUsers('coordinator', 5);
  const panelists = await insertUsers('panelist', 11);
  const students = await insertUsers('student', 17);

  for (const [i, name] of ROOMS.entries()) {
    await pool.query(
      `INSERT INTO rooms (name, location, capacity) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING`,
      [name, `${name.split('-')[0]} Building, Floor ${(i % 3) + 1}`, 20 + (i % 5) * 10]
    );
  }
  const rooms = (await pool.query('SELECT id FROM rooms ORDER BY id')).rows;

  const groups = [];
  for (let i = 0; i < 24; i++) {
    const title = `${TITLE_PARTS[0][i % 14]} ${TITLE_PARTS[1][(i * 3) % 10]} ${TITLE_PARTS[2][i % 5]}`;
    const members = [0, 1, 2].map(k => personName(i * 3 + k + 40)).join(', ');
    const result = await pool.query(
      `INSERT INTO student_groups (group_name, project_title, adviser, student_names)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [`BSIT 4${String.fromCharCode(65 + (i % 3))} - Group ${i + 1}`, title, `Prof. ${personName(i + 60)}`, members]
    );
    groups.push(result.rows[0]);
  }

  // Availability: each panelist teaches on some days (no entry = busy), and
  // some are only free in the morning. This is what conflict checking reads.
  let availabilityCount = 0;
  for (const [p, panelist] of panelists.entries()) {
    for (const [d, day] of DAYS.entries()) {
      if ((p + d) % 4 === 0) continue; // has classes that day
      const windows = p % 5 === 0 ? [['08:00', '12:00']] : [['08:00', '12:00'], ['13:00', '17:00']];
      for (const [start, end] of windows) {
        await pool.query(
          `INSERT INTO panelist_availability (panelist_id, available_date, start_time, end_time)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [panelist.id, day, start, end]
        );
        availabilityCount++;
      }
    }
  }

  // Defenses go through the real scheduling service, so every sample record
  // passes the same availability, room and holiday checks as the app.
  const coordinator = coordinators[0];
  let created = 0;
  for (let i = 0; i < 22; i++) {
    const day = DAYS[Math.floor(i / 4) % DAYS.length];
    const [start, end] = SLOTS[i % SLOTS.length];
    const defense = await createDefense({
      group_id: groups[i].id,
      room_id: rooms[i % rooms.length].id,
      defense_date: day,
      start_time: start,
      end_time: end,
      notes: i % 2 ? 'Final defense' : 'Proposal defense'
    }, coordinator.id);
    created++;
    // Publish most schedules; keep a few as drafts and one completed.
    const status = i < 16 ? 'published' : i === 21 ? 'completed' : 'draft';
    await pool.query('UPDATE defenses SET status = $1 WHERE id = $2', [status, defense.id]);
  }

  console.table({
    admin: admins.length,
    coordinator: coordinators.length,
    panelist: panelists.length,
    student: students.length,
    rooms: rooms.length,
    student_groups: groups.length,
    panelist_availability: availabilityCount,
    defenses: created
  });
  console.log('Sample logins (test only):');
  console.log(`  admin       ${admins[0].email} / ${SAMPLE_PASSWORDS.admin}`);
  console.log(`  coordinator ${coordinators[0].email} / ${SAMPLE_PASSWORDS.coordinator}`);
  console.log(`  panelist    ${panelists[1].email} / ${SAMPLE_PASSWORDS.panelist}`);
  console.log(`  student     ${students[0].email} / ${SAMPLE_PASSWORDS.student}`);
}

try {
  await main();
} catch (error) {
  console.error('Seed failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
