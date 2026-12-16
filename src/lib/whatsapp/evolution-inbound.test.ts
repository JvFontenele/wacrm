import { describe, expect, it } from 'vitest';

import { keyToPhone, safeEqual, toMetaMessage } from './evolution-inbound';

describe('safeEqual', () => {
  it('compares in constant time and handles length mismatch', () => {
    expect(safeEqual('abc123', 'abc123')).toBe(true);
    expect(safeEqual('abc123', 'abc124')).toBe(false);
    expect(safeEqual('short', 'a-much-longer-secret')).toBe(false);
    expect(safeEqual('', 'x')).toBe(false);
  });
});

describe('keyToPhone', () => {
  it('extracts digits from a user JID, dropping the device suffix', () => {
    expect(keyToPhone({ remoteJid: '5547999998888:12@s.whatsapp.net' })).toBe(
      '5547999998888'
    );
  });
  it('uses remoteJidAlt for @lid senders', () => {
    expect(
      keyToPhone({
        remoteJid: '123456@lid',
        remoteJidAlt: '5511988887777@s.whatsapp.net',
      })
    ).toBe('5511988887777');
    expect(keyToPhone({ remoteJid: '123456@lid' })).toBeNull();
  });
  it('rejects groups, broadcasts and empty keys', () => {
    expect(keyToPhone({ remoteJid: '120363000000000000@g.us' })).toBeNull();
    expect(keyToPhone({ remoteJid: 'status@broadcast' })).toBeNull();
    expect(keyToPhone(undefined)).toBeNull();
  });
});

describe('toMetaMessage', () => {
  const key = { remoteJid: '5547999998888@s.whatsapp.net', id: 'ABC' };

  it('maps a text message to the Meta shape', () => {
    expect(
      toMetaMessage({
        key,
        pushName: 'Ana',
        messageTimestamp: 1700000000,
        message: { conversation: 'oi' },
      })
    ).toEqual({
      contact: { wa_id: '5547999998888', profile: { name: 'Ana' } },
      message: {
        id: 'ABC',
        from: '5547999998888',
        timestamp: '1700000000',
        type: 'text',
        text: { body: 'oi' },
      },
    });
  });

  it('keeps the quoted message id as context', () => {
    const r = toMetaMessage({
      key,
      message: {
        extendedTextMessage: {
          text: 'sim',
          contextInfo: { stanzaId: 'PARENT' },
        },
      },
    });
    expect(r?.message.context).toEqual({ id: 'PARENT' });
  });

  it('maps reactions and locations', () => {
    expect(
      toMetaMessage({
        key,
        message: { reactionMessage: { key: { id: 'M1' }, text: '👍' } },
      })?.message
    ).toMatchObject({
      type: 'reaction',
      reaction: { message_id: 'M1', emoji: '👍' },
    });
    expect(
      toMetaMessage({
        key,
        message: {
          locationMessage: { degreesLatitude: -23.5, degreesLongitude: -46.6 },
        },
      })?.message
    ).toMatchObject({
      type: 'location',
      location: { latitude: -23.5, longitude: -46.6 },
    });
  });

  it('turns media into a text placeholder', () => {
    expect(
      toMetaMessage({ key, message: { imageMessage: { caption: 'foto' } } })
        ?.message.text
    ).toEqual({ body: '[image] foto' });
  });

  it('skips our own echoes, groups and id-less events', () => {
    expect(
      toMetaMessage({
        key: { ...key, fromMe: true },
        message: { conversation: 'x' },
      })
    ).toBeNull();
    expect(
      toMetaMessage({
        key: { remoteJid: '1@g.us', id: 'X' },
        message: { conversation: 'x' },
      })
    ).toBeNull();
    expect(
      toMetaMessage({
        key: { remoteJid: key.remoteJid },
        message: { conversation: 'x' },
      })
    ).toBeNull();
  });
});
