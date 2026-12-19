import { NextRequest, NextResponse } from 'next/server';
import { createDatasetLink, getMetricFields, isKnownModel, joinFields, listDatasetLinks, modelLabelFor } from '@koora/analytics';
import { datasetLinkSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { datasetLinkErrorResponse } from './errors';

/** The organisation's links between datasets (D1.4), and the fields datasets can be matched on. */
export async function GET() {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const [links, fields] = await Promise.all([listDatasetLinks(user.organisationId), getMetricFields(user.organisationId)]);
  const models = [...new Set(Object.values(fields).map((f) => f.model))].filter((m) => isKnownModel(m, fields));
  return NextResponse.json({
    links,
    datasets: models
      .map((m) => ({ entity: m, label: modelLabelFor(m, fields), fields: joinFields(m, fields).map(({ key, label }) => ({ key, label })) }))
      .filter((d) => d.fields.length),
  });
}

export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, datasetLinkSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const { link, check } = await createDatasetLink(user.organisationId, user.id, parsed.data.a, parsed.data.b);
    await audit(
      user,
      'dataset_link.update',
      { type: 'dataset_link', id: link.id, label: `${check.from.dataset} to ${check.to.dataset}` },
      { created: true, from: link.fromField, to: link.toField, matchPercent: check.matchPercent },
    );
    return NextResponse.json({ id: link.id, check }, { status: 201 });
  } catch (err) {
    return datasetLinkErrorResponse(err);
  }
}
