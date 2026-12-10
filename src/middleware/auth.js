import jwt from 'jsonwebtoken';

export const ADMIN_ROLES = ['admin', 'coordinator'];

// Custom middleware: reads "Authorization: Bearer <token>" and sets req.user.
export function authenticate(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Authentication required.' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token. Please sign in again.' });
  }
}

// Role check: authorize('admin', 'coordinator')
export function authorize(...roles) {
  return (req, res, next) => roles.includes(String(req.user?.role).toLowerCase())
    ? next()
    : res.status(403).json({ error: 'You do not have permission to perform this action.' });
}
