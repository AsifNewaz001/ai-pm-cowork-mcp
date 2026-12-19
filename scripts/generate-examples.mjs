// Generates the synthetic example data in examples/. Everything here is invented:
// a seeded random generator produces the same files on every run, and no real
// company, customer, order or person is represented.
//
//   node scripts/generate-examples.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const dataDir = path.join(root, "examples", "data");
fs.mkdirSync(dataDir, { recursive: true });

// mulberry32: small deterministic pseudo-random generator.
let seed = 20260301;
function random() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (list) => list[Math.floor(random() * list.length)];
const weighted = (pairs) => {
  const total = pairs.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [value, weight] of pairs) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return pairs[pairs.length - 1][0];
};
const pad = (value, width) => String(value).padStart(width, "0");
const iso = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
const DAY = 86_400_000;
const HOUR = 3_600_000;

function csv(rows) {
  const headers = Object.keys(rows[0]);
  const cell = (value) => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers.join(","), ...rows.map((row) => headers.map((header) => cell(row[header])).join(","))].join("\n") + "\n";
}

// ---------------------------------------------------------------- orders
const VERTICALS = ["Marketplace", "Logistics", "Payments"];
const REGIONS = ["North", "South", "East", "West"];
const SEGMENTS = [["SMB", 6], ["Mid-market", 3], ["Enterprise", 1]];
const PERIOD_START = Date.UTC(2026, 2, 1);
const PERIOD_END = Date.UTC(2026, 3, 1) - 1;

const orders = [];
for (let i = 0; i < 420; i += 1) {
  // About one order in seven falls in the last week of February, outside the March reporting period.
  const created = random() < 0.14 ? Date.UTC(2026, 1, 23) + random() * 6 * DAY : PERIOD_START + random() * 31 * DAY;
  orders.push({
    order_id: `AC-${100001 + i}`,
    created_at: iso(Math.floor(created / 1000) * 1000),
    customer_id: `C-${pad(1 + Math.floor(random() * 150), 4)}`,
    vertical: pick(VERTICALS),
    region: pick(REGIONS),
    segment: weighted(SEGMENTS),
    amount_usd: (8 + random() * 240).toFixed(2),
    status: weighted([["delivered", 78], ["returned", 9], ["cancelled", 6], ["in_transit", 7]]),
    is_test: "false"
  });
}
// Test orders placed by the QA team during March.
for (let i = 0; i < 14; i += 1) {
  orders.push({
    order_id: `AC-TEST-${pad(i + 1, 3)}`,
    created_at: iso(Math.floor((PERIOD_START + random() * 31 * DAY) / 1000) * 1000),
    customer_id: `C-TEST-${pad(i + 1, 2)}`,
    vertical: pick(VERTICALS),
    region: pick(REGIONS),
    segment: "SMB",
    amount_usd: (20 + random() * 400).toFixed(2),
    status: "delivered",
    is_test: "true"
  });
}
// Twelve March orders exported twice, as happens when an export job is retried.
const march = orders.filter((order) => order.is_test === "false" && Date.parse(order.created_at) >= PERIOD_START && order.status === "delivered");
for (let i = 0; i < 12; i += 1) {
  orders.push({ ...march[i * 7] });
}
orders.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
fs.writeFileSync(path.join(dataDir, "orders.csv"), csv(orders));

// ---------------------------------------------------------------- weekly report (deliberately overstated)
const inPeriod = (order) => Date.parse(order.created_at) >= PERIOD_START && Date.parse(order.created_at) <= PERIOD_END;
const notTest = (order) => order.is_test !== "true";
const unique = (list) => {
  const seen = new Set();
  return list.filter((order) => (seen.has(order.order_id) ? false : (seen.add(order.order_id), true)));
};
const sum = (list) => list.reduce((total, order) => total + Number(order.amount_usd), 0);
const clean = unique(orders.filter((order) => inPeriod(order) && notTest(order)));
const withDuplicates = orders.filter((order) => inPeriod(order) && notTest(order));
const withOtherMonths = unique(orders.filter(notTest));
const withTests = unique(orders.filter(inPeriod));
const delivered = (list) => list.filter((order) => order.status === "delivered");
const finalState = (list) => list.filter((order) => order.status === "delivered" || order.status === "returned");

