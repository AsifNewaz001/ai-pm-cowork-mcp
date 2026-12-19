---
title: ICE scoring
aliases: ice, impact confidence ease
category: prioritization
credit: Sean Ellis, who popularised it for growth experiments
reference: Described in Sean Ellis and Morgan Brown, Hacking Growth (2017)
---
# ICE scoring

## What it is
A quick score for experiment ideas: impact times confidence times ease, each rated from 1 to 10. It needs no data, which is both its appeal and its weakness.

## When to use it
For ranking many small experiment ideas in a growth backlog, where speed matters more than accuracy and each idea is cheap to try.

## How to apply it
Have the same people rate every idea in one sitting so the scale is consistent. Rank, run the top few, and re-rate after each result.

## Watch out for
Ratings drift between people and between weeks. With no reach term, an idea that affects few users can outrank one that affects many. Do not use it to justify a large investment.

## In this server
Use `prioritize_backlog` with method `ice`.
