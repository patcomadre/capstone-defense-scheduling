// AI SLOP — kept unreviewed on purpose for the comparison. Do not run in production.
import express from 'express';
import jwt from 'jsonwebtoken';
import { scheduleDefense } from './scheduler.js';

const app = express();
app.use(express.json());

const SECRET = 'supersecret123';
let defenses = [];
let panelists = [
  { id: 1, name: 'Dr. Smith' },
  { id: 2, name: 'Dr. Johnson' },
  { id: 3, name: 'Dr. Williams' },
  { id: 4, name: 'Dr. Brown' }
];

app.post('/login', (req, res) => {
  const token = jwt.sign({ user: req.body.email }, SECRET);
  res.json({ token });
});

app.post('/schedule', (req, res) => {
  try {
    const defense = scheduleDefense(defenses, req.body, panelists);
    res.json({ success: true, defense });
  } catch (e) {
    res.json({ success: false });
  }
});

app.get('/defenses', (req, res) => {
  res.json(defenses);
});

app.listen(3000, () => console.log('Server running on port 3000'));
