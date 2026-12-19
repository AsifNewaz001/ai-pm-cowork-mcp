---
title: North star metric
aliases: north star, nsm
category: metrics
credit: Sean Ellis popularised the term; Amplitude's playbook formalised the method
reference: John Cutler and Jason Scherschligt, "The North Star Playbook", Amplitude, https://amplitude.com/books/north-star
---
# North star metric

## What it is
One metric that captures the value customers get from the product and that leads revenue rather than lagging it. It is surrounded by a small set of input metrics the team can move directly.

## When to use it
When teams are optimising different numbers, or when the main company metric is revenue and nobody can say which product change would move it.

## How to apply it
Write the value the product delivers in one sentence. Pick the measurable event that best shows a customer received it. Check that it rises before revenue does. Then name three to five inputs (breadth, depth, frequency, efficiency) and give each a team.

## Watch out for
A north star that is really revenue, or that one team can inflate without customers benefiting. Changing it every quarter defeats its purpose.

## In this server
Define the metric in the config under `metrics` so that `check_reported_numbers` can recompute it from raw records.
