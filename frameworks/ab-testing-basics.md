---
title: Trustworthy A/B testing
aliases: ab test, a/b test, experiment, sample ratio mismatch, srm, peeking
category: experimentation
credit: Ron Kohavi, Diane Tang and Ya Xu
reference: Kohavi, Tang and Xu, Trustworthy Online Controlled Experiments (2020)
---
# Trustworthy A/B testing

## What it is
The practices that make an experiment result believable: decide the sample size first, randomise properly, check that the groups are the size you planned, pick one primary metric and a few guardrails, and do not stop when the number looks good.

## When to use it
For every experiment whose result will be used to make a decision.

## How to apply it
Before starting, compute the sample size for the smallest effect worth acting on. During the test, do not peek and stop. Afterwards, check the sample ratio first: if the groups differ from the planned split, the result is unreliable whatever it says. Then read the confidence interval, not just the p-value.

## Watch out for
Calling a non-significant result proof of no effect. Testing many metrics and reporting the one that won. Stopping early on a good day.

## In this server
`plan_experiment` gives the sample size and duration. `analyze_experiment` runs the sample ratio check, the test and the guardrails, and says what the test could and could not detect.
