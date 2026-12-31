// Which tools one agent request gets (K4). Every tool definition is sent on
// every model call, and all of them together are far more than a free AI plan
// allows per minute, so a request gets a small core plus the tools its words
// call for. Each tool's guidance travels with it, so the prompt shrinks too.
// A request whose words match nothing gets the tools for adding a card and
// checking a number, or, on a picked card, the tool for editing it.

export interface ToolChoiceInput {
  prompt: string;
  /** The last reply, so "yes, add them" after a suggestion still gets what it needs. */
  lastReply?: string;
  /** The person picked a card. */
  focus: boolean;
  /** The request carries on from changes not applied yet. */
  pending: boolean;
}

/** Sent with every request. */
export const CORE_TOOLS = ['get_dashboard', 'list_metrics', 'describe_fields', 'find_values'] as const;

/** For a request whose words match nothing below. */
const FALLBACK_TOOLS = ['add_widget', 'run_metric'];

const WHEN: Array<{ tools: string[]; words: RegExp }> = [
  {
    tools: ['add_widget'],
    words: /\b(add|show|chart|graph|plot|card|kpi|widget|table|build|create|pin|yes|please|go ahead|do it|visuali[sz]e|display|heat ?map|funnel|gauge|tree ?map|waterfall|bridge|cohorts?|retention|histogram|box ?plot|scatter( ?plot)?|spread|distribution|track|swap|replace|instead|board pack|dashboard (about|for|on))\b/i,
  },
  {
    tools: ['update_widget'],
    words: /\b(make|edit|update|rename|title|resize|bigger|smaller|wider|taller|colou?r|sort|order|target|goal|monthly|weekly|quarterly|daily|yearly|instead|only|switch|turn|tidy|fix|improve|clean|chart type|as an? (bar|line|donut|table|pie|column|heat ?map|funnel|gauge|tree ?map|histogram|box ?plot|scatter( ?plot)?)|heat ?map|funnel|gauge|tree ?map|histogram|box ?plot|scatter|show (it|them|this))\b/i,
  },
  { tools: ['remove_widget'], words: /\b(remove|delete|drop|get rid|tidy|clean|replace|swap|instead of|duplicates?)\b/i },
  { tools: ['reorder_widgets'], words: /\b(reorder|re-order|order|move|rearrange|arrange|tidy|to the top|first|layout)\b/i },
  { tools: ['create_dashboard'], words: /\b(new dashboard|board pack|create (a |an )?\w* ?dashboard|build (a |an |me a )?\w* ?dashboard|dashboard (about|for|on))\b/i },
  { tools: ['run_metric'], words: /\?|\b(how many|how much|what is|what's|what are|which|check|number|count|total|compare|biggest|highest|lowest)\b/i },
  { tools: ['propose_metric'], words: /\b(keep|save|registry|propose|approved?|new metric|define)\b/i },
  { tools: ['schedule_report'], words: /\b(e-?mail|send|schedule|every (week|month|monday|day)|report to)\b/i },
  { tools: ['explain_change'], words: /\b(why|explain|changed?|drop(ped)?|rise|rose|spike|fell|fall|increase[ds]?|decrease[ds]?|jump(ed)?)\b/i },
  { tools: ['audit_dashboard'], words: /\b(tidy|improve|audit|check|clean|fix|review|better)\b/i },
  { tools: ['suggest_metrics'], words: /\b(else|track|missing|suggest|recommend|ideas?|should i|add them|add those)\b/i },
  { tools: ['check_data_quality'], words: /\b(quality|gaps?|missing data|problems?|incomplete|issues?|blank|errors?)\b/i },
  { tools: ['list_datasets'], words: /\b(sources?|datasets?|connected|records|imports?|what data)\b/i },
];

/** The tool names for one request: the core, plus whatever the request's words call for. */
export function chooseTools(input: ToolChoiceInput): Set<string> {
  const chosen = new Set<string>(CORE_TOOLS);
  const text = `${input.prompt}\n${input.lastReply ?? ''}`;
  let matched = false;
  for (const { tools, words } of WHEN) {
    if (!words.test(text)) continue;
    matched = true;
    tools.forEach((t) => chosen.add(t));
  }
  // On a picked card or carried-over changes, the edit tool is the natural one; otherwise fall back.
  if (input.focus || input.pending) chosen.add('update_widget');
  else if (!matched) FALLBACK_TOOLS.forEach((t) => chosen.add(t));
  if (input.pending) chosen.add('discard_pending_changes');
  return chosen;
}
