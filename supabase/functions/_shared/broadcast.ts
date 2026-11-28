// Server-side Realtime Broadcast to a private channel (service role bypasses channel RLS).
import { autoReport, moderate, safeLine } from './moderation.ts';
import { admin } from './supabase.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

export async function broadcast(topic: string, event: string, payload: unknown): Promise<void> {
  // Every word Silia says goes through here: a flagged message is replaced by a neutral line (and its prepared voice
  // dropped, so the Board speaks the new text) before it reaches the child.
  const p = payload as { text?: unknown; language?: string } | null;
  if (event === 'tutor.say' && p && typeof p.text === 'string' && p.text.trim()) {
    const v = await moderate(p.text);
    if (v.flagged) {
      console.error(JSON.stringify({ fn: 'broadcast', moderated: v.categories, topic }));
      const sessionId = topic.startsWith('session:') ? topic.slice(8) : null;
      if (sessionId) {
        const { data } = await admin.from('homework_sessions').select('household_id').eq('id', sessionId).maybeSingle();
        if (data?.household_id) await autoReport(data.household_id as string, sessionId, 'moderation_tutor', p.text, v.categories);
      }
      const { audio_url: _a, phrase: _p, ...rest } = payload as Record<string, unknown>;
      payload = { ...rest, text: safeLine(p.language), annotations: [] };
    }
  }
  const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ messages: [{ topic, event, payload, private: true }] }),
  });
  if (!res.ok) console.error('broadcast failed', event, res.status, await res.text());
}

/** One request of the child (a button, her voice): the Board drops messages of older requests. */
export interface Turn {
  id: string;
}

export function parseTurn(x: unknown): Turn | null {
  const t = x as Partial<Turn> | null | undefined;
  return t && typeof t.id === 'string' ? { id: t.id.slice(0, 64) } : null;
}

/** Broadcast that carries the turn it belongs to, so the Board can drop or queue stale messages. */
export const turnSender = (topic: string, turn: Turn | null) => (event: string, payload: Record<string, unknown>) =>
  broadcast(topic, event, turn ? { ...payload, turn } : payload);
