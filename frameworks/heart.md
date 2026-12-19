---
title: HEART framework
aliases: heart, happiness engagement adoption retention task success
category: metrics
credit: Kerry Rodden, Hilary Hutchinson and Xin Fu at Google
reference: "Measuring the User Experience on a Large Scale", Google Research, https://research.google/pubs/measuring-the-user-experience-on-a-large-scale-user-centered-metrics-for-web-applications/
---
# HEART framework

## What it is
Five dimensions of user experience quality: happiness, engagement, adoption, retention and task success. Each is worked through goals, then signals, then metrics.

## When to use it
When a feature needs success measures beyond one conversion number, especially for a redesign where usage may not change but quality should.

## How to apply it
Pick the two or three dimensions that matter for this feature. For each, write the goal in words, the user behaviour that signals it, and the metric that counts that behaviour. Skip the dimensions that do not apply.

## Watch out for
Filling in all five boxes because they are there. Happiness measured only by a survey nobody answers.

## In this server
`analyze_survey` covers happiness, `analyze_retention` covers retention, `analyze_funnel` covers adoption and task success.
