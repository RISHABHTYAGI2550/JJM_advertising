import { AsyncLocalStorage } from 'async_hooks';
import { AuthPrincipal } from '../types';

export const requestContext = new AsyncLocalStorage<{ user: AuthPrincipal | null }>();

export function getRequestUser(): AuthPrincipal | null {
  return requestContext.getStore()?.user || null;
}

export function getRequestActorLabel(): string | undefined {
  const user = getRequestUser();
  if (!user) return undefined;
  if (user.isSuperAdmin) return `Super Admin (${user.email})`;
  return user.email;
}
