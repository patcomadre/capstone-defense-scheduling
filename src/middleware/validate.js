import { validationResult } from 'express-validator';

// Runs after express-validator rules; answers 400 with the first message.
export function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const list = errors.array();
    return res.status(400).json({
      error: list[0].msg,
      fields: list.map(item => ({ field: item.path, message: item.msg }))
    });
  }
  next();
}
