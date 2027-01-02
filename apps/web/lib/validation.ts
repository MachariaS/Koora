import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DATASET_PURPOSES, OTHER_PURPOSE } from '@koora/db/src/purpose';
import { targetSchema } from '@koora/agent/target';
import { visualSpecSchema } from '@koora/agent/visual';
import { filterValuesSchema } from '@/lib/widgets/query';

// ── Shared schemas ────────────────────────────────────────────────────────────

export const widgetInstanceSchema = z.object({
  id: z.string().min(1),
  widgetType: z.string().min(1),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  // Other options differ by widget type and are read defensively where they are used.
  config: z.object({ visual: visualSpecSchema.optional(), target: targetSchema.optional() }).passthrough(),
});

/** What a card shows, wherever it stands on a dashboard. */
export const alertCardSchema = widgetInstanceSchema.pick({ widgetType: true, config: true });

export const layoutConfigSchema = z.object({
  widgets: z.array(widgetInstanceSchema),
});

export const insightsRequestSchema = z.object({
  type: z.enum(['explain', 'suggest', 'anomaly']),
  /** "explain" mode: the widget instance id of the card being explained. */
  cardId: z.string().optional(),
  /** "explain" mode: which dashboard layout the card lives on. */
  layoutId: z.string().optional(),
  /** "explain" mode: the dashboard filters, so the explanation is about the number on screen. */
  filters: filterValuesSchema.pick({ from: true, to: true, departments: true, filters: true }).optional(),
  /** "explain" mode: one bar or point of the card, by its label. Without it the whole card is explained. */
  point: z.string().min(1).max(200).optional(),
  /** "suggest" mode: the user's natural-language metric request. */
  prompt: z.string().trim().min(1).max(500).optional(),
});

export const airtableBasesSchema = z.object({
  apiKey: z.string().trim().min(1, 'Personal access token is required.'),
});

export const airtableConnectSchema = z.object({
  apiKey: z.string().trim().min(1, 'Personal access token is required.'),
  baseId: z.string().trim().min(1, 'baseId is required.'),
});

const restParam = z.string().trim().min(1, 'Enter the parameter’s name.').max(60).regex(/^[A-Za-z0-9_.\-[\]]+$/, 'A parameter name has letters, numbers, _ . - [ ] only.');
const restPath = z.string().trim().max(200).regex(/^[^\s]*$/, 'A path has no spaces, such as data.items.');
const secret = (label: string) => z.string().trim().min(1, `${label} is required.`).max(4000);

/** Any REST API that answers with JSON (D1.3). Secrets are stored encrypted and never sent back. */
export const restApiConnectSchema = z.object({
  name: z.string().trim().max(120).optional(),
  url: z.string().trim().min(1, 'Enter the API’s address.').max(2000).url('Enter the full address, starting with https://').startsWith('https://', 'The address must start with https://'),
  auth: z.discriminatedUnion('type', [
    z.object({ type: z.literal('none') }),
    z.object({
      type: z.literal('header'),
      name: z.string().trim().min(1, 'Enter the header’s name.').max(60).regex(/^[A-Za-z0-9-]+$/, 'A header name has letters, numbers and - only.')
        .refine((n) => !['host', 'content-length', 'connection', 'transfer-encoding', 'cookie', 'accept-encoding'].includes(n.toLowerCase()), 'Koora sets that header itself.'),
      value: secret('The key'),
    }),
    z.object({ type: z.literal('query'), name: restParam, value: secret('The key') }),
    z.object({ type: z.literal('bearer'), token: secret('The token') }),
    z.object({ type: z.literal('basic'), username: z.string().trim().min(1, 'The user name is required.').max(200).regex(/^[^:]*$/, 'A user name cannot hold a colon.'), password: z.string().max(4000) }),
  ]),
  rowsPath: restPath.default(''),
  pagination: z.discriminatedUnion('type', [
    z.object({ type: z.literal('none') }),
    z.object({ type: z.literal('page'), param: restParam, start: z.number().int().min(0).max(1).default(1), sizeParam: restParam.optional(), size: z.number().int().min(1).max(10_000).optional() }),
    z.object({ type: z.literal('offset'), offsetParam: restParam, limitParam: restParam, limit: z.number().int().min(1).max(10_000) }),
    z.object({ type: z.literal('cursor'), param: restParam, cursorPath: restPath.min(1, 'Enter where the cursor is in the answer.') }),
    z.object({ type: z.literal('next'), nextPath: restPath.optional() }),
  ]),
});
export type RestApiConnectInput = z.infer<typeof restApiConnectSchema>;

