CREATE TABLE IF NOT EXISTS users (
 id SERIAL PRIMARY KEY,
 full_name VARCHAR(120) NOT NULL,
 email VARCHAR(160) UNIQUE NOT NULL,
 password_hash TEXT NOT NULL,
 role VARCHAR(20) NOT NULL CHECK (role IN ('admin','coordinator','panelist','student')),
 created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS rooms (
 id SERIAL PRIMARY KEY,
 name VARCHAR(80) UNIQUE NOT NULL,
 location VARCHAR(160),
 capacity INTEGER NOT NULL DEFAULT 30 CHECK (capacity > 0),
 is_active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS student_groups (
 id SERIAL PRIMARY KEY,
 group_name VARCHAR(100) NOT NULL,
 project_title VARCHAR(250) NOT NULL,
 adviser VARCHAR(120),
 student_names TEXT,
 created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS panelist_availability (
 id SERIAL PRIMARY KEY,
 panelist_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 available_date DATE NOT NULL,
 start_time TIME NOT NULL,
 end_time TIME NOT NULL,
 CHECK (end_time > start_time),
 UNIQUE(panelist_id, available_date, start_time, end_time)
);
CREATE TABLE IF NOT EXISTS defenses (
 id SERIAL PRIMARY KEY,
 group_id INTEGER NOT NULL REFERENCES student_groups(id) ON DELETE CASCADE,
 room_id INTEGER NOT NULL REFERENCES rooms(id),
 defense_date DATE NOT NULL,
 start_time TIME NOT NULL,
 end_time TIME NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','completed','cancelled')),
 notes TEXT,
 created_by INTEGER REFERENCES users(id),
 created_at TIMESTAMPTZ DEFAULT NOW(),
 CHECK (end_time > start_time)
);
CREATE TABLE IF NOT EXISTS defense_panelists (
 defense_id INTEGER NOT NULL REFERENCES defenses(id) ON DELETE CASCADE,
 panelist_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY(defense_id, panelist_id)
);
CREATE INDEX IF NOT EXISTS idx_defenses_date ON defenses(defense_date);
CREATE INDEX IF NOT EXISTS idx_availability_panelist_date ON panelist_availability(panelist_id, available_date);
