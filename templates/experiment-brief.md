# Experiment: {name}

Owner: {name} | Planned start: {date}

## Hypothesis
If we {change}, then {metric} will {move} because {reason}.

## Primary metric
One metric. Baseline today: {value}. Smallest effect worth acting on: {value}.

## Guardrail metrics
Metrics that must not get worse.

## Design
Groups and traffic split. Who is eligible. Sample size per group and expected duration (from plan_experiment).

## Decision rule, written before the test starts
- Ship if: ...
- Do not ship if: ...
- Run longer if: ...

## Result
Filled in afterwards from analyze_experiment: sample ratio check, effect with confidence interval, guardrails, decision.