/** An HR system connected by its ready-made template (F12). The route checks the keys against the template. */
export const templateConnectSchema = z.object({
  template: z.string().min(1).max(60),
  name: z.string().trim().max(120).optional(),
  keys: z.record(z.string().max(60), secret('Each key')),
});

/** A push API source (D1.3): only a name; the key is made by Koora. */
export const pushApiConnectSchema = z.object({
  name: z.string().trim().min(1, 'Give the source a name.').max(120),
});

/** Saves the setup of a workbook's tab without importing it (F4). */
const later = z.literal(true).optional();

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
  later,
});

/** Import a file as a custom dataset (F3.2): a new one, or rows added to an existing one. */
// Mirrors DIMENSIONS in @koora/db, which this file cannot import (it runs in the browser too).
export const dimensionSchema = z.enum(['department', 'location', 'month', 'employee', 'manager']);

/** Links a field to a shared dimension, or says one spelling of a value means another (F3.3). */
export const dimensionWriteSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('link'), dimension: dimensionSchema, fieldKey: z.string().min(1).max(200) }).strict(),
  z
    .object({
      kind: z.literal('alias'),
      dimension: dimensionSchema,
      alias: z.string().trim().min(1, 'Enter the spelling to match.').max(120),
      canonical: z.string().trim().min(1, 'Enter the value it means.').max(120),
    })
    .strict(),
]);

// ── Calculated fields (D1.5) ──────────────────────────────────────────────────

const calculatedFieldParts = {
  label: z.string().trim().min(1, 'Give the field a name.').max(80),
  description: z.string().trim().max(300).nullable().optional(),
  formula: z.string().min(1, 'Write a formula first.').max(1_000, 'Keep the formula under 1,000 characters.'),
};
const formulaEntity = z.string().min(1).max(60);

export const calculatedFieldCreateSchema = z.object({ entity: formulaEntity, ...calculatedFieldParts }).strict();
/** Changes a field, or puts a removed one back. */
export const calculatedFieldUpdateSchema = z.union([z.object({ restore: z.literal(true) }).strict(), z.object(calculatedFieldParts).strict()]);
export const formulaPreviewSchema = z.object({ entity: formulaEntity, formula: calculatedFieldParts.formula }).strict();
export const formulaSuggestSchema = z
  .object({ entity: formulaEntity, prompt: z.string().trim().min(1, 'Describe the field first.').max(500) })
  .strict();

// ── Links between datasets (D1.4) ─────────────────────────────────────────────

const joinKey = z.string().min(1).max(200);
/** Two fields to match. Which side is which is worked out from the data. */
export const datasetLinkSchema = z.object({ a: joinKey, b: joinKey }).strict();
export const datasetLinkRestoreSchema = z.object({ restore: z.literal(true) }).strict();

const roleColumn = z.string().min(1).max(60).optional();
const choiceValue = z.string().min(1).max(200);
const cardSetDataset = z.string().min(1).max(40);
/** What a dataset holds and which column is which (F5), or that it is none of the kinds Koora has cards for. */
export const cardSetSchema = z.discriminatedUnion('purpose', [
  z.object({ datasetId: cardSetDataset, purpose: z.literal(OTHER_PURPOSE) }).strict(),
  z
    .object({
      datasetId: cardSetDataset,
      purpose: z.enum(DATASET_PURPOSES),
      roles: z
        .object({
          columns: z
            .object({
              person: roleColumn, rating: roleColumn, period: roleColumn, date: roleColumn, amount: roleColumn,
              currency: roleColumn, frequency: roleColumn, days: roleColumn, type: roleColumn, status: roleColumn,
            })
            .strict(),
          low: z.number().finite().min(0, 'A low rating starts at 0 or above.').optional(),
          currency: choiceValue.optional(),
          frequency: choiceValue.optional(),
          taken: z.array(choiceValue).max(30).optional(),
        })
        .strict(),
      /** Make the dashboard too, rather than only saving the columns. */
      dashboard: z.boolean(),
    })
    .strict(),
]);