const report = {
  description:
    "A March business review for the fictional Acme Commerce, with three numbers overstated the way real reports go wrong: " +
    "a retried export counted twice, a date filter that let February in, and QA test orders left in. Pass `arguments` to check_reported_numbers.",
  tool: "check_reported_numbers",
  arguments: {
    source: "orders",
    id_field: "order_id",
    date_field: "created_at",
    period_start: "2026-03-01",
    period_end: "2026-03-31",
    exclude: [{ field: "is_test", op: "eq", value: true }],
    claims: [
      { label: "Orders delivered in March", reported: delivered(withDuplicates).length, metric: "orders_delivered" },
      { label: "March GMV (USD)", reported: Math.round(sum(withOtherMonths.filter((order) => order.status !== "cancelled"))), metric: "gmv" },
      { label: "Delivery success rate (%)", reported: Number(((delivered(clean).length / finalState(clean).length) * 100).toFixed(1)), metric: "delivery_success_rate" },
      { label: "Active customers", reported: new Set(withTests.map((order) => order.customer_id)).size, metric: "active_customers" }
    ]
  },
  truth: {
    orders_delivered: delivered(clean).length,
    gmv: Number(sum(clean.filter((order) => order.status !== "cancelled")).toFixed(2)),
    delivery_success_rate: Number(((delivered(clean).length / finalState(clean).length) * 100).toFixed(2)),
    active_customers: new Set(clean.map((order) => order.customer_id)).size
  }
};
fs.writeFileSync(path.join(root, "examples", "weekly_report.json"), JSON.stringify(report, null, 2) + "\n");

// ---------------------------------------------------------------- status events
const HUBS = ["North hub", "South hub", "East hub", "West hub"];
const events = [];
const tracked = unique(orders.filter((order) => inPeriod(order) && notTest(order))).slice(0, 90);
tracked.forEach((order, index) => {
  let time = Date.parse(order.created_at);
  const hub = pick(HUBS);
  const push = (status, actor, note = "") => {
    events.push({ order_id: order.order_id, status, occurred_at: iso(time), actor, location: hub, note });
  };
  push("created", "system");
  time += (2 + random() * 10) * HOUR;
  push("picked_up", "carrier");
  time += (6 + random() * 20) * HOUR;
  push("in_transit", "carrier");
  // Every twelfth order gets stuck part-way, to give the stalled check something to find.
  if (index % 12 === 5) return;
  if (index % 12 === 11) {
    time += (4 + random() * 8) * HOUR;
    push("on_hold", "ops", pick(["Address could not be confirmed", "Recipient asked to reschedule", "Awaiting payment confirmation"]));
    return;
  }
  time += (10 + random() * 30) * HOUR;
  push("out_for_delivery", "carrier");
  time += (2 + random() * 9) * HOUR;
  if (order.status === "returned") push("returned", "carrier", pick(["Recipient refused the parcel", "Recipient unreachable after two attempts"]));
  else push("delivered", "carrier");
});
events.sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
fs.writeFileSync(path.join(dataDir, "status_events.csv"), csv(events));

