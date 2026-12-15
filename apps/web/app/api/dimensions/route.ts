import { NextRequest, NextResponse } from 'next/server';
import { addDimensionAlias, getDimensionSettings, linkDimensionField } from '@koora/analytics';
import { dimensionWriteSchema, parseBody } from '@/lib/validation';
import { requireOrgUser, requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { dimensionErrorResponse } from './errors';

/** The organisation's shared dimensions (F3.3): linked fields, fields that could be linked, and aliases. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ dimensions: await getDimensionSettings(user.organisationId) });
}

/** Links a field to a dimension, or adds an alias for one of its values. */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, dimensionWriteSchema);
  if ('error' in parsed) return parsed.error;
  const body = parsed.data;
  try {
    if (body.kind === 'link') {
      const link = await linkDimensionField(user.organisationId, body.dimension, body.fieldKey);
      await audit(user, 'dimension.update', { type: 'dimension', id: link.id, label: body.dimension }, { linked: body.fieldKey });
      return NextResponse.json({ link }, { status: 201 });
    }
    const alias = await addDimensionAlias(user.organisationId, body.dimension, body.alias, body.canonical);
    await audit(user, 'dimension.update', { type: 'dimension', id: alias.id, label: body.dimension }, {
      alias: alias.alias,
      means: alias.canonical,
    });
    return NextResponse.json({ alias }, { status: 201 });
  } catch (err) {
    return dimensionErrorResponse(err);
  }
}