/** A question about which records have a problem (D3.4). */
export const dataQuestionSchema = z.object({ question: z.string().trim().min(3, 'Ask a question first.').max(300) }).strict();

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
          /** The shared dimension this column carries (F3.3). */
          dimension: dimensionSchema.nullable().optional(),
          /** Clean-up rules kept for this column (D3.4). */
          cleanup: z.object({ blanks: z.boolean().optional(), numbers: z.boolean().optional(), merge: z.boolean().optional() }).strict().optional(),
        }),
      )
      .min(1)
      .max(100),
    rowCleanup: z.object({ totals: z.boolean().optional(), duplicates: z.boolean().optional() }).strict().optional(),
    /** Suggested links the person kept (D3.4). */
    links: z.array(z.object({ sourceField: z.string().min(1).max(200), fieldKey: joinKey }).strict()).max(5).optional(),
    later,
  })
  .strict();

/** Jobs, applications or offers, with the column chosen for each field (K3). */
export const hiringImportSchema = z
  .object({
    kind: z.enum(['jobs', 'applications', 'offers']),
    columns: z.record(z.string().min(1).max(40), z.string().min(1).max(200)),
    later,
  })
  .strict();

// ── Helper ────────────────────────────────────────────────────────────────────

// ── Direct uploads (F3.8) ──────────────────────────────────────────────────────

const importFileName = z
  .string()
  .trim()
  .min(1, 'fileName is required.')
  .max(200)
  .refine((n) => /\.(csv|xlsx)$/i.test(n), 'Only .csv and .xlsx files are accepted.');

/** Content types browsers give CSV and Excel files (Windows reports CSV as an Excel type). */
export const UPLOAD_CONTENT_TYPES = [
  'text/csv',
  'text/plain',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
] as const;

export const uploadUrlSchema = z.object({
  fileName: importFileName,
  size: z.number().int().positive('The file is empty.'),
  contentType: z.enum(UPLOAD_CONTENT_TYPES, { errorMap: () => ({ message: 'Only .csv and .xlsx files are accepted.' }) }),
});

export const uploadCompleteSchema = z.object({
  fileKey: z.string().min(1).max(400),
  fileName: importFileName,
});

/** Tabs of a connected spreadsheet, or tables of an Airtable base, to read, each as people or as other data. */
export const sheetTabsSchema = z.object({
  tabs: z
    .array(z.object({ sheetId: z.union([z.number().int().nonnegative(), z.string().min(1).max(100)]), as: z.enum(['people', 'dataset']) }))
    .min(1, 'Choose at least one to read.')
    .max(20, 'Choose up to 20 at a time.')
    .refine((tabs) => new Set(tabs.map((t) => t.sheetId)).size === tabs.length, 'One was chosen twice.'),
  /** Set up together on one screen (F4): true for a new workbook, or the one these tabs join. */
  workbook: z.union([z.literal(true), z.string().min(1).max(60)]).optional(),
});

/** One change on the workbook review (F4). */
export const workbookChangeSchema = z.union([
  z
    .object({ importRunId: z.string().min(1).max(60), as: z.enum(['people', 'jobs', 'applications', 'offers', 'dataset', 'skip']) })
    .strict(),
  z
    .object({
      importRunId: z.string().min(1).max(60),
      link: z.object({ column: z.string().min(1).max(200), toRun: z.string().min(1).max(60) }).strict(),
      on: z.boolean(),
    })
    .strict(),
]);

export const workbookImportSchema = z.object({ again: z.boolean().optional() }).strict();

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

/** Deleting an organisation (F3.9): its name, typed out, confirms the request. */
export const deleteOrganisationSchema = z.object({
  confirmName: z.string().trim().min(1).max(200),
}).strict();