// ---------------------------------------------------------------- feedback
const FEEDBACK = {
  delivery: [
    "My order arrived three days late and nobody told me about the delay.",
    "Second delayed delivery this month. The tracking page still said on time.",
    "Still waiting for a parcel that was promised last Tuesday.",
    "Delivery was late again and the customer blamed our shop for it.",
    "The package took too long and the estimate kept changing."
  ],
  payouts: [
    "Our payout for last week has not landed yet and there is no status anywhere.",
    "I was charged twice for one order and the refund is taking forever.",
    "Settlement reports do not match the payout we actually received.",
    "Refund was approved eight days ago and the money is still not back."
  ],
  app: [
    "The app crashes whenever I open the orders list on my tablet.",
    "Loading the dashboard is really slow in the morning.",
    "Found a bug: the filter resets every time I go back a page.",
    "The mobile app freezes when I scan more than ten parcels."
  ],
  pricing: [
    "The new fee for small parcels is too expensive for low-margin items.",
    "Pricing is confusing, I cannot predict the cost of a shipment before booking.",
    "Fees went up without any notice."
  ],
  onboarding: [
    "Verification took a week and I had to upload the same document three times.",
    "Getting started was hard, the setup guide skips the payment step.",
    "Sign up was easy but connecting our store was not."
  ],
  reporting: [
    "I need to export orders by region, the current report only has totals.",
    "The analytics dashboard does not show returns by reason.",
    "Please let us schedule a weekly export of the sales report."
  ],
  support: [
    "No reply from support for four days on an urgent ticket.",
    "The support agent closed my ticket without answering the question.",
    "Support was quick and helpful this time, thank you."
  ],
  // Deliberately matches no configured theme, so it shows up as an emerging phrase.
  bulk: [
    "Bulk upload of orders keeps failing on files with more than 500 rows.",
    "We need bulk upload for address changes, doing them one by one is painful.",
    "The bulk upload template rejects valid postcodes.",
    "Bulk upload worked last month and now times out."
  ]
};
const SOURCES = { delivery: ["support_ticket", "app_review", "interview"], payouts: ["support_ticket", "interview"], app: ["app_review", "support_ticket"], pricing: ["interview", "feature_request"], onboarding: ["interview", "support_ticket"], reporting: ["feature_request"], support: ["support_ticket", "app_review"], bulk: ["feature_request", "support_ticket"] };
const feedback = [];
const feedbackStart = Date.UTC(2026, 1, 1);
for (let i = 0; i < 150; i += 1) {
  // Delivery complaints become more common later in the period, so the trend reads as rising.
  const when = feedbackStart + random() * 59 * DAY;
  const late = when > feedbackStart + 30 * DAY;
  const theme = weighted([["delivery", late ? 34 : 14], ["payouts", 16], ["app", 14], ["pricing", 9], ["onboarding", 9], ["reporting", 8], ["support", 9], ["bulk", 9]]);
  feedback.push({
    id: `FB-${pad(i + 1, 4)}`,
    created_at: iso(Math.floor(when / 1000) * 1000).slice(0, 10),
    source: pick(SOURCES[theme]),
    segment: weighted(SEGMENTS),
    text: pick(FEEDBACK[theme])
  });
}
// A few rows carry made-up contact details, to show that quotes are scrubbed.
feedback[3].text = "Our payout is missing again, please email me at pat.lee@example.com or call +1 (555) 010-2030.";
feedback[40].text = "I was charged twice on card 4111 1111 1111 1111 and the refund has not arrived.";
feedback.sort((a, b) => a.created_at.localeCompare(b.created_at));
fs.writeFileSync(path.join(dataDir, "feedback.csv"), csv(feedback));

