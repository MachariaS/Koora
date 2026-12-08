# Koora roadmap

What's planned next, roughly in priority order. For what's already shipped, see [CHANGELOG.md](../CHANGELOG.md).

## Now: launch and stability

| # | Feature | Why |
|---|---|---|
| 1 | Go live (Vercel + Heroku + R2) | See [deployment.md](deployment.md) |
| 2 | Sentry error tracking + GitHub Actions CI | Know when something breaks for a customer |
| 3 | Insight notifications (email / Slack) | The weekly anomaly scan already finds changes but only writes them to the server log |

## Next: core product

| # | Feature | Why |
|---|---|---|
| 4 | BambooHR connector | Most common HR system at small and mid-sized companies; already marked "Coming soon" |
| 5 | Scheduled connector syncs | Sources only refresh when someone clicks Sync |
| 6 | Team roles and invites | Admin and Viewer roles; control who sees salary data |
| 7 | Export and share | PDF/CSV export, shareable dashboard links |
| 8 | Large file uploads | Presigned uploads directly to R2 to lift the 4 MB limit |
| 9 | Lever and Workday connectors | Workday matters for enterprise customers |
| 10 | Billing (Stripe) | Free trial → paid plans |

---

## Later: Employee voice and organisation health

Today Koora shows **what** is happening (headcount, hires, attrition). These two features add **why**: what employees actually think and feel, and how healthy the organisation is overall.

### A. Feedback forms and surveys

Let HR teams create forms, send them to employees, and get AI-generated insights from the answers.

**Building forms**
- Question types: rating (1–5), agree/disagree scale, eNPS ("How likely are you to recommend working here?", 0–10), multiple choice, and open text.
- Ready-made templates: engagement survey, monthly pulse (3–5 questions), eNPS, onboarding (30/60/90 days), exit survey, manager feedback.
- Recurring schedules, e.g. a pulse on the first Monday of every month.

**Collecting responses**
- Shareable link, email invites, and later Slack/Teams.
- Anonymous or identified mode, chosen per survey.
- **Anonymity protection:** results for a group (e.g. a department) are hidden until it has at least 5 responses, so no individual can be identified.
- Response-rate tracking and automatic reminders.

**Insights**
- Scores by department, location, level and tenure, joined with the employee data Koora already holds.
- AI analysis of open-text answers: common themes ("workload", "career growth", "manager support"), sentiment, and a short summary per question.
- Change since the last survey, and comparison between teams.
- Copilot can answer questions such as "What are Engineering's biggest complaints this quarter?"
- New dashboard widgets: eNPS, engagement score, response rate, top themes.

### B. Organisation health (people happiness)

A single view, plus a health score, that combines survey results with HR data to show whether the organisation is in good shape and where the problems are.

**Signals combined into the score**

| From surveys | From HR data (already in Koora) |
|---|---|
| Engagement score | Attrition rate, especially early leavers (< 1 year) |
| eNPS | Hiring vs departures balance |
| Sentiment of open-text answers | Time since last promotion or raise |
| Manager feedback | Manager span of control |
| Response rate (low participation is itself a signal) | Tenure distribution |

**What users see**
- An overall health score with its trend, broken down into the signals above.
- A department heatmap showing which teams are healthy and which are at risk.
- **Early warnings:** e.g. "Sales engagement dropped 18 points and two people resigned this month." This reuses the existing weekly anomaly scan.
- Links between feelings and outcomes, e.g. teams with low "career growth" scores losing people faster.
- Suggested actions written by AI, e.g. "Run stay interviews in Customer Success."

### How it fits the current codebase
- **Database:** new models for `Survey`, `SurveyQuestion`, `SurveyResponse`, `SurveyAnswer` and `HealthSnapshot`. Responses link to `Employee` only when the survey is identified.
- **Public form pages:** respondents don't need a Koora login; they use a signed, single-use link.
- **AI:** reuses `packages/ai` (Groq → Gemini) for theme extraction and summaries. Text analysis runs as a worker job after a survey closes.
- **Analytics:** new metrics in `@koora/analytics` so surveys show up in Custom Metric Cards and dashboard widgets automatically.
- **Privacy:** consent notice on every form, the 5-response minimum, separate storage for anonymous responses, and compliance with data protection law (e.g. Kenya's Data Protection Act, GDPR).

### Suggested order
1. Form builder + link sharing + anonymous responses + basic results
2. Templates (pulse, eNPS, exit) + AI theme and sentiment analysis
3. Survey widgets on dashboards + Copilot access
4. Organisation health score, department heatmap and early warnings
