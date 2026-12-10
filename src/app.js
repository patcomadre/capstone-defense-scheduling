import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './routes/auth.routes.js';
import apiRoutes from './routes/api.routes.js';
import { requestLogger } from './middleware/logger.js';
import { apiNotFound, errorHandler } from './middleware/error-handler.js';

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '../public');

// Third-party middleware
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
// Built-in middleware
app.use(express.json({ limit: '100kb' }));
// Custom middleware
app.use(requestLogger);

app.use(express.static(publicDir));
app.get('/architecture', (req, res) => res.sendFile(path.join(__dirname, '../docs/architecture.html')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'Capstone Defense Scheduling System', time: new Date().toISOString() });
});
app.use('/api/auth', authRoutes);
app.use('/api', apiRoutes);
app.use('/api', apiNotFound);

// Error-handling middleware (always last)
app.use(errorHandler);

export default app;