// ---------------------------------------------------------------- product events (funnel and retention)
const productEvents = [];
const firstMonday = Date.UTC(2026, 1, 2);
for (let i = 0; i < 320; i += 1) {
  const user = `U-${pad(i + 1, 4)}`;
  const segment = weighted(SEGMENTS);
  const cohortWeek = Math.floor(random() * 8);
  let time = firstMonday + cohortWeek * 7 * DAY + random() * 6 * DAY;
  const add = (event, at) => productEvents.push({ user_id: user, event, occurred_at: iso(Math.floor(at / 1000) * 1000), segment });
  add("visit", time);
  if (random() > 0.56) continue;
  time += random() * 2 * HOUR;
  add("signup", time);
  if (random() > 0.6) continue;
  time += random() * 20 * HOUR;
  add("activated", time);
  if (random() > 0.52) continue;
  time += random() * 3 * DAY;
  add("first_order", time);
  // Later cohorts retain a little better, as if onboarding had improved.
  const stickiness = 0.42 + cohortWeek * 0.025;
  for (let week = 1; week <= 8 - cohortWeek; week += 1) {
    if (random() < stickiness * Math.pow(0.9, week - 1)) {
      add("repeat_order", firstMonday + (cohortWeek + week) * 7 * DAY + random() * 6 * DAY);
    }
  }
}
productEvents.sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
fs.writeFileSync(path.join(dataDir, "events.csv"), csv(productEvents));

// ---------------------------------------------------------------- survey
const survey = [];
const npsBySegment = { SMB: [[9, 2], [10, 1], [8, 3], [7, 3], [6, 2], [5, 2], [3, 1], [0, 1]], "Mid-market": [[10, 2], [9, 3], [8, 3], [7, 2], [6, 1], [4, 1]], Enterprise: [[10, 4], [9, 4], [8, 2], [7, 1], [5, 1]], Partner: [[9, 1], [8, 1], [6, 1], [10, 1]] };
const count = { SMB: 96, "Mid-market": 52, Enterprise: 34, Partner: 12 };
let respondent = 0;
for (const [segment, total] of Object.entries(count)) {
  for (let i = 0; i < total; i += 1) {
    respondent += 1;
    const score = weighted(npsBySegment[segment]);
    survey.push({ respondent_id: `R-${pad(respondent, 4)}`, segment, score, csat: Math.max(1, Math.min(5, Math.round(score / 2 + (random() - 0.5)))) });
  }
}
fs.writeFileSync(path.join(dataDir, "survey.csv"), csv(survey));

// ---------------------------------------------------------------- small JSON examples
const write = (name, value) => fs.writeFileSync(path.join(root, "examples", name), JSON.stringify(value, null, 2) + "\n");

write("backlog.json", {
  description: "A sample backlog for prioritize_backlog. Pass `arguments` as the tool input.",
  tool: "prioritize_backlog",
  arguments: {
    method: "rice",
    capacity: 9,
    items: [
      { name: "Self-serve returns", reach: 4200, impact: 2, confidence: 0.8, effort: 4, evidence: "Returns are the top support contact reason in the last quarter" },
      { name: "Saved delivery addresses", reach: 6100, impact: 1, confidence: 0.8, effort: 2 },
      { name: "Bulk order upload fixes", reach: 900, impact: 2, confidence: 0.5, effort: 1.5, evidence: "Twelve feature requests in two months" },
      { name: "Payout status page", reach: 2500, impact: 2, confidence: 0.5, effort: 3 },
      { name: "Dark mode", reach: 7000, impact: 0.25, confidence: 0.5, effort: 2 },
      { name: "Partner API v2", impact: 3, confidence: 0.3, effort: 8 }
    ]
  }
});

write("experiment.json", {
  description: "A sample A/B test for analyze_experiment: a new checkout page with one guardrail metric.",
  tool: "analyze_experiment",
  arguments: {
    metric: "checkout conversion",
    control: { users: 10480, conversions: 1153 },
    variants: [{ name: "one-page checkout", users: 10391, conversions: 1268 }],
    guardrails: [{ name: "refund requests", higher_is_better: false, control: { users: 10480, conversions: 210 }, variant: { users: 10391, conversions: 219 } }]
  }
});

console.log(`orders: ${orders.length} rows (${clean.length} clean March orders)`);
console.log(`status events: ${events.length}, feedback: ${feedback.length}, product events: ${productEvents.length}, survey: ${survey.length}`);
console.log("weekly report:", JSON.stringify(report.arguments.claims.map((claim) => [claim.label, claim.reported])), "truth:", JSON.stringify(report.truth));
