---
title: Pre-mortem
aliases: premortem, pre mortem
category: planning
credit: Gary Klein
reference: Gary Klein, "Performing a Project Premortem", Harvard Business Review, https://hbr.org/2007/09/performing-a-project-premortem
---
# Pre-mortem

## What it is
An exercise held before a project starts: the team imagines it has already failed, and each person writes down why. It makes it safe to voice doubts that a normal risk review suppresses.

## When to use it
Before committing to a launch date or a large build, while the plan can still change.

## How to apply it
State that the project has failed badly. Give everyone a few minutes to write reasons on their own. Collect one reason per person in turn until the list is exhausted. Pick the most likely and most damaging, and add a prevention or an early warning for each to the plan.

## Watch out for
Running it after the plan is frozen. Letting the most senior person speak first.

## In this server
The `pre_mortem` prompt runs the exercise and passes the preventions to `create_execution_plan`.
