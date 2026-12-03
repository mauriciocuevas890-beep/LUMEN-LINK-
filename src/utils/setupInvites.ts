import {
  collection,
  doc,
  getDocs,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { ClientProfile, SetupInvite } from '../types';
import { handleFirestoreError, OperationType } from './firestore-error';

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * Generates an unguessable 24-character alphanumeric token using Web Crypto.
 */
export function generateSecureSetupToken(length = 24): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = '';
  for (let i = 0; i < length; i++) {
    token += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return token;
}

/**
 * Fetches all setup invites visible to the current admin/owner,
 * indexed by profileId (preferring active or most recent invite).
 */
export async function fetchSetupInvitesForAdmin(
  ownerUid: string,
  isAdmin: boolean
): Promise<Record<string, SetupInvite>> {
  try {
    const invitesRef = collection(db, 'setup_invites');
    const q = isAdmin ? query(invitesRef) : query(invitesRef, where('ownerUid', '==', ownerUid));
    const snap = await getDocs(q);

    const byProfile: Record<string, SetupInvite> = {};
    snap.forEach((docSnap) => {
      const data = docSnap.data() as SetupInvite;
      const invite: SetupInvite = {
        ...data,
        token: data.token || docSnap.id,
      };
      const existing = byProfile[invite.profileId];
      if (!existing) {
        byProfile[invite.profileId] = invite;
      } else {
        // Prefer active invite; if tied, prefer newer createdAt
        if (invite.active && !existing.active) {
          byProfile[invite.profileId] = invite;
        } else if (invite.active === existing.active && (invite.createdAt || '') > (existing.createdAt || '')) {
          byProfile[invite.profileId] = invite;
        }
      }
    });
    return byProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'setup_invites');
    return {};
  }
}

/**
 * Creates (or regenerates) an active setup invite token for a specific client profile.
 * Deactivates any previous tokens for that profile so only the latest link works.
 */
export async function createOrRegenerateSetupInvite(
  client: ClientProfile,
  actorOwnerUid: string
): Promise<SetupInvite> {
  const token = generateSecureSetupToken(24);
  const now = new Date().toISOString();
  const effectiveOwnerUid = client.ownerUid || actorOwnerUid;

  const newInvite: SetupInvite = {
    token,
    profileId: client.id,
    ownerUid: effectiveOwnerUid,
    username: client.username,
    clientName: client.clientName || client.displayName || client.username,
    active: true,
    createdAt: now,
    updatedAt: now,
  };

  try {
    // Deactivate any previously active invites for this client profile
    const existingQ = query(
      collection(db, 'setup_invites'),
      where('profileId', '==', client.id)
    );
    const existingSnap = await getDocs(existingQ);

    const batch = writeBatch(db);
    existingSnap.forEach((d) => {
      if (d.data().active) {
        batch.update(d.ref, { active: false, updatedAt: now });
      }
    });

    const inviteRef = doc(db, 'setup_invites', token);
    batch.set(inviteRef, newInvite);
    await batch.commit();

    return newInvite;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `setup_invites/${token}`);
    throw err;
  }
}

/**
 * Toggles an existing setup invite between active (unlocked) and inactive (locked).
 */
export async function setSetupInviteActive(
  token: string,
  active: boolean
): Promise<void> {
  try {
    const inviteRef = doc(db, 'setup_invites', token);
    await updateDoc(inviteRef, {
      active,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `setup_invites/${token}`);
    throw err;
  }
}
