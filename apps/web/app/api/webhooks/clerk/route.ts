import { headers } from 'next/headers';
import { Webhook } from 'svix';
import type { WebhookEvent } from '@clerk/nextjs/server';
import { prisma } from '@koora/db';

export async function POST(req: Request) {
  const secret = process.env.CLERK_WEBHOOK_SECRET;
  if (!secret) throw new Error('Missing CLERK_WEBHOOK_SECRET env var');

  const headerPayload = await headers();
  const svixId = headerPayload.get('svix-id');
  const svixTimestamp = headerPayload.get('svix-timestamp');
  const svixSignature = headerPayload.get('svix-signature');

  if (!svixId || !svixTimestamp || !svixSignature) {
    return new Response('Missing svix headers', { status: 400 });
  }

  const payload = await req.json();
  const body = JSON.stringify(payload);

  const wh = new Webhook(secret);
  let evt: WebhookEvent;

  try {
    evt = wh.verify(body, {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': svixSignature,
    }) as WebhookEvent;
  } catch {
    return new Response('Webhook verification failed', { status: 400 });
  }

  if (evt.type === 'user.created') {
    const { id, email_addresses, first_name, last_name, primary_email_address_id } = evt.data;
    const primary = email_addresses.find((e) => e.id === primary_email_address_id);

    try {
      await prisma.user.create({
        data: {
          clerkId: id,
          email: primary?.email_address ?? '',
          name: [first_name, last_name].filter(Boolean).join(' ') || null,
        },
      });
    } catch (e) {
      // P2002: the row already exists, either because the app created it on first visit or
      // because the Clerk production move linked an existing user. Acknowledge so Clerk
      // doesn't retry forever.
      if ((e as { code?: string }).code !== 'P2002') throw e;
    }
  }

  return new Response('OK', { status: 200 });
}
