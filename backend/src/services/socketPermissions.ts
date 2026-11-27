import { Server as SocketIOServer, Socket } from 'socket.io';
import { AuthPrincipal } from '../types';
import { resolvePrincipalForToken } from './authService';

let ioRef: SocketIOServer | null = null;

export function setSocketServer(io: SocketIOServer): void {
  ioRef = io;
}

export function getSocketPrincipal(socket: Socket): AuthPrincipal | null {
  const token = typeof socket.data?.adminToken === 'string' ? socket.data.adminToken : '';
  if (!token) return null;
  return resolvePrincipalForToken(token);
}

/**
 * Broadcast an admin UI event ONLY to connected, authenticated admin sockets whose
 * current database permissions satisfy `predicate(principal)`.
 * Public TV player sockets (no admin token) never receive admin-scoped events.
 */
export function emitAdminEvent(
  event: string,
  payload?: any,
  predicate: (p: AuthPrincipal) => boolean = () => true
): void {
  if (!ioRef) return;
  for (const socket of ioRef.sockets.sockets.values()) {
    const principal = getSocketPrincipal(socket);
    if (!principal) continue;
    if (principal.isSuperAdmin || predicate(principal)) {
      if (payload !== undefined) {
        socket.emit(event, payload);
      } else {
        socket.emit(event);
      }
    }
  }
}

export function notifyUserPermissionsUpdated(userId: string): void {
  if (!ioRef) return;
  for (const socket of ioRef.sockets.sockets.values()) {
    const principal = getSocketPrincipal(socket);
    if (principal && principal.userId === userId) {
      socket.emit('auth:permissions_updated');
    }
  }
}

export function disconnectUserSockets(userId: string): void {
  if (!ioRef) return;
  for (const socket of ioRef.sockets.sockets.values()) {
    const sessUserId = socket.data?.authUserId;
    if (sessUserId === userId) {
      socket.emit('auth:session_revoked');
      socket.disconnect(true);
    }
  }
}
