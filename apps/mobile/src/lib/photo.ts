import type { ExerciseChoice } from '@hc/shared';

import { log, logError } from './log';
import { base64ToBytes, newTurn } from './session';
import { DAILY_LIMIT, functionError, supabase } from './supabase';

// A photo on its way to Silia. With one phone the Camera gives its place to the Board while the photo is being read:
// the last photo is kept here, so that whichever screen is open can wait for the result, say that it failed, and send
// it again. The image itself is dropped as soon as it is not needed.

const SEND_TIMEOUT_MS = 60_000;
const UPLOAD_AGAIN_MS = 15_000;
/** Each time the photo is sent again can use one of the family's photos of the day. */
const MAX_RESENDS = 2;

/** Rejects after `ms`: a stuck step must never freeze the screen. */
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what}: trop long (${ms / 1000} s)`)), ms))]);
}

export interface PhotoResult {
  /** null when the photo was read. */
  error: string | null;
  /** Read, but the file is not in the storage: Silia answers, the Board cannot show the photo. */
  uploadFailed?: boolean;
  /** Several exercises. Silia's words are not here: only the live message went through the moderation check. */
  choices?: ExerciseChoice[];
}

export interface SentPhoto {
  snapshotId: string;
  /** When the photo was taken (server clock): messages before it are about something else. */
  takenAt: string;
  /** The request being answered (a new one each time the photo is sent). */
  turn: { id: string };
  /** Never rejects. */
  result: Promise<PhotoResult>;
  pending: boolean;
  /** One phone: the Board took over from the Camera. */
  onBoard: boolean;
  /** The answer or the failure was shown to the child. */
  seen: boolean;
  /** Silia read it: only its file can still be missing. */
  isRead: () => boolean;
  canResend: () => boolean;
  /** Sends the same photo again, or only its file when it was already read. Refused (false) while it is being sent. */
  resend: () => boolean;
}

let last: SentPhoto | null = null;
let stopLast: () => void = () => undefined;

export const lastPhoto = () => last;
/** The photo sent for this snapshot, if it was sent since the app opened. */
export const sentPhoto = (snapshotId: string): SentPhoto | null => (last?.snapshotId === snapshotId ? last : null);

/** The child's photo does not stay in memory: closed, signed out, unlinked, back to the parent space. */
export function forgetPhoto() {
  stopLast();
  last = null;
  stopLast = () => undefined;
}

export function sendPhoto({
  snapshotId,
  takenAt,
  path,
  b64,
  onUploaded,
}: {
  snapshotId: string;
  takenAt: string;
  path: string;
  b64: string;
  /** The file is in the storage before Silia answered: the Board can show it. */
  onUploaded: () => void;
}): SentPhoto {
  forgetPhoto();
  let image: string | null = b64;
  let uploaded = false;
  let read: { choices?: ExerciseChoice[] } | null = null;
  let resends = 0;
  let abort = new AbortController();

  const upload = async () => {
    if (uploaded || !image) return;
    const { error } = await supabase.storage.from('snapshots').upload(path, base64ToBytes(image), { contentType: 'image/jpeg' });
    // « already exists »: an earlier try arrived although its answer was lost
    if (error && !/exists/i.test(error.message)) throw error;
    uploaded = true;
    if (!read && !abort.signal.aborted) onUploaded();
  };
  const analyze = async (turn: { id: string }) => {
    if (read) return;
    const { data, error } = await supabase.functions.invoke('analyze-snapshot', {
      body: { snapshot_id: snapshotId, image_b64: image, turn },
      signal: abort.signal,
    });
    if (error) throw new Error(await functionError(error));
    read = data?.ask ? { choices: data.choices ?? [] } : {};
  };
  /** In parallel: the file for the Board, and the same image to the AI. Both are waited for, so a retry never overlaps. */
  const send = async (turn: { id: string }): Promise<PhotoResult> => {
    abort = new AbortController();
    let error: string | null = null;
    try {
      const [, answer] = await withTimeout(Promise.allSettled([upload(), analyze(turn)]), SEND_TIMEOUT_MS, 'Analyse');
      if (answer.status === 'rejected') throw answer.reason;
    } catch (e) {
      abort.abort();
      error = (e as Error).message;
    }
    if (read && !uploaded) await withTimeout(upload(), UPLOAD_AGAIN_MS, 'Photo').catch((e) => logError('photo', 'file not saved', e));
    sent.pending = false;
    if (!read) {
      logError('photo', 'not read', error);
      if (error === DAILY_LIMIT || resends >= MAX_RESENDS) image = null;
      return { error: error ?? 'not read' };
    }
    if (uploaded || resends >= MAX_RESENDS) image = null;
    log('photo', 'read');
    return { error: null, choices: read.choices, uploadFailed: !uploaded };
  };

  const turn = newTurn();
  const sent: SentPhoto = {
    snapshotId,
    takenAt,
    turn,
    result: Promise.resolve({ error: null }),
    pending: true,
    onBoard: false,
    seen: false,
    isRead: () => read !== null,
    canResend: () => !sent.pending && image !== null,
    resend: () => {
      if (!sent.canResend()) return false;
      resends++;
      sent.pending = true;
      if (!read) {
        sent.seen = false;
        sent.turn = newTurn();
      }
      sent.result = send(sent.turn);
      return true;
    },
  };
  sent.result = send(turn);
  last = sent;
  stopLast = () => {
    image = null;
    // a photo replaced or forgotten while it is read: nobody waits for it any more
    if (sent.pending) abort.abort();
  };
  return sent;
}
