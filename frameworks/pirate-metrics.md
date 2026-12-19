---
title: Pirate metrics (AARRR)
aliases: aarrr, pirate metrics, acquisition activation retention referral revenue
category: metrics
credit: Dave McClure
reference: Dave McClure, "Startup Metrics for Pirates" (2007 talk)
---
# Pirate metrics (AARRR)

## What it is
A funnel view of a product's lifecycle in five stages: acquisition, activation, retention, referral and revenue. One or two metrics per stage show where users are lost.

## When to use it
When a team needs a first map of where growth is leaking, before investing in any one stage.

## How to apply it
Define one event per stage and count unique users reaching it in a period. Find the stage with the largest proportional loss and work there. Fix retention before spending on acquisition.

## Watch out for
Treating the stages as a strict sequence for every product. Counting events instead of users, which hides the drop.

## In this server
`analyze_funnel` computes step conversion from event rows and names the biggest drop.
