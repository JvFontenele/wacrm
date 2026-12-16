// ============================================================
// Inbound webhook for the Evolution API (UNOFFICIAL WhatsApp Web).
//
// Evolution identifies a connection by its `instance` name and signs
// nothing, so this handler:
//   1. looks up the whatsapp_config by the UNIQUE instance_name
//      (migration 071),
//   2. authenticates the instance apikey Evolution puts in the body
//      (or an `apikey` header) against the stored, encrypted one,
//   3. translates each message to the Meta shape and hands it to the
//      shared `processMessage` — the same pipeline the Meta webhook uses.
// ============================================================

import { NextResponse, after } from 'next/server';

import { decrypt } from '@/lib/whatsapp/encryption';
import {
  safeEqual,
  toMetaMessage,
  type EvolutionMessageData,
} from '@/lib/whatsapp/evolution-inbound';
import {
  processMessage,
  supabaseAdmin,
} from '@/lib/whatsapp/inbound-processor';
import { readCappedBody } from '@/lib/whatsapp/webhook-body';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface EvolutionWebhookBody {
  event?: string;
  instance?: string;
  apikey?: string;
  data?: EvolutionMessageData | EvolutionMessageData[];
}

export async function POST(request: Request) {
  const rawBody = await readCappedBody(request);
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
  }
  let body: EvolutionWebhookBody;
  try {
    body = JSON.parse(rawBody) as EvolutionWebhookBody;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  // Evolution may send `messages.upsert` or `MESSAGES_UPSERT` depending on
  // its config. Ack every other event with 200 so it isn't retried.
  const event = (body.event ?? '').toLowerCase().replace('_', '.');
  if (event !== 'messages.upsert') {
    return NextResponse.json({ ok: true, ignored: body.event ?? 'unknown' });
  }
  if (!body.instance) {
    return NextResponse.json({ error: 'missing_instance' }, { status: 400 });
  }

  const { data: config, error: configError } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('*')
    .eq('instance_name', body.instance)
    .eq('api_type', 'evolution')
    .maybeSingle();
  if (configError || !config) {
    return NextResponse.json({ error: 'unknown_instance' }, { status: 404 });
  }

  const presented = request.headers.get('apikey') || body.apikey || '';
  let expected = '';
  try {
    expected = config.access_token ? decrypt(config.access_token) : '';
  } catch {
    expected = '';
  }
  if (!presented || !expected || !safeEqual(presented, expected)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const items = Array.isArray(body.data)
    ? body.data
    : body.data
      ? [body.data]
      : [];

  // Ack fast, process after the response (same reasoning as the Meta route).
  after(async () => {
    for (const item of items) {
      const translated = toMetaMessage(item);
      if (!translated) continue;
      try {
        await processMessage(
          translated.message,
          translated.contact,
          config.account_id,
          config.user_id,
          // No Meta token: Evolution media isn't fetched (see evolution-inbound).
          '',
          false
        );
      } catch (err) {
        console.error('[evolution-webhook] processMessage failed:', err);
      }
    }
  });

  return NextResponse.json({ status: 'received' });
}
