---
title: MoSCoW
aliases: moscow, must should could wont
category: prioritization
credit: Dai Clegg, later part of the Dynamic Systems Development Method
reference: MoSCoW method, https://en.wikipedia.org/wiki/MoSCoW_method
---
# MoSCoW

## What it is
Four buckets for the scope of one release: must have, should have, could have, and will not have this time. A must is something without which the release has no point.

## When to use it
When fixing the scope of a release with a date that cannot move, and stakeholders need to see what was left out on purpose.

## How to apply it
Start from the date and the capacity. Test every must with one question: would we cancel the release without it? Keep musts to roughly 60 percent of capacity so there is room for surprises. Write the will-not-have list down and share it.

## Watch out for
Everything drifts into must. If more than about 60 percent of the effort is must, the plan has no slack and the categories have stopped meaning anything.

## In this server
`draft_prd` and `review_document` look for a non-goals section, which is where the will-not-have list belongs.
