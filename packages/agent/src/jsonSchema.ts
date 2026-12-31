import { z } from 'zod';

type JsonSchema = Record<string, unknown>;

/**
 * Converts the subset of Zod the agent tools use into the JSON Schema a model
 * provider expects. The Zod schema stays the source of truth: every tool
 * validates its arguments with it before doing anything.
 */
export function toJsonSchema(schema: z.ZodTypeAny): JsonSchema {
  const out = convert(schema);
  return out;
}

// ── Outlines (K4) ────────────────────────────────────────────────────────────
// Full JSON Schema for a deep object such as a metric config takes thousands of
// characters, and every tool call sends it again. A part marked with
// `outlined()` goes to the model as one line instead, e.g.
// `{field: string, aggregation: count|sum, groupBy?: string}`. Zod still checks
// the arguments, and a mistake goes back to the model as an error to fix.

const OUTLINED = new WeakMap<z.ZodTypeAny, string | undefined>();
const OUTLINE_OUTPUT = new WeakSet<JsonSchema>();

/**
 * Sends this part of a tool's arguments to the model as a one-line outline.
 * With a name, an outline that contains it says the name and defines it once
 * at the end, e.g. `filters?: Filter[]; Filter = {field: string, ...}`.
 */
export function outlined<T extends z.ZodTypeAny>(schema: T, name?: string): T {
  OUTLINED.set(schema, name);
  return schema;
}

/** A one-line, TypeScript-like outline of a schema. Notes are each field's description, in brackets. */
export function outline(schema: z.ZodTypeAny, notes = true): string {
  const defs = new Map<string, string>();
  const body = render(schema, true);
  return [body, ...[...defs].map(([name, text]) => `${name} = ${text}`)].join('; ');

  function render(node: z.ZodTypeAny, top: boolean): string {
    const name = top ? undefined : OUTLINED.get(node);
    if (name) {
      if (!defs.has(name)) {
        defs.set(name, '');
        defs.set(name, render(node, true));
      }
      return name;
    }
    const def = node._def as { typeName: string };
    const note = (text: string) => (notes && !top && node.description ? `${text} (${node.description})` : text);
    switch (def.typeName) {
      case 'ZodObject': {
        const shape = (node as z.ZodObject<z.ZodRawShape>).shape;
        const parts = Object.entries(shape).map(([key, value]) => `${key}${value.isOptional() ? '?' : ''}: ${render(value, false)}`);
        return note(`{${parts.join(', ')}}`);
      }
      case 'ZodString':
        return note('string');
      case 'ZodNumber':
        return note((node as z.ZodNumber)._def.checks.some((c) => c.kind === 'int') ? 'integer' : 'number');
      case 'ZodBoolean':
        return note('boolean');
      case 'ZodEnum':
        return note((node as z.ZodEnum<[string, ...string[]]>).options.join('|'));
      case 'ZodLiteral':
        return note(JSON.stringify((node as z.ZodLiteral<unknown>).value));
      case 'ZodArray':
        return note(`${render((node as z.ZodArray<z.ZodTypeAny>).element, false)}[]`);
      case 'ZodUnion':
        return note((node as z.ZodUnion<[z.ZodTypeAny, ...z.ZodTypeAny[]]>).options.map((o) => render(o, false)).join(' | '));
      case 'ZodRecord':
        return note('object');
      case 'ZodNullable':
        return note(`${render((node as z.ZodNullable<z.ZodTypeAny>).unwrap(), top)}|null`);
      case 'ZodOptional':
        return note(render((node as z.ZodOptional<z.ZodTypeAny>).unwrap(), top));
      case 'ZodDefault':
        return note(render((node as z.ZodDefault<z.ZodTypeAny>)._def.innerType, top));
      case 'ZodEffects':
        return note(render((node as z.ZodEffects<z.ZodTypeAny>).innerType(), top));
      default:
        return note('any');
    }
  }
}

function outlineJson(schema: z.ZodTypeAny): JsonSchema {
  // The schema's own description leads; the outline follows.
  const json: JsonSchema = { type: 'object', description: [schema.description, `Shape: ${outline(schema)}`].filter(Boolean).join('. ') };
  OUTLINE_OUTPUT.add(json);
  return json;
}

/** A wrapper's description goes before an outline instead of replacing it. */
function wrap(schema: z.ZodTypeAny, inner: JsonSchema): JsonSchema {
  if (!schema.description) return inner;
  if (OUTLINE_OUTPUT.has(inner)) {
    const json = { ...inner, description: `${schema.description}. ${inner.description as string}` };
    OUTLINE_OUTPUT.add(json);
    return json;
  }
  return { ...inner, description: schema.description };
}

function withDescription(schema: z.ZodTypeAny, json: JsonSchema): JsonSchema {
  return schema.description ? { ...json, description: schema.description } : json;
}

function convert(schema: z.ZodTypeAny): JsonSchema {
  if (OUTLINED.has(schema)) return outlineJson(schema);
  const def = schema._def as { typeName: string };
  switch (def.typeName) {
    case 'ZodObject': {
      const shape = (schema as z.ZodObject<z.ZodRawShape>).shape;
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      for (const [key, value] of Object.entries(shape)) {
        properties[key] = convert(value);
        if (!value.isOptional()) required.push(key);
      }
      return withDescription(schema, {
        type: 'object',
        properties,
        ...(required.length ? { required } : {}),
      });
    }
    case 'ZodString':
      return withDescription(schema, { type: 'string' });
    case 'ZodNumber': {
      const checks = (schema as z.ZodNumber)._def.checks;
      const isInt = checks.some((c) => c.kind === 'int');
      return withDescription(schema, { type: isInt ? 'integer' : 'number' });
    }
    case 'ZodBoolean':
      return withDescription(schema, { type: 'boolean' });
    case 'ZodEnum':
      return withDescription(schema, { type: 'string', enum: (schema as z.ZodEnum<[string, ...string[]]>).options });
    case 'ZodLiteral':
      return withDescription(schema, { const: (schema as z.ZodLiteral<unknown>).value });
    case 'ZodArray':
      return withDescription(schema, { type: 'array', items: convert((schema as z.ZodArray<z.ZodTypeAny>).element) });
    case 'ZodUnion':
      return withDescription(schema, {
        anyOf: ((schema as z.ZodUnion<[z.ZodTypeAny, ...z.ZodTypeAny[]]>).options).map(convert),
      });
    case 'ZodRecord':
      return withDescription(schema, { type: 'object' });
    case 'ZodOptional':
    case 'ZodNullable':
      return wrap(schema, convert((schema as z.ZodOptional<z.ZodTypeAny>).unwrap()));
    case 'ZodDefault':
      return wrap(schema, convert((schema as z.ZodDefault<z.ZodTypeAny>)._def.innerType));
    case 'ZodEffects':
      return wrap(schema, convert((schema as z.ZodEffects<z.ZodTypeAny>).innerType()));
    default:
      return withDescription(schema, {});
  }
}
