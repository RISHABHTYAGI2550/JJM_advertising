import dotenv from 'dotenv';
dotenv.config();

import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import path from 'path';
import { screenRepo } from './db/repositories/screenRepository';
import { commandService } from './services/commandService';
import { healthMonitor } from './services/healthMonitor';
import { Logger } from './services/logger';
import { pairingService } from './services/pairingService';


import screensRouter from './routes/screens.routes';
import departmentsRouter from './routes/departments.routes';
import floorsRouter from './routes/floors.routes';
import mediaRouter from './routes/media.routes';
import campaignsRouter from './routes/campaigns.routes';
import playlistsRouter from './routes/playlists.routes';
import displayRouter from './routes/display.routes';
import auditRouter from './routes/audit.routes';
import emergencyRouter from './routes/emergency.routes';
import settingsRouter from './routes/settings.routes';
import { settingsRepo, verifySecretScrypt } from './db/repositories/settingsRepository';
import { getSystemNow, isTestClockAllowed, setTestClockIso } from './utils/testClock';
import { resolverService } from './services/resolverService';

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || '0.0.0.0';

import { sqlite } from './db/sqlite';

// --- CORS: Allow production domains (Vercel, Render), preview branches + local dev ---
const ALLOWED_ORIGINS = [
  'https://jjm-advertising.vercel.app',
  'https://jjm-advertising.onrender.com',
  'https://jjm-admin.onrender.com',
  // Local dev origins
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
];

const CORS_ORIGIN_ENV = process.env.CORS_ORIGIN;

const isOriginAllowed = (origin: string | undefined): boolean => {
  // Allow requests with no origin (mobile TV app, curl, server-to-server, Postman)
  if (!origin) return true;
  const cleanOrigin = origin.replace(/\/+$/, '').toLowerCase();
  // If explicitly configured to allow all or match
  if (CORS_ORIGIN_ENV === '*' || cleanOrigin === CORS_ORIGIN_ENV?.toLowerCase()) return true;
  // Exact match (case insensitive)
  if (ALLOWED_ORIGINS.some((o) => o.toLowerCase() === cleanOrigin)) return true;
  // Any Vercel deployment (e.g. jjm-advertising.vercel.app or preview branches)
  if (cleanOrigin.endsWith('.vercel.app') || /^https:\/\/[a-z0-9_-]+\.vercel\.app$/.test(cleanOrigin)) return true;
  // Any Render service
  if (cleanOrigin.endsWith('.onrender.com') || /^https:\/\/[a-z0-9_-]+\.onrender\.com$/.test(cleanOrigin)) return true;
  // Localhost on any port
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(cleanOrigin)) return true;
  return false;
};

const corsOptions: cors.CorsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      Logger.warn(`[CORS] Rejected origin: ${origin}`);
      callback(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'x-admin-token',
    'X-Requested-With',
    'Accept',
    'Origin',
  ],
  exposedHeaders: ['Content-Range', 'X-Content-Range'],
  maxAge: 86400,
};

export const io = new SocketIOServer(server, {
  cors: {
    origin: (origin, callback) => {
      callback(null, isOriginAllowed(origin));
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  },
});

app.disable('x-powered-by'); // Don't leak Express version
app.use(cors(corsOptions));
// Handle preflight OPTIONS requests across all routes
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// ─── In-memory rate limiters ─────────────────────────────────────────────────
const createRateLimiter = (maxAttempts: number, windowMs: number, message: string) => {
  const attempts = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const entry = attempts.get(ip);
    if (entry && entry.resetAt > now) {
      if (entry.count >= maxAttempts) {
        return res.status(429).json({ success: false, message });
      }
      entry.count++;
    } else {
      attempts.set(ip, { count: 1, resetAt: now + windowMs });
    }
    return next();
  };
};

const pairingRateLimiter = createRateLimiter(
  10,
  60_000,
  'Too many pairing attempts. Please wait 60 seconds.'
);

