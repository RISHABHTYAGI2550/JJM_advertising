import dotenv from 'dotenv';
dotenv.config();

import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import path from 'path';
import { screenRepo } from './db/repositories/screenRepository';
import { tvLogRepo, TV_LOG_RETENTION_DAYS } from './db/repositories/tvLogRepository';
import { commandService } from './services/commandService';
import { healthMonitor } from './services/healthMonitor';
import { Logger } from './services/logger';
import { pairingService } from './services/pairingService';


import screensRouter, { screenDeviceAckRouter } from './routes/screens.routes';
import departmentsRouter from './routes/departments.routes';
import floorsRouter from './routes/floors.routes';
import mediaRouter from './routes/media.routes';
import campaignsRouter from './routes/campaigns.routes';
import playlistsRouter from './routes/playlists.routes';
import displayRouter from './routes/display.routes';
import auditRouter from './routes/audit.routes';
import emergencyRouter from './routes/emergency.routes';
import settingsRouter from './routes/settings.routes';
import usersRouter from './routes/users.routes';
import { getAttemptKeyForEmail, getAttemptKeyForSuperAdmin, normalizeEmail, userRepo } from './db/repositories/userRepository';
import {
  createSession,
  deleteSession,
  extractBearerToken,
  getActiveSuperAdminEmail,
  invalidateOtherAdminSessions,
  invalidateUserSessions,
  isSuperAdminEmail,
  requireAdminAuth,
  requireSuperAdmin,
  resolvePrincipalForToken,
  verifyCurrentPasswordAndPin,
  verifySuperAdminPasswordOnly,
} from './services/authService';
import {
  PERMISSION_REGISTRY,
  PERMISSION_TEMPLATES,
  canAccessScreenSocketTelemetry,
  createSuperAdminPrincipal,
} from './services/permissions';
import { disconnectUserSockets, emitAdminEvent, setSocketServer } from './services/socketPermissions';
import { getSystemNow, isTestClockAllowed, setTestClockIso } from './utils/testClock';
import { resolverService } from './services/resolverService';

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || '0.0.0.0';

import { sqlite } from './db/sqlite';

// --- CORS: Allow production domains (Vercel, Render, VPS), preview branches + local dev ---
const ALLOWED_ORIGINS = [
  'https://tvads.jjmhospitalkashipur.com',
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
setSocketServer(io);

app.disable('x-powered-by'); // Don't leak Express version
// Trust exactly 1 reverse proxy hop (e.g. Render proxy) so req.ip reflects the real client IP without allowing arbitrary spoofing
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 1);
app.set('trust proxy', Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1);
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

// Re-export auth helpers for existing callers cleanly
export { getActiveSuperAdminEmail as getActiveAdminEmail, invalidateOtherAdminSessions, verifyCurrentPasswordAndPin };

// ─── Unified Login (Super Admin: Email + Password + PIN; Sub-Users: Email + Password) ─
app.post('/api/auth/login', loginRateLimiter, (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  const pin = req.body?.pin !== undefined && req.body?.pin !== null ? String(req.body.pin).trim() : '';
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';

  if (!email || !password) {
    return res.status(400).json({ success: false, message: 'Email and password are required.' });
  }

  const isSa = isSuperAdminEmail(email);
  // SA lockout is scoped per (email + client IP) so outsiders cannot lock out the real SA from another IP
  const attemptKey = isSa ? getAttemptKeyForSuperAdmin(email, clientIp) : getAttemptKeyForEmail(email);
  const lockCheck = userRepo.checkLockout(attemptKey);
  if (lockCheck.locked) {
    const mins = Math.max(1, Math.ceil(lockCheck.retryAfterSeconds / 60));
    return res.status(429).json({
      success: false,
      locked: true,
      retryAfterSeconds: lockCheck.retryAfterSeconds,
      message: `Too many failed login attempts. Login is locked for ${mins} minute(s).`,
    });
  }

  if (isSa) {
    const saPassCheck = verifySuperAdminPasswordOnly(password);
    if (!saPassCheck.configured) {
      Logger.error('[Auth] Admin login failed: Super Admin credentials are not configured on the server.');
      return res.status(503).json({
        success: false,
        message: 'Admin authentication is not configured on the server.',
      });
    }

    if (!saPassCheck.valid) {
      const failRes = userRepo.recordLoginFailure(attemptKey);
      if (failRes.locked) {
        return res.status(429).json({
          success: false,
          locked: true,
          retryAfterSeconds: failRes.retryAfterSeconds,
          message: 'Too many failed login attempts. Login is locked for 15 minutes.',
        });
      }
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    // Valid SA email + password, now require 6-digit PIN (never revealed before valid password)
    if (!pin) {
      return res.json({ success: false, requiresPin: true });
    }

    const pinCheck = verifyCurrentPasswordAndPin(password, pin);
    if (!pinCheck.valid || !pinCheck.email) {
      const failRes = userRepo.recordLoginFailure(attemptKey);
      if (failRes.locked) {
        return res.status(429).json({
          success: false,
          locked: true,
          retryAfterSeconds: failRes.retryAfterSeconds,
          message: 'Too many failed login attempts. Login is locked for 15 minutes.',
        });
      }
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    userRepo.clearLoginFailures(attemptKey);
    const token = createSession('SUPER_ADMIN', 'super_admin');
    const principal = createSuperAdminPrincipal(pinCheck.email);
    return res.json({ success: true, token, email: principal.email, user: principal });
  }

  // Non-SA: authenticate against active sub-users (email + password only)
  const subUser = userRepo.verifyLogin(email, password);
  if (!subUser) {
    const failRes = userRepo.recordLoginFailure(attemptKey);
    if (failRes.locked) {
      return res.status(429).json({
        success: false,
        locked: true,
        retryAfterSeconds: failRes.retryAfterSeconds,
        message: 'Too many failed login attempts. Login is locked for 15 minutes.',
      });
    }
    return res.status(401).json({ success: false, message: 'Invalid credentials' });
  }

  userRepo.clearLoginFailures(attemptKey);
  userRepo.recordLastLogin(subUser.id);
  const token = createSession(subUser.id, 'sub_user');
  const principal = {
    userId: subUser.id,
    email: subUser.email,
    name: subUser.name,
    role: 'sub_user' as const,
    isSuperAdmin: false,
    canChangeOwnPassword: subUser.canChangeOwnPassword,
    permissions: subUser.permissions,
  };
  return res.json({ success: true, token, email: principal.email, user: principal });
});

// ─── Current Authenticated User Session Info & Central Permission Registry ─
app.get('/api/auth/me', requireAdminAuth, (req: Request, res: Response) => {
  return res.json({
    success: true,
    user: req.authUser,
    registry: PERMISSION_REGISTRY,
    templates: PERMISSION_TEMPLATES,
  });
});

app.get('/api/auth/permissions-registry', requireAdminAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    registry: PERMISSION_REGISTRY,
    templates: PERMISSION_TEMPLATES,
  });
});

