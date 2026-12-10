import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const LOG_DIR = path.resolve('logs');
const LOG_FILE = path.join(LOG_DIR, 'app.log');

// Other modules emit 'request' and 'error' events; the listeners below
// write them to logs/app.log without blocking the request.
export const logEvents = new EventEmitter();

function writeLine(line) {
  // Node.js callback API: fs.mkdir and fs.appendFile report back through a callback.
  fs.mkdir(LOG_DIR, { recursive: true }, mkdirError => {
    if (mkdirError) return console.error('Could not create log folder:', mkdirError.message);
    fs.appendFile(LOG_FILE, line + '\n', appendError => {
      if (appendError) console.error('Could not write log:', appendError.message);
    });
  });
}

logEvents.on('request', entry => {
  writeLine(`${entry.time} ${entry.id} ${entry.method} ${entry.url} ${entry.status} ${entry.ms}ms`);
});

logEvents.on('error', entry => {
  writeLine(`${new Date().toISOString()} ERROR ${entry.method} ${entry.url} ${entry.message}`);
});

// Custom middleware: gives each request an id and logs it when the response finishes.
export function requestLogger(req, res, next) {
  if (process.env.NODE_ENV === 'test') return next();
  const started = Date.now();
  req.id = randomUUID();
  res.on('finish', () => {
    logEvents.emit('request', {
      time: new Date().toISOString(),
      id: req.id,
      method: req.method,
      url: req.originalUrl,
      status: res.statusCode,
      ms: Date.now() - started
    });
  });
  next();
}
