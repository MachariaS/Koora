import { NextResponse } from 'next/server';
import { z } from 'zod';

// ── Shared schemas ────────────────────────────────────────────────────────────

export const widgetInstanceSchema = z.object({
  id: z.string().min(1),
  widgetType: z.string().min(1),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  config: z.record(z.unknown()),
});

export const layoutConfigSchema = z.object({
  widgets: z.array(widgetInstanceSchema),
});

export const insightsRequestSchema = z.object({
  type: z.enum(['explain', 'suggest', 'anomaly']),
  /** "explain" mode: the widget instance id of the card being explained. */
  cardId: z.string().optional(),
  /** "explain" mode: which dashboard layout the card lives on. */
  layoutId: z.string().optional(),
  /** "suggest" mode: the user's natural-language metric request. */
  prompt: z.string().trim().min(1).max(500).optional(),
});

export const airtableBasesSchema = z.object({
  apiKey: z.string().trim().min(1, 'Personal access token is required.'),
});

export const airtableTablesSchema = z.object({
  apiKey: z.string().trim().min(1, 'Personal access token is required.'),
  baseId: z.string().trim().min(1, 'baseId is required.'),
});

export const airtableConnectSchema = z.object({
  apiKey: z.string().trim().min(1, 'Personal access token is required.'),
  baseId: z.string().trim().min(1, 'baseId is required.'),
  tableIdOrName: z.string().trim().min(1, 'tableIdOrName is required.'),
  name: z.string().trim().optional(),
});

export const confirmMappingsSchema = z.object({
  mappings: z
    .array(
      z.object({
        fieldMappingId: z.string().min(1),
        canonicalField: z.string().max(60).nullable(),
        /** For a custom field (canonicalField "custom:<key>"): its label and type. */
        customLabel: z.string().trim().max(80).optional(),
        customType: z.enum(['string', 'number', 'date', 'enum']).optional(),
      }),
    )
    .min(1, 'mappings array is required.'),
});

/** Import a file as a custom dataset (F3.2): a new one, or rows added to an existing one. */
export const datasetImportSchema = z
  .object({
    datasetId: z.string().min(1).max(40).optional(),
    name: z.string().trim().min(1, 'Give the dataset a name.').max(60),
    description: z.string().trim().max(160).nullable().optional(),
    timeColumn: z.string().max(200).nullable(),
    grain: z.enum(['day', 'week', 'month', 'quarter', 'year']),
    columns: z
      .array(
        z.object({
          sourceField: z.string().min(1).max(200),
          label: z.string().trim().min(1).max(80),
          type: z.enum(['string', 'number', 'date', 'enum']),
          include: z.boolean(),
        }),
      )
      .min(1)
      .max(100),
  })
  .strict();

// ── Helper ────────────────────────────────────────────────────────────────────

export async function parseBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<{ data: z.infer<T> } | { error: NextResponse }> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return { error: NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 }) };
  }

  const result = schema.safeParse(json);
  if (!result.success) {
    return {
      error: NextResponse.json(
        { error: result.error.issues[0]?.message ?? 'Invalid request body.' },
        { status: 422 },
      ),
    };
  }

  return { data: result.data };
}