// ─── Sub-User Self-Service Password Change (if permitted by Super Admin) ────
app.post('/api/auth/change-password', requireAdminAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  if (user.isSuperAdmin) {
    return res.status(400).json({
      success: false,
      message: 'Super Admin password and PIN must be changed together in Security settings.',
    });
  }
  if (!user.canChangeOwnPassword) {
    return res.status(403).json({
      success: false,
      message: 'Password changes are restricted. Ask the Super Admin to reset your password.',
    });
  }

  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ success: false, message: 'Current and new password are required.' });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ success: false, message: 'New password must be at least 8 characters long.' });
  }
  if (!userRepo.verifyPassword(user.userId, currentPassword)) {
    return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
  }

  userRepo.updatePassword(user.userId, newPassword);
  const currentToken = extractBearerToken(req);
  invalidateOtherAdminSessions(currentToken, user.userId);
  disconnectUserSockets(user.userId);

  return res.json({ success: true, message: 'Password updated successfully.' });
});

// ─── Logout ─────────────────────────────────────────────────────────────────
app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (token) {
    deleteSession(token);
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

// ─── TV Device Command ACKs (PUBLIC TV endpoints — separated before admin auth) ─
app.use('/api/screens', screenDeviceAckRouter);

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
app.use('/api/users', requireAdminAuth, usersRouter);

// Test-only injectable clock route (NEVER mounted in production or when ENABLE_TEST_CLOCK !== 'true')
if (isTestClockAllowed()) {
  app.post('/api/test/clock', requireAdminAuth, requireSuperAdmin, (req: Request, res: Response) => {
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
  const handshakeToken = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
  const initialPrincipal = handshakeToken ? resolvePrincipalForToken(handshakeToken) : null;
  if (initialPrincipal) {
    socket.data.adminToken = handshakeToken;
    socket.data.authUserId = initialPrincipal.userId;
  }
  Logger.info(`[Socket.IO] Client connected: ${socket.id}${initialPrincipal ? ` (Admin: ${initialPrincipal.email})` : ''}`);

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

      emitAdminEvent(
        'screen:status_change',
        { screenId, status: 'online', healthStatus: 'ONLINE' },
        (p) => canAccessScreenSocketTelemetry(p, screen, screenId)
      );
      emitAdminEvent(
        'screens:changed',
        undefined,
        (p) => canAccessScreenSocketTelemetry(p, screen, screenId)
      );
      tvLogRepo.log({
        screenId,
        screenName: screen.name,
        departmentId: screen.departmentId,
        eventType: 'TV_ONLINE',
        severity: 'info',
        category: 'connection',
        details: `TV connected live (App v${appVersion || '1.0.0'}).`,
      });
      emitAdminEvent(
        'tv-logs:changed',
        { screenId },
        (p) => Boolean(p.permissions.tabs.audit && canAccessScreenSocketTelemetry(p, screen, screenId))
      );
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
    actualVolume,
    actualMuted,
    isVolumeFixed,
    ttsHindiAvailable,
    ttsEnglishAvailable,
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
          actualVolume: actualVolume !== undefined && actualVolume !== null ? Number(actualVolume) : undefined,
          actualMuted: actualMuted !== undefined && actualMuted !== null ? Boolean(actualMuted) : undefined,
          isVolumeFixed: isVolumeFixed !== undefined ? Boolean(isVolumeFixed) : undefined,
          ttsHindiAvailable: ttsHindiAvailable !== undefined ? Boolean(ttsHindiAvailable) : undefined,
          ttsEnglishAvailable: ttsEnglishAvailable !== undefined ? Boolean(ttsEnglishAvailable) : undefined,
        });

        emitAdminEvent(
          'screen:heartbeat_received',
          {
            screenId,
            status: 'online',
            healthStatus,
            appliedConfigVersion,
            targetConfigVersion: screen.targetConfigVersion,
            currentContent,
            doctorStatus,
            isForeground: isForeground !== undefined ? isForeground : true,
            actualVolume: typeof actualVolume === 'number' ? actualVolume : screen.actualVolume,
            actualMuted: typeof actualMuted === 'boolean' ? actualMuted : screen.actualMuted,
            isVolumeFixed: typeof isVolumeFixed === 'boolean' ? isVolumeFixed : screen.isVolumeFixed,
            ttsHindiAvailable: ttsHindiAvailable !== undefined ? Boolean(ttsHindiAvailable) : screen.ttsHindiAvailable,
            ttsEnglishAvailable: ttsEnglishAvailable !== undefined ? Boolean(ttsEnglishAvailable) : screen.ttsEnglishAvailable,
          },
          (p) => canAccessScreenSocketTelemetry(p, screen, screenId)
        );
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
      const updated = screenRepo.update(screenId, {
        latestSnapshot: image,
        latestSnapshotTime: now,
      });
      if (updated) {
        emitAdminEvent(
          'screen:snapshot_updated',
          {
            screenId,
            latestSnapshot: image,
            latestSnapshotTime: now,
          },
          (p) => canAccessScreenSocketTelemetry(p, updated, screenId)
        );
      }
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
      const scr = screenRepo.getById(screenId);
      screenRepo.update(screenId, {
        connectionStatus: 'offline',
        healthStatus: 'OFFLINE',
      });
      emitAdminEvent(
        'screen:status_change',
        { screenId, status: 'offline', healthStatus: 'OFFLINE' },
        (p) => canAccessScreenSocketTelemetry(p, scr || null, screenId)
      );
      emitAdminEvent(
        'screens:changed',
        undefined,
        (p) => canAccessScreenSocketTelemetry(p, scr || null, screenId)
      );
      tvLogRepo.log({
        screenId,
        screenName: scr?.name || screenId,
        departmentId: scr?.departmentId || null,
        eventType: 'SOCKET_DISCONNECTED',
        severity: 'warning',
        category: 'connection',
        details: `TV socket connection dropped / TV closed or lost network.`,
      });
      emitAdminEvent(
        'tv-logs:changed',
        { screenId },
        (p) => Boolean(p.permissions.tabs.audit && canAccessScreenSocketTelemetry(p, scr || null, screenId))
      );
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
const watchdogTimer = setInterval(() => {
  healthMonitor.runWatchdog();
}, 15000);
watchdogTimer.unref();

// Periodic command timeout reaper (every 10 seconds)
const reaperTimer = setInterval(() => {
  commandService.reapTimeouts();
}, 10000);
reaperTimer.unref();

// Periodic 6-day retention cleanup for TV audit logs (every 1 hour)
tvLogRepo.purgeExpired(TV_LOG_RETENTION_DAYS);
const tvLogPurgeTimer = setInterval(() => {
  tvLogRepo.purgeExpired(TV_LOG_RETENTION_DAYS);
}, 60 * 60 * 1000);
tvLogPurgeTimer.unref();

// Safe Process Exception Handlers
process.on('uncaughtException', (err) => {
  Logger.error(`[CRITICAL UNCAUGHT EXCEPTION] ${err.message}`, { stack: err.stack });
});

process.on('unhandledRejection', (reason: any) => {
  Logger.error(`[UNHANDLED PROMISE REJECTION] ${reason?.message || reason}`);
});

if (process.env.DISABLE_SERVER_LISTEN !== 'true') {
  server.listen(PORT, HOST, () => {
    Logger.info(`=======================================================`);
    Logger.info(` JJM Hospital Queue & Signage Controller (Production V2) `);
    Logger.info(` Port: http://${HOST}:${PORT}                       `);
    Logger.info(` Health: http://${HOST}:${PORT}/api/health           `);
    Logger.info(` Database: SQLite WAL Transactional Storage Ready      `);
    Logger.info(` Environment: ${process.env.NODE_ENV || 'production'} `);
    Logger.info(`=======================================================`);
  });
}

export { app, server };
export default server;