const loginRateLimiter = createRateLimiter(
  10,
  15 * 60_000,
  'Too many login attempts. Please try again later.'
);

// ─── Admin token authentication middleware ──────────────────────────────────
// Active admin sessions (SQLite backed so it survives server restarts)
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const adminSessions = new Map<string, { createdAt: number }>();

export function createAdminSession(): string {
  const token = `ADM-${crypto.randomBytes(32).toString('hex')}`;
  const now = Date.now();
  adminSessions.set(token, { createdAt: now });
  try {
    sqlite.prepare('INSERT OR REPLACE INTO admin_sessions (token, created_at) VALUES (?, ?)').run(token, now);
  } catch (err: any) {
    Logger.warn(`[Auth] Failed to persist admin session to SQLite: ${err.message}`);
  }
  return token;
}

const deleteExpiredSession = (token: string) => {
  adminSessions.delete(token);
  try {
    sqlite.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
  } catch {}
};

const isValidAdminToken = (token: string): boolean => {
  if (!token) return false;
  const now = Date.now();
  const memSession = adminSessions.get(token);
  if (memSession) {
    if (now - memSession.createdAt < SESSION_TTL_MS) {
      return true;
    }
    deleteExpiredSession(token);
    return false;
  }
  try {
    const row = sqlite.prepare('SELECT token, created_at FROM admin_sessions WHERE token = ?').get(token) as
      | { token: string; created_at: number }
      | undefined;
    if (row) {
      // 24-hour expiration
      if (now - row.created_at < SESSION_TTL_MS) {
        adminSessions.set(token, { createdAt: row.created_at });
        return true;
      }
      deleteExpiredSession(token);
    }
  } catch {}
  return false;
};

const requireAdminAuth = (req: Request, res: Response, next: NextFunction) => {
  // Always let preflight OPTIONS requests pass through
  if (req.method === 'OPTIONS') {
    return next();
  }
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : (req.headers['x-admin-token'] as string);
  if (token && isValidAdminToken(token)) {
    return next();
  }
  return res.status(401).json({ success: false, message: 'Unauthorized. Admin session required.' });
};

const safeEqual = (a: string, b: string): boolean => {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
};

export function getActiveAdminEmail(): string | null {
  const stored = settingsRepo.getStoredCredentialHashes();
  return stored.email || process.env.ADMIN_EMAIL?.trim() || null;
}

export function verifyCurrentPasswordAndPin(
  password: string,
  pin: string
): { configured: boolean; valid: boolean; email: string | null } {
  const stored = settingsRepo.getStoredCredentialHashes();
  if (stored.passwordHash && stored.pinHash) {
    const email = stored.email || process.env.ADMIN_EMAIL?.trim() || null;
    const ok = verifySecretScrypt(password, stored.passwordHash) && verifySecretScrypt(pin, stored.pinHash);
    return { configured: true, valid: ok, email };
  }

  const envEmail = process.env.ADMIN_EMAIL?.trim() || null;
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const envPin = process.env.ADMIN_PIN?.trim();
  if (!envEmail || !envPass || !envPin) {
    return { configured: false, valid: false, email: null };
  }
  const ok = safeEqual(password, envPass) && safeEqual(pin, envPin);
  return { configured: true, valid: ok, email: envEmail };
}

export function invalidateOtherAdminSessions(keepToken: string): number {
  let removed = 0;
  for (const token of Array.from(adminSessions.keys())) {
    if (token !== keepToken) {
      adminSessions.delete(token);
      removed++;
    }
  }
  try {
    const res = sqlite.prepare('DELETE FROM admin_sessions WHERE token != ?').run(keepToken || '');
    removed = Math.max(removed, res.changes);
  } catch (err: any) {
    Logger.warn(`[Auth] Failed to prune other sessions from SQLite: ${err.message}`);
  }
  return removed;
}

