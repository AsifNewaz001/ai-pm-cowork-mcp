# Methodology

Every formula and threshold the tools use, so a result can be checked by hand. The server contains no language model: given the same input it returns the same output.

## check_reported_numbers

1. Rows are cleaned in this order: rows outside the reporting period are dropped (when `date_field` and a period are given), rows matching `exclude` are dropped, then duplicate ids are dropped, keeping the first (when `id_field` is given).
2. Each claim's metric is recomputed on the cleaned rows.
3. A claim matches when `|reported - recomputed| / |recomputed| x 100 <= tolerance_pct` (default 1).
4. Otherwise it is **overstated** when the report looks better than the records show (reported is higher and higher is better, or reported is lower and lower is better) and **understated** in the opposite case.
5. To explain a mismatch, the metric is recomputed with exactly one kind of contamination left in (duplicates, out-of-period rows, excluded rows) and once with nothing cleaned. The first variant that reproduces the reported value within the tolerance is named as the likely cause.

Metric aggregations: `count` (rows), `distinct_count` (unique values of a field), `sum`, `avg`, `ratio` (rows matching the numerator filter divided by rows matching the denominator filter). Text comparisons ignore case and surrounding spaces. A value that is not a number is skipped by `sum` and `avg`, and the result says how many were skipped.

## analyze_experiment

- Conversion metrics: two-proportion z-test with a pooled standard error for the test, and an unpooled standard error for the confidence interval of the difference.
- Mean metrics: Welch's t-test from each group's mean, standard deviation and size, with Welch-Satterthwaite degrees of freedom.
- Several variants: each is tested at `alpha / number of variants` (Bonferroni).
- Sample ratio mismatch: chi-square goodness of fit of the group sizes against the planned split. It fails when p < 0.001, and then the verdict is "do not trust" whatever the metric shows.
- Smallest detectable difference: `(z(1 - alpha/2) + z(0.80)) x standard error`. Reported when a variant is not significant.
- Guardrails: a guardrail is breached when it moved in the bad direction with p < alpha.
- Verdict order: failed sample ratio check, then a win with a breached guardrail, then a significant win, then a significant loss, otherwise inconclusive.

## plan_experiment

- Conversion: `n = (z(1 - alpha/2) x sqrt(2 x p x (1 - p)) + z(power) x sqrt(p1(1 - p1) + p2(1 - p2)))^2 / (p1 - p2)^2` per group, where p is the mean of p1 and p2.
- Mean: `n = 2 x (z(1 - alpha/2) + z(power))^2 x sd^2 / delta^2` per group.
- With more than two groups alpha is divided by the number of comparisons with control.

## prioritize_backlog

- RICE: `reach x impact x confidence / effort`, confidence as a fraction.
- ICE: `impact x confidence x ease`.
- WSJF: `(business value + time criticality + risk reduction) / job size`.
- Weighted: `sum(weight x score) / sum(weights)`.
- Items with a missing input are listed and not scored.
- Close call: adjacent items whose scores differ by less than `close_call_pct` (default 10) of the higher score.
- Evidence flag: RICE confidence of 0.8 or more, or ICE confidence of 8 or more, with no `evidence` text.
- Cut line: items are taken in rank order until the next one would exceed `capacity`.

## score_decision_matrix

Weighted average per option. Robustness: the totals are recomputed with each criterion removed in turn, and the result is called fragile when any removal changes the winner. A margin under 5 percent of the winner's score is called small.

## synthesize_feedback

- A row counts for a theme when it contains one of the theme's keywords as a whole word or phrase, ignoring case. One row can count for several themes.
- `score = mentions x severity x 1.5 if the theme appears in two or more sources` (severity 1 to 5, default 3).
- Trend: the date range is split at its midpoint; rising when the later half has more than 1.25 times the earlier half's mentions, falling for the reverse, otherwise steady.
- Quotes prefer rows that match only this theme and several of its keywords, then the shortest. Emails, phone numbers (10 to 15 digits) and card numbers (13 to 19 digits passing the Luhn check) are replaced before quoting.
- Emerging phrases: two and three word phrases, after removing common words, that occur in at least two unmatched rows. A phrase is skipped when most of its rows are already covered by a phrase listed above it.
- Limits: keyword matching does not read sentiment or sarcasm. A thank-you that mentions "support" counts for a support theme. Read the quotes.

