// Translates Evolution API (unofficial, WhatsApp Web / Baileys) webhook
// events into the Meta Cloud webhook shape, so inbound Evolution traffic
// runs through the exact same `processMessage` pipeline as Meta traffic:
// contact dedup, conversations, flows, automations, AI auto-reply and the
// public webhooks all behave identically for both transports.

import { timingSafeEqual } from 'crypto';

import type { WhatsAppMessage } from '@/lib/whatsapp/inbound-processor';
import type { WaContactPayload } from '@/lib/whatsapp/wa-identity';

export interface EvolutionKey {
  remoteJid?: string;
  /** Phone JID when `remoteJid` is a privacy `@lid` id. */
  remoteJidAlt?: string;
  fromMe?: boolean;
  id?: string;
}

interface ContextInfo {
  stanzaId?: string;
}

export interface EvolutionMessageContent {
  conversation?: string;
  extendedTextMessage?: { text?: string; contextInfo?: ContextInfo };
  imageMessage?: { caption?: string; contextInfo?: ContextInfo };
  videoMessage?: { caption?: string; contextInfo?: ContextInfo };
  documentMessage?: {
    caption?: string;
    fileName?: string;
    contextInfo?: ContextInfo;
  };
  documentWithCaptionMessage?: {
    message?: { documentMessage?: { caption?: string; fileName?: string } };
  };
  audioMessage?: { contextInfo?: ContextInfo };
  stickerMessage?: unknown;
  locationMessage?: {
    degreesLatitude?: number;
    degreesLongitude?: number;
    name?: string;
    address?: string;
  };
  reactionMessage?: { key?: { id?: string }; text?: string };
}

export interface EvolutionMessageData {
  key?: EvolutionKey;
  pushName?: string;
  message?: EvolutionMessageContent;
  messageType?: string;
  messageTimestamp?: number | string;
}

/** Constant-time string compare that never short-circuits on length. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, Buffer.alloc(bufA.length));
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Digits-only phone (Meta's `wa_id` format) from an Evolution key, or null
 * for groups, broadcasts, status and unresolved `@lid` ids.
 */
export function keyToPhone(key: EvolutionKey | undefined): string | null {
  const jid = key?.remoteJid?.endsWith('@lid')
    ? key.remoteJidAlt
    : key?.remoteJid;
  if (!jid || !jid.endsWith('@s.whatsapp.net')) return null;
  const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return digits || null;
}

/**
 * Meta-shaped message + contact for one Evolution `messages.upsert` item,
 * or null when it is not an inbound 1:1 customer message.
 */
export function toMetaMessage(
  evt: EvolutionMessageData
): { message: WhatsAppMessage; contact: WaContactPayload } | null {
  const key = evt.key ?? {};
  if (key.fromMe || !key.id) return null;
  const phone = keyToPhone(key);
  if (!phone) return null;

  const ts = Number(evt.messageTimestamp);
  const base = {
    id: key.id,
    from: phone,
    timestamp: String(
      Number.isFinite(ts) && ts > 0 ? ts : Math.floor(Date.now() / 1000)
    ),
  };
  const contact: WaContactPayload = {
    wa_id: phone,
    profile: { name: evt.pushName || undefined },
  };
  const m = evt.message ?? {};

  if (m.reactionMessage?.key?.id) {
    return {
      contact,
      message: {
        ...base,
        type: 'reaction',
        reaction: {
          message_id: m.reactionMessage.key.id,
          emoji: m.reactionMessage.text ?? '',
        },
      },
    };
  }

  if (m.locationMessage) {
    const l = m.locationMessage;
    return {
      contact,
      message: {
        ...base,
        type: 'location',
        location: {
          latitude: l.degreesLatitude ?? 0,
          longitude: l.degreesLongitude ?? 0,
          name: l.name,
          address: l.address,
        },
      },
    };
  }

  // shortcut: media arrives as a text placeholder (no file); fetching the
  // bytes needs Evolution's getBase64FromMediaMessage + the media mirror.
  // Upgrade when media matters for Evolution accounts.
  const doc =
    m.documentMessage ?? m.documentWithCaptionMessage?.message?.documentMessage;
  const body =
    m.conversation ||
    m.extendedTextMessage?.text ||
    (m.imageMessage && `[image] ${m.imageMessage.caption ?? ''}`.trim()) ||
    (m.videoMessage && `[video] ${m.videoMessage.caption ?? ''}`.trim()) ||
    (doc && `[document] ${doc.caption || doc.fileName || ''}`.trim()) ||
    (m.audioMessage && '[audio]') ||
    (m.stickerMessage ? '[sticker]' : '') ||
    '[unsupported message]';

  const replyTo =
    m.extendedTextMessage?.contextInfo?.stanzaId ??
    m.imageMessage?.contextInfo?.stanzaId ??
    m.videoMessage?.contextInfo?.stanzaId ??
    m.audioMessage?.contextInfo?.stanzaId;

  return {
    contact,
    message: {
      ...base,
      type: 'text',
      text: { body },
      ...(replyTo ? { context: { id: replyTo } } : {}),
    },
  };
}
