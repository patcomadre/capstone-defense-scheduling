import dotenv from 'dotenv';import bcrypt from 'bcryptjs';import {pool} from './db.js';dotenv.config();
const [name,email,password]=process.argv.slice(2);
if(!name||!email||!password||password.length<8){console.error('Usage: node src/config/seed-admin.js "Admin Name" admin@example.com "Password123"');process.exit(1)}
try{const hash=await bcrypt.hash(password,12);await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES($1,$2,$3,'admin') ON CONFLICT(email) DO NOTHING",[name,email,hash]);console.log('Administrator account created (or email already exists).')}catch(e){console.error(e.message);process.exitCode=1}finally{await pool.end()}