// ─── Admin login route (server-side credential check) ──────────────────────
app.post('/api/auth/login', loginRateLimiter, (req: Request, res: Response) => {
  const stored = settingsRepo.getStoredCredentialHashes();
  const hasStoredCreds = Boolean(stored.passwordHash && stored.pinHash && stored.email);

  const ADMIN_EMAIL = hasStoredCreds ? stored.email! : process.env.ADMIN_EMAIL?.trim();
  const ADMIN_PASS = process.env.ADMIN_PASSWORD?.trim();
  const ADMIN_PIN = process.env.ADMIN_PIN?.trim();

  if (!hasStoredCreds && (!ADMIN_EMAIL || !ADMIN_PASS || !ADMIN_PIN)) {
    const missing = [
      !ADMIN_EMAIL && 'ADMIN_EMAIL',
      !ADMIN_PASS && 'ADMIN_PASSWORD',
      !ADMIN_PIN && 'ADMIN_PIN',
    ].filter(Boolean);
    Logger.error(`[Auth] Admin login failed: missing required environment variable(s): ${missing.join(', ')}`);
    return res.status(503).json({
      success: false,
      message: 'Admin authentication is not configured on the server.',
    });
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  const pin = req.body?.pin !== undefined && req.body?.pin !== null ? String(req.body.pin).trim() : '';

  if (!email || !password || !pin) {
    return res.status(400).json({ success: false, message: 'Email, password, and PIN are required.' });
  }

  const emailOk = safeEqual(email, ADMIN_EMAIL!);
  const passAndPinOk = hasStoredCreds
    ? verifySecretScrypt(password, stored.passwordHash!) && verifySecretScrypt(pin, stored.pinHash!)
    : safeEqual(password, ADMIN_PASS!) && safeEqual(pin, ADMIN_PIN!);

  if (!emailOk || !passAndPinOk) {
    return res.status(401).json({ success: false, message: 'Invalid credentials or PIN' });
  }

  const token = createAdminSession();
  return res.json({ success: true, token, email: ADMIN_EMAIL });
});

// ─── Admin logout ───────────────────────────────────────────────────────────
app.post('/api/auth/logout', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : (req.headers['x-admin-token'] as string);
  if (token) {
    adminSessions.delete(token);
    try {
      sqlite.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
    } catch {}
  }
  return res.json({ success: true });
});


// Serve static uploaded media with open CORS
const STATIC_UPLOADS_DIR = process.env.UPLOAD_DIR?.trim()
  ? path.resolve(path.join(__dirname, '..'), process.env.UPLOAD_DIR.trim())
  : path.join(__dirname, '../uploads');
app.use(
  '/uploads',
  cors(),
  express.static(STATIC_UPLOADS_DIR, {
    setHeaders: (res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
    },
  })
);

// Mount API routes
// TV Display Routes (Public — no admin token required, TV clients only need screenId)
app.use('/api/display', displayRouter);

