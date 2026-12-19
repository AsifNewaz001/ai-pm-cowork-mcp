---
title: Net promoter score
aliases: nps, net promoter score
category: metrics
credit: Fred Reichheld, Bain and Company, and Satmetrix
reference: Frederick Reichheld, "The One Number You Need to Grow", Harvard Business Review, https://hbr.org/2003/12/the-one-number-you-need-to-grow
---
# Net promoter score

## What it is
A loyalty measure from one question: how likely are you to recommend us, from 0 to 10. The score is the percentage of promoters (9 or 10) minus the percentage of detractors (0 to 6), so it runs from -100 to 100.

## When to use it
As a trend over time for one product and one survey method, and as a prompt to read the comments.

## How to apply it
Ask the same way each time, to a sample that represents your users. Report the score with its margin of error and the number of responses. Read the comments of detractors first.

## Watch out for
Comparing scores across companies, countries or survey channels. Reporting a change of a few points from a few dozen responses as real.

## In this server
`analyze_survey` computes NPS with a 95 percent interval, by segment, and says when a gap between segments is inside the margin of error.
