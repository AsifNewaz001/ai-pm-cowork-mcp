---
title: Cohort retention
aliases: cohort, retention curve, cohort analysis
category: metrics
credit: Standard practice in product analytics; no single originator
---
# Cohort retention

## What it is
Grouping users by when they started and tracking what share of each group is still active in each later period. The shape of the curve shows whether the product keeps people: a curve that flattens means a retained core, one that falls to zero means none.

## When to use it
To judge product-market fit, and to see whether a change improved retention for the users who arrived after it.

## How to apply it
Define active with one meaningful event, not a login. Group by first activity week or month. Compare the same period number across cohorts, and only for cohorts old enough to have reached it.

## Watch out for
Averaging in cohorts that are too young, which makes retention look worse. Reading noise in small cohorts as a trend.

## In this server
`analyze_retention` builds the table from activity rows and averages only the cohorts that could have reached each period.
