import { NextRequest, NextResponse } from 'next/server';
import {
  cancelOwnerTransfer,
  ownerTransferResponseSchema,
  ownerTransferSchema,
  requestOwnerTransfer,
  respondToOwnerTransfer,
  type OwnerTransfer,
} from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

// Ownership transfer (O3): the Owner offers the organisation to an Admin
// (POST), may withdraw the offer (DELETE), and the Admin accepts or declines
// it (PATCH). On accept the old Owner becomes an Admin.

const target = (t: OwnerTransfer) => ({ type: 'member', id: t.toUserId, label: t.toName ?? undefined });

export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, ownerTransferSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const transfer = await requestOwnerTransfer(user, parsed.data.userId);
    await audit(user, 'team.owner_transfer_request', target(transfer));
    return NextResponse.json({ ownerTransfer: transfer }, { status: 201 });
  } catch (err) {
    return teamErrorResponse(err);
  }
}

export async function DELETE() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  try {
    const transfer = await cancelOwnerTransfer(user);
    await audit(user, 'team.owner_transfer_cancel', target(transfer));
    return NextResponse.json({ ownerTransfer: null });
  } catch (err) {
    return teamErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, ownerTransferResponseSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const transfer = await respondToOwnerTransfer(user, parsed.data.accept);
    await audit(user, parsed.data.accept ? 'team.owner_transfer_accept' : 'team.owner_transfer_decline', {
      type: 'member',
      id: transfer.fromUserId,
      label: transfer.fromName ?? undefined,
    });
    return NextResponse.json({ accepted: parsed.data.accept });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