## analyze_survey

- NPS: percentage answering 9 or 10 minus percentage answering 0 to 6. Standard error `sqrt((p + d - (p - d)^2) / n)`, normal 95 percent interval.
- CSAT: share of answers at or above `csat_satisfied_from`, Wilson 95 percent interval.
- Segments under `min_responses` (default 30) are flagged. Two segments are called different only when their intervals do not overlap, which is a conservative rule.

## analyze_funnel and analyze_retention

- Funnel from event rows: a user counts at a step only if they reached every earlier step. Order in time is not checked.
- Retention: a user's cohort is the period of their first row. Retention in period k is the share of the cohort with at least one row in that period. Weeks start on Monday, in UTC. The average for period k is weighted by cohort size and uses only cohorts old enough to have reached period k.

## size_market, calculate_unit_economics, grade_okrs

- Bottom-up TAM: `customers x yearly revenue per customer`. SAM: `TAM x serviceable share`. SOM: `SAM x obtainable share`. An obtainable share above 20 percent is flagged. When both methods are given, a ratio above 2 between their SAM figures is flagged.
- LTV: `monthly revenue per customer x gross margin / monthly churn`. Payback: `CAC / (monthly revenue per customer x gross margin)`. The thresholds (ratio of 3, payback of 12 months) are common rules of thumb and are labelled as such.
- Key result progress: `(current - start) / (target - start)`, limited to 0 to 1. Objective score: weighted mean of its key results. 0.7 and above is on track, 0.4 to 0.7 at risk, below 0.4 off track.

## review_document

Starts at 100 and subtracts. Every deduction is listed in the result.

| Check | Points |
| --- | --- |
| A required section is missing | 10 each |
| A required section is mentioned but has no heading | 3 each |
| A required phrase is missing | 5 each |
| A forbidden phrase is present | 5 each, at most 20 |
| The success metrics section has no number | 10 |
| The success metrics section has one number and no baseline (no "from X to Y", "baseline", "currently" or "today") | 5 |
| No success metrics section, and no sentence anywhere with a number and a target word | 8 |
| The timeline section has no date, month, quarter, week number or duration | 8 |
| Vague wording in three or more sentences that carry no number | 1 each, at most 8 |
| Placeholders (TBD, TBC, TODO) | 3 each, at most 15 |
| Nobody is assigned as an owner | 5 |

A heading alone earns nothing for the two sections that carry commitments: success metrics must contain a number, and the timeline must contain a date. Ownership counts only when someone is assigned ("Owner: Sam", "owned by the payments team", "Sam is responsible for", or a filled Owner column in a table). A question about who owns something, an owner left as TBD, and anything under an open-questions heading do not count.

The review checks structure and precision. A document can score 100 and still describe a bad idea.

## check_claims_against_evidence and check_math

- A sentence with a number passes when every number in it appears as a number in the evidence text (1,200 equals 1200; 12 does not match 120). Leading list numbering is ignored.
- Arithmetic is checked only where it is written out: `a + b = c` (also minus, times, divided by), `p% of b = c`, and `from a to b ... p% increase` (or decrease). Percentage changes allow half a percentage point for rounding.

## create_execution_plan

Initiatives are ordered so that dependencies come first. Each owner works on one initiative at a time. An initiative starts when its owner is free and everything it depends on has finished. Initiatives with no owner share one queue.

## run_pm_council

The first call returns the lenses and their questions. The second call tallies the ratings you supply: a lens prefers the option it scored highest (a tie counts as split), the recommendation is the option preferred by the most lenses, ties broken by average score. The result is called contested when fewer than half the lenses prefer the winner or its average leads by less than 0.3.

## Knowledge add-on

BM25 ranking (k1 = 1.5, b = 0.75) over passages split at second-level headings. A document's title, aliases and heading are counted three times.