// ─── TV Pairing Session (PUBLIC — no admin token, rate-limited) ─────────────
// TV calls POST /api/screens/pair-session on boot to get a 6-digit pairing code.
// This MUST be registered BEFORE the auth-protected /api/screens router.
app.post('/api/screens/pair-session', pairingRateLimiter, (req: Request, res: Response) => {
  const { socketId, deviceMetadata } = req.body;
  try {
    const session = pairingService.createPairingSession(socketId, deviceMetadata);
    return res.json({ success: true, session });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Admin Management Routes (require admin session token) ───────────────────
app.use('/api/screens', requireAdminAuth, screensRouter);
app.use('/api/departments', requireAdminAuth, departmentsRouter);
app.use('/api/floors', requireAdminAuth, floorsRouter);
app.use('/api/media', requireAdminAuth, mediaRouter);
app.use('/api/campaigns', requireAdminAuth, campaignsRouter);
app.use('/api/playlists', requireAdminAuth, playlistsRouter);
app.use('/api/audit-logs', requireAdminAuth, auditRouter);
app.use('/api/emergency', requireAdminAuth, emergencyRouter);
app.use('/api/settings', requireAdminAuth, settingsRouter);

// Test-only injectable clock route (NEVER mounted in production or when ENABLE_TEST_CLOCK !== 'true')
if (isTestClockAllowed()) {
  app.post('/api/test/clock', requireAdminAuth, (req: Request, res: Response) => {
    try {
      const iso = req.body?.iso !== undefined ? (req.body.iso ? String(req.body.iso) : null) : null;
      const now = setTestClockIso(iso);
      if (req.body?.pushConfig === true) {
        const allScreens = screenRepo.getAll();
        for (const scr of allScreens) {
          const config = resolverService.resolveScreenConfig(scr.id);
          io.to(`screen:${scr.id}`).emit('config:update', { config });
        }
      }
      return res.json({ success: true, now: now.toISOString() });
    } catch (err: any) {
      return res.status(400).json({ success: false, message: err.message });
    }
  });
}

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    version: '2.0.0-PROD',
    system: 'JJM Hospital Queue & Signage Controller (Production V2)',
    uptime: process.uptime(),
    timestamp: getSystemNow().toISOString(),
  });
});

// Real-time WebSocket connection handling with Command Lifecycle Integration
io.on('connection', (socket) => {
  Logger.info(`[Socket.IO] Client connected: ${socket.id}`);

  // TV client registers itself
  socket.on('screen:register', ({ screenId, deviceToken, appVersion, configVersion }) => {
    if (screenId) {
      const screen = screenRepo.getById(screenId);
      if (!screen) {
        Logger.warn(`[Socket.IO] Orphan TV attempted to register: ${screenId}. Forcing unpair.`);
        socket.emit('screen:unpaired', { screenId });
        return;
      }

      const room = `screen:${screenId}`;
      socket.join(room);
      socket.data.screenId = screenId;
      Logger.info(`[Socket.IO] Screen joined room: ${room}`, { screenId, appVersion, configVersion });

      const now = new Date().toISOString();
      screenRepo.update(screenId, {
        connectionStatus: 'online',
        healthStatus: 'ONLINE',
        lastHeartbeat: now,
        lastHeartbeatAt: now,
        deviceToken: deviceToken || undefined,
        playerVersion: appVersion || '1.0.0',
        appliedConfigVersion: configVersion !== undefined ? Number(configVersion) : undefined,
      });

      io.emit('screen:status_change', { screenId, status: 'online', healthStatus: 'ONLINE' });
      io.emit('screens:changed');
    }
  });

  // TV sends periodic heartbeat
  socket.on('screen:heartbeat', ({
    screenId,
    currentContent,
    doctorStatus,
    playerVersion,
    appliedConfigVersion,
    mediaManifestVersion,
    queueConnected,
    queueLastUpdateAt,
    isForeground,
    deviceMetadata,
  }) => {
    if (screenId) {
      const screen = screenRepo.getById(screenId);
      if (screen) {
        const healthStatus = healthMonitor.evaluateScreenHealth(screen, {
          queueConnected,
          queueLastUpdateAt,
          mediaManifestVersion,
        });

        const mergedMetadata = {
          ...(typeof screen.deviceMetadata === 'string'
            ? JSON.parse(screen.deviceMetadata || '{}')
            : screen.deviceMetadata || {}),
          ...(deviceMetadata || {}),
          ...(doctorStatus ? { doctorStatus } : {}),
          isForeground: isForeground !== undefined ? isForeground : true,
        };

        screenRepo.recordHeartbeat(screenId, {
          appliedConfigVersion: appliedConfigVersion !== undefined ? Number(appliedConfigVersion) : undefined,
          mediaManifestVersion: mediaManifestVersion !== undefined ? Number(mediaManifestVersion) : undefined,
          currentContent: currentContent || 'queue',
          playerVersion: playerVersion || '1.0.0',
          healthStatus,
          deviceMetadata: mergedMetadata,
        });

        io.emit('screen:heartbeat_received', {
          screenId,
          status: 'online',
          healthStatus,
          appliedConfigVersion,
          targetConfigVersion: screen.targetConfigVersion,
          currentContent,
          doctorStatus,
          isForeground: isForeground !== undefined ? isForeground : true,
        });
      } else {
        Logger.warn(`[Socket.IO] Orphan TV sent heartbeat: ${screenId}. Forcing unpair.`);
        socket.emit('screen:unpaired', { screenId });
      }
    }
  });

  // Real TV screenshot snapshot received
  socket.on('screen:snapshot', ({ screenId, image }) => {
    if (screenId && image) {
      const now = new Date().toISOString();
      screenRepo.update(screenId, {
        latestSnapshot: image,
        latestSnapshotTime: now,
      });
      io.emit('screen:snapshot_updated', {
        screenId,
        latestSnapshot: image,
        latestSnapshotTime: now,
      });
    }
  });

  // -------------------------------------------------------------
  // TV COMMAND LIFECYCLE SOCKET EVENTS (V2 5-Stage ACK Handshake)
  // -------------------------------------------------------------
  socket.on('command:received', ({ commandId, screenId }) => {
    if (commandId && screenId) {
      commandService.handleReceived(commandId, screenId);
    }
  });

  socket.on('command:applied', ({ commandId, screenId }) => {
    if (commandId && screenId) {
      commandService.handleApplied(commandId, screenId);
    }
  });

  socket.on('command:ack', ({ commandId, screenId, resultPayload }) => {
    if (commandId && screenId) {
      commandService.handleAcknowledged(commandId, screenId, resultPayload);
    }
  });

  socket.on('command:fail', ({ commandId, screenId, errorMessage }) => {
    if (commandId && screenId) {
      commandService.handleFailed(commandId, screenId, errorMessage || 'Unknown error');
    }
  });

  socket.on('disconnect', () => {
    Logger.info(`[Socket.IO] Client disconnected: ${socket.id}`);
    const screenId = socket.data.screenId;
    if (screenId) {
      screenRepo.update(screenId, {
        connectionStatus: 'offline',
        healthStatus: 'OFFLINE',
      });
      io.emit('screen:status_change', { screenId, status: 'offline', healthStatus: 'OFFLINE' });
      io.emit('screens:changed');
    }
  });
});

