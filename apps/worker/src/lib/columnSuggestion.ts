// ── Canonical field definitions ───────────────────────────────────────────────

export const CANONICAL_FIELDS = [
  'fullName',
  'email',
  'department',
  'jobTitle',
  'level',
  'employmentType',
  'status',
  'startDate',
  'endDate',
  'location',
  'externalId',
  'managerId',
] as const;

const ALIASES: Record<string, string> = {
  name: 'fullName',
  'full name': 'fullName',
  'employee name': 'fullName',
  'full_name': 'fullName',
  'hire date': 'startDate',
  'hired on': 'startDate',
  'hire_date': 'startDate',
  'start date': 'startDate',
  'start_date': 'startDate',
  'termination date': 'endDate',
  'termination_date': 'endDate',
  'end date': 'endDate',
  'end_date': 'endDate',
  'term date': 'endDate',
  team: 'department',
  title: 'jobTitle',
  'job title': 'jobTitle',
  'job_title': 'jobTitle',
  position: 'jobTitle',
  'emp type': 'employmentType',
  'emp_type': 'employmentType',
  'employment type': 'employmentType',
  'employment_type': 'employmentType',
  type: 'employmentType',
  'employee id': 'externalId',
  'employee_id': 'externalId',
  'emp id': 'externalId',
  'emp_id': 'externalId',
  id: 'externalId',
  manager: 'managerId',
  'manager id': 'managerId',
  'manager_id': 'managerId',
  'reports to': 'managerId',
  'reports_to': 'managerId',
  department: 'department',
  email: 'email',
  'work email': 'email',
  'work_email': 'email',
  location: 'location',
  office: 'location',
  level: 'level',
  grade: 'level',
  status: 'status',
};

// ── String similarity helpers ─────────────────────────────────────────────────

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function similarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (na === nb) return 1;
  const maxLen = Math.max(na.length, nb.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(na, nb) / maxLen;
}

export function suggestCanonical(sourceField: string): { field: string | null; confidence: number } {
  const lower = sourceField.toLowerCase().trim();

  if (ALIASES[lower]) return { field: ALIASES[lower], confidence: 1.0 };

  const normSource = normalize(lower);
  for (const [alias, canonical] of Object.entries(ALIASES)) {
    if (normalize(alias) === normSource) return { field: canonical, confidence: 1.0 };
  }

  let bestField: string | null = null;
  let bestScore = 0;
  for (const canonical of CANONICAL_FIELDS) {
    const score = similarity(sourceField, canonical);
    if (score > bestScore) {
      bestScore = score;
      bestField = canonical;
    }
  }

  if (bestScore >= 0.6) return { field: bestField, confidence: Math.round(bestScore * 100) / 100 };
  return { field: null, confidence: 0 };
}
