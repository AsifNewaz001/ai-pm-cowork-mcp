---
title: Weighted shortest job first
aliases: wsjf, cost of delay
category: prioritization
credit: Don Reinertsen, adopted by the Scaled Agile Framework
reference: Don Reinertsen, The Principles of Product Development Flow (2009); "WSJF", Scaled Agile Framework, https://framework.scaledagile.com/wsjf
---
# Weighted shortest job first

## What it is
A sequencing rule: do first the job with the highest cost of delay per unit of size. Cost of delay is estimated as business value plus time criticality plus risk reduction, and divided by job size.

## When to use it
When the question is the order of work that will all be done eventually, and some of it loses value if it waits (a deadline, a seasonal peak, a dependency).

## How to apply it
Score each component relative to the other items, usually on a Fibonacci scale, rather than in absolute terms. Divide by size. Re-score when a date moves.

## Watch out for
Relative scores are only meaningful within one scoring session. Large jobs always look bad, so split them before scoring rather than after.

## In this server
Use `prioritize_backlog` with method `wsjf`.
