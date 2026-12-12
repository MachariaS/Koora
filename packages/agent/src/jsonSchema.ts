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

function withDescription(schema: z.ZodTypeAny, json: JsonSchema): JsonSchema {
  return schema.description ? { ...json, description: schema.description } : json;
}

function convert(schema: z.ZodTypeAny): JsonSchema {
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
    case 'ZodNullable': {
      const inner = convert((schema as z.ZodOptional<z.ZodTypeAny>).unwrap());
      return schema.description ? { ...inner, description: schema.description } : inner;
    }
    case 'ZodDefault': {
      const inner = convert((schema as z.ZodDefault<z.ZodTypeAny>)._def.innerType);
      return schema.description ? { ...inner, description: schema.description } : inner;
    }
    case 'ZodEffects': {
      const inner = convert((schema as z.ZodEffects<z.ZodTypeAny>).innerType());
      return schema.description ? { ...inner, description: schema.description } : inner;
    }
    default:
      return withDescription(schema, {});
  }
}
