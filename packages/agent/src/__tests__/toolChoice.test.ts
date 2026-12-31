import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildSystemPrompt } from '../agent';
import { outline, outlined, toJsonSchema } from '../jsonSchema';
import { chooseTools, CORE_TOOLS } from '../toolChoice';
import { buildTools, type AgentContext } from '../tools';

// K4: Groq's free plan allows 8,000 tokens a minute, and every model call in a
// run sends the prompt and the tool definitions again. These tests need no
// database: they only build definitions.

const ctx: AgentContext = { organisationId: 'org', layout: { widgets: [] }, proposals: [], orgMetrics: [], memberEmails: [], nextId: () => 'x' };
const ALL = buildTools(ctx);
const definitionChars = (names: Set<string>) =>
  ALL.filter((t) => names.has(t.name)).reduce(
    (n, t) => n + JSON.stringify({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }).length,
    0,
  );

/** The K4 "done when" request and the requests the agent panel suggests. */
const REQUESTS: Array<{ prompt: string; focus?: boolean }> = [
  { prompt: 'Add a bar chart of leavers by department for the last 12 months' },
  { prompt: 'Show exits by department and location for the last 12 months as a stacked bar' },
  { prompt: 'Build a board pack for Q4' },
  { prompt: 'What else should I track?' },
  { prompt: 'Tidy this dashboard' },
  { prompt: 'Why did headcount change in the last 90 days?' },
  { prompt: 'Make it monthly', focus: true },
  { prompt: 'Only full-time staff', focus: true },
  { prompt: 'Break it down by location too', focus: true },
];

describe('what one agent request sends (K4)', () => {
  it.each(REQUESTS)('keeps the fixed prompt and tool definitions under 12,000 characters: $prompt', ({ prompt, focus = false }) => {
    const chosen = chooseTools({ prompt, focus, pending: false });
    const fixed = buildSystemPrompt('My Dashboard', new Date('2027-01-01'), {}, chosen).length + definitionChars(chosen);
    expect(fixed).toBeLessThanOrEqual(12_000);
  });

  it('gives the leavers chart request only what it needs', () => {
    const chosen = chooseTools({ prompt: 'Add a bar chart of leavers by department for the last 12 months', focus: false, pending: false });
    expect([...chosen].sort()).toEqual([...CORE_TOOLS, 'add_widget'].sort());
  });

  it('adds the tools a request asks for', () => {
    const pick = (prompt: string, extra: Partial<{ focus: boolean; pending: boolean; lastReply: string }> = {}) =>
      chooseTools({ prompt, focus: false, pending: false, ...extra });
    expect(pick('Why did hires drop in March?').has('explain_change')).toBe(true);
    expect(pick('Why did hires drop in March?').has('update_widget')).toBe(false);
    expect(pick('Email this to the board every Monday').has('schedule_report')).toBe(true);
    expect(pick('Remove the funnel').has('remove_widget')).toBe(true);
    expect(['add_widget', 'remove_widget'].every((t) => pick('Swap attrition for hires').has(t))).toBe(true);
    expect(pick('Tidy this dashboard')).toEqual(new Set([...CORE_TOOLS, 'update_widget', 'remove_widget', 'reorder_widgets', 'audit_dashboard']));
    expect(pick('Any gaps in the data?').has('check_data_quality')).toBe(true);
    expect(pick('Keep this as a metric called Exits').has('propose_metric')).toBe(true);
    expect(pick('Build a board pack for Q4').has('create_dashboard')).toBe(true);
  });

  it('follows on from the last reply and the card being edited', () => {
    const afterSuggestions = chooseTools({ prompt: 'Yes, the first two', lastReply: 'Shall I add them?', focus: false, pending: false });
    expect(afterSuggestions.has('add_widget')).toBe(true);
    const onACard = chooseTools({ prompt: 'by county', focus: true, pending: false });
    expect(onACard.has('update_widget')).toBe(true);
    const carryingOn = chooseTools({ prompt: 'start over', focus: false, pending: true });
    expect(carryingOn.has('discard_pending_changes')).toBe(true);
  });

  it('falls back to adding a card and checking a number when the words match nothing', () => {
    const chosen = chooseTools({ prompt: 'leavers', focus: false, pending: false });
    expect(chosen.has('add_widget')).toBe(true);
    expect(chosen.has('run_metric')).toBe(true);
  });

  it("sends a tool's guidance only with the tool", () => {
    const withExplain = buildSystemPrompt(undefined, new Date('2027-01-01'), {}, ['explain_change']);
    const without = buildSystemPrompt(undefined, new Date('2027-01-01'), {}, []);
    expect(withExplain).toContain('call explain_change');
    expect(without).not.toContain('explain_change');
  });

  it('puts the fixed text first and the date and dashboard last', () => {
    const a = buildSystemPrompt('Board', new Date('2027-01-01'), {}, CORE_TOOLS);
    const b = buildSystemPrompt('People', new Date('2027-02-01'), { focus: { id: 'w1', title: 'Exits' } }, CORE_TOOLS);
    const shared = a.slice(0, a.indexOf('Today is'));
    expect(shared.length).toBeGreaterThan(1_000);
    expect(b.startsWith(shared)).toBe(true);
  });
});

describe('outlines (K4)', () => {
  const filter = outlined(z.object({ field: z.string(), operator: z.enum(['equals', 'in']) }), 'Filter');
  const config = outlined(
    z.object({
      field: z.string(),
      filters: z.array(filter).default([]),
      denominator: z.object({ filters: z.array(filter).optional() }).optional(),
      percent: z.boolean().optional().describe('true for a percentage'),
    }),
  );

  it('writes a deep shape as one line and defines a named part once', () => {
    expect(outline(config)).toBe(
      '{field: string, filters?: Filter[], denominator?: {filters?: Filter[]}, percent?: boolean (true for a percentage)}; Filter = {field: string, operator: equals|in}',
    );
  });

  it('sends the outline as the description of a plain object, after the field description', () => {
    const json = toJsonSchema(z.object({ metricConfig: config.optional().describe('A metric') })) as { properties: { metricConfig: { type: string; description: string } } };
    expect(json.properties.metricConfig.type).toBe('object');
    expect(json.properties.metricConfig.description).toMatch(/^A metric\. Shape: \{field: string/);
  });

  it('still checks the arguments in full', async () => {
    const tool = ALL.find((t) => t.name === 'run_metric')!;
    await expect(tool.execute({ metricConfig: { field: 'employee.count', aggregation: 'nonsense' } })).rejects.toThrow(/Invalid arguments at metricConfig.aggregation/);
  });
});
