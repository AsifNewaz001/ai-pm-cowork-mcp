---
title: Kano model
aliases: kano
category: discovery
credit: Noriaki Kano
reference: Kano model, https://en.wikipedia.org/wiki/Kano_model
---
# Kano model

## What it is
A way to sort features by how they affect satisfaction. Basic needs cause anger when missing and no delight when present. Performance needs satisfy in proportion to how well they are done. Delighters are not expected, so they please when present and are not missed when absent.

## When to use it
When deciding what a first version must contain, or why a feature the team is proud of did not move satisfaction.

## How to apply it
For each feature ask two questions: how would you feel if it were there, and how would you feel if it were not. The pair of answers places the feature in a category. Ask real users, not the team.

## Watch out for
Categories move over time: yesterday's delighter is today's basic need. A small sample can put a feature in the wrong category.

## In this server
`analyze_survey` handles NPS and CSAT; a Kano study needs its own paired-question survey, which you can then summarise with `synthesize_feedback`.