// Global Express Error Handler Middleware
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  Logger.error(`[Unhandled Error] ${req.method} ${req.url}: ${err.message}`, { stack: err.stack });
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal Hospital Control Server Error',
  });
});

// Periodic offline watchdog (every 15 seconds)
setInterval(() => {
  healthMonitor.runWatchdog();
}, 15000);

// Periodic command timeout reaper (every 10 seconds)
setInterval(() => {
  commandService.reapTimeouts();
}, 10000);

// Safe Process Exception Handlers
process.on('uncaughtException', (err) => {
  Logger.error(`[CRITICAL UNCAUGHT EXCEPTION] ${err.message}`, { stack: err.stack });
});

process.on('unhandledRejection', (reason: any) => {
  Logger.error(`[UNHANDLED PROMISE REJECTION] ${reason?.message || reason}`);
});

server.listen(PORT, HOST, () => {
  Logger.info(`=======================================================`);
  Logger.info(` JJM Hospital Queue & Signage Controller (Production V2) `);
  Logger.info(` Port: http://${HOST}:${PORT}                       `);
  Logger.info(` Health: http://${HOST}:${PORT}/api/health           `);
  Logger.info(` Database: SQLite WAL Transactional Storage Ready      `);
  Logger.info(` Environment: ${process.env.NODE_ENV || 'production'} `);
  Logger.info(`=======================================================`);
});

export default server;
