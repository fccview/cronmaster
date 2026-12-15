import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import crypto from "crypto";
import { createLogger } from "@/app/_utils/logger";
import { createLock } from "@/app/_utils/lock-utils";

const log = createLogger("auth:session");

const DATA_DIR = path.join(process.cwd(), "data");
const SESSIONS_DIR = path.join(DATA_DIR, "sessions");
const SESSIONS_FILE = path.join(SESSIONS_DIR, "sessions.json");

const withLock = createLock();

export type AuthType = "password" | "oidc";

export interface Session {
  authType: AuthType;
  createdAt: string;
  expiresAt: string;
}

interface SessionStore {
  [sessionId: string]: Session;
}

const DEFAULT_SESSION_MAX_AGE_DAYS = 30;

export const getSessionMaxAgeSeconds = (): number => {
  const days = parseFloat(process.env.SESSION_MAX_AGE_DAYS || "");
  const effective =
    Number.isFinite(days) && days > 0 ? days : DEFAULT_SESSION_MAX_AGE_DAYS;
  return Math.round(effective * 24 * 60 * 60);
};

export function generateSessionId(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function getSessionCookieName(): string {
  return process.env.NODE_ENV === "production" && process.env.HTTPS === "true"
    ? "__Host-cronmaster-session"
    : "cronmaster-session";
}

async function ensureSessionsDir() {
  await mkdir(SESSIONS_DIR, { recursive: true });
}

const emptyStore = (): SessionStore => Object.create(null);

const findSession = (
  sessions: SessionStore,
  sessionId: string
): Session | undefined =>
  Object.prototype.hasOwnProperty.call(sessions, sessionId)
    ? sessions[sessionId]
    : undefined;

const isExpired = (session: Session, now: Date): boolean => {
  const expiresAt = new Date(session?.expiresAt);
  return Number.isNaN(expiresAt.getTime()) || now > expiresAt;
};

async function loadSessions(): Promise<SessionStore> {
  await ensureSessionsDir();

  if (!existsSync(SESSIONS_FILE)) {
    return emptyStore();
  }

  try {
    const content = await readFile(SESSIONS_FILE, "utf-8");
    const parsed: unknown = content ? JSON.parse(content) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? Object.assign(emptyStore(), parsed)
      : emptyStore();
  } catch (error) {
    log.error("Error loading sessions", error);
    return emptyStore();
  }
}

async function saveSessions(sessions: SessionStore): Promise<void> {
  await ensureSessionsDir();
  await writeFile(SESSIONS_FILE, JSON.stringify(sessions, null, 2), "utf-8");
}

export async function createSession(authType: AuthType): Promise<string> {
  await ensureSessionsDir();

  return withLock(async () => {
    const sessionId = generateSessionId();
    const sessions = await loadSessions();

    const now = new Date();
    const expiresAt = new Date(now.getTime() + getSessionMaxAgeSeconds() * 1000);

    sessions[sessionId] = {
      authType,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };

    await saveSessions(sessions);

    log.debug("Created session", {
      authType,
      expiresAt: expiresAt.toISOString(),
    });

    return sessionId;
  });
}

export async function validateSession(sessionId: string): Promise<boolean> {
  if (!sessionId) {
    return false;
  }

  await ensureSessionsDir();

  if (!existsSync(SESSIONS_FILE)) {
    return false;
  }

  return withLock(async () => {
    const sessions = await loadSessions();
    const session = findSession(sessions, sessionId);

    if (!session) {
      log.debug("Unknown session presented");
      return false;
    }

    if (isExpired(session, new Date())) {
      delete sessions[sessionId];
      await saveSessions(sessions);
      log.info("Session expired", {
        authType: session.authType,
        expiredAt: session.expiresAt,
      });
      return false;
    }

    return true;
  });
}

export async function getSession(sessionId: string): Promise<Session | null> {
  if (!sessionId) {
    return null;
  }

  await ensureSessionsDir();

  if (!existsSync(SESSIONS_FILE)) {
    return null;
  }

  const sessions = await loadSessions();
  return findSession(sessions, sessionId) || null;
}

export async function deleteSession(sessionId: string): Promise<void> {
  if (!sessionId) {
    return;
  }

  await ensureSessionsDir();

  if (!existsSync(SESSIONS_FILE)) {
    return;
  }

  return withLock(async () => {
    const sessions = await loadSessions();
    delete sessions[sessionId];
    await saveSessions(sessions);

    log.debug("Deleted session");
  });
}

export async function cleanExpiredSessions(): Promise<void> {
  await ensureSessionsDir();

  if (!existsSync(SESSIONS_FILE)) {
    return;
  }

  return withLock(async () => {
    const sessions = await loadSessions();
    const now = new Date();
    let cleaned = 0;

    for (const [sessionId, session] of Object.entries(sessions)) {
      if (isExpired(session, now)) {
        delete sessions[sessionId];
        cleaned++;
      }
    }

    if (cleaned > 0) {
      await saveSessions(sessions);
      log.info("Cleaned expired sessions", { count: cleaned });
    }
  });
}
