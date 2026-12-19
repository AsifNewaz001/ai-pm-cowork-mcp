---
title: RICE scoring
aliases: rice, reach impact confidence effort
category: prioritization
credit: Sean McBride and the product team at Intercom
reference: "RICE: Simple prioritization for product managers", Intercom blog, https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers/
---
# RICE scoring

## What it is
A score for comparing unlike ideas: reach times impact times confidence, divided by effort. Reach is how many people are affected in a period. Impact is how much each of them is affected, on a fixed scale (0.25, 0.5, 1, 2, 3). Confidence is how sure you are, as a fraction. Effort is the total work, usually in person-months.

## When to use it
When a backlog mixes small fixes and large bets and the team needs one comparable number to start the conversation. It works best when reach can be counted from real data.

## How to apply it
Estimate the four inputs for every item using the same period and the same units. Score, rank, then look at the pairs that land close together and decide those by judgment. Write down what each confidence value is based on.

## Watch out for
The score looks precise and is not. A confidence of 0.8 with no evidence is a guess with a decimal point. Effort estimates made before design are usually low, which flatters large items.

## In this server
Use `prioritize_backlog` with method `rice`. It shows the working for each item, flags close calls and high confidence without evidence, and draws a capacity cut line.
