import { Router } from 'express';
import { body } from 'express-validator';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../config/db.js';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();

function signToken(user) {
  return jwt.sign(
    { id: user.id, name: user.full_name, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '1d' }
  );
}

// Public sign-up: panelists and students only. Admin/coordinator accounts
// come from the seed script or seed-admin.js.
router.post('/register', [
  body('full_name').trim().notEmpty().withMessage('Full name is required.').isLength({ max: 120 }),
  body('email').trim().isEmail().withMessage('Enter a valid email address.').normalizeEmail({ gmail_remove_dots: false }),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters.')
    .matches(/[A-Za-z]/).withMessage('Password must contain a letter.')
    .matches(/\d/).withMessage('Password must contain a number.'),
  body('role').isIn(['panelist', 'student']).withMessage('Role must be panelist or student.')
], validate, async (req, res, next) => {
  try {
    const { full_name, email, password, role } = req.body;
    const hash = await bcrypt.hash(password, 12);
    const result = await query(
      `INSERT INTO users(full_name, email, password_hash, role) VALUES($1, $2, $3, $4)
       RETURNING id, full_name, email, role`,
      [full_name, email, hash, role]
    );
    const user = result.rows[0];
    res.status(201).json({ token: signToken(user), user });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Email is already registered.' });
    next(error);
  }
});

router.post('/login', [
  body('email').trim().isEmail().withMessage('Enter a valid email address.'),
  body('password').notEmpty().withMessage('Password is required.')
], validate, async (req, res, next) => {
  try {
    const result = await query('SELECT * FROM users WHERE email = $1', [req.body.email.toLowerCase()]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(req.body.password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    res.json({
      token: signToken(user),
      user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role }
    });
  } catch (error) { next(error); }
});

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

export default router;
