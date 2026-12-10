import type { User, Seal } from '../types/index.ts';

/**
 * Checks if a user has permission to use a specific seal.
 * Admins have permission to use all active seals.
 * Non-admin users must be explicitly listed in seal.authorizedUserIds
 * or have the seal ID in user.authorizedSealIds.
 */
export function canUserUseSeal(user: User, seal: Seal): boolean {
  if (!user || !seal) return false;
  if (seal.status === 'suspended') return false;
  if (user.companyId && seal.companyId && user.companyId !== seal.companyId) {
    return false;
  }
  if (user.role === 'auditor') return false;
  if (user.role === 'admin') return true;

  const inSealList = Array.isArray(seal.authorizedUserIds) && seal.authorizedUserIds.includes(user.id);
  const inUserList = Array.isArray(user.authorizedSealIds) && user.authorizedSealIds.includes(seal.id);

  return inSealList || inUserList;
}

/**
 * Filters a list of seals down to the seals the user has permission to use.
 */
export function getUserAvailableSeals(user: User, allSeals: Seal[]): Seal[] {
  if (!user || !Array.isArray(allSeals)) return [];
  return allSeals.filter(seal => canUserUseSeal(user, seal));
}

/**
 * Validates and clamps stamp coordinates within document bounds.
 */
export function validateStampPlacement(
  x: number,
  y: number,
  width: number,
  height: number,
  containerWidth: number,
  containerHeight: number
): { valid: boolean; clampedX: number; clampedY: number } {
  if (containerWidth <= 0 || containerHeight <= 0) {
    return { valid: false, clampedX: x, clampedY: y };
  }

  // Stamp must not be completely outside the container
  const clampedX = Math.max(0, Math.min(x, containerWidth - Math.min(width, containerWidth)));
  const clampedY = Math.max(0, Math.min(y, containerHeight - Math.min(height, containerHeight)));

  const valid = x >= -width * 0.5 &&
                x <= containerWidth + width * 0.5 &&
                y >= -height * 0.5 &&
                y <= containerHeight + height * 0.5;

  return { valid, clampedX, clampedY };
}
