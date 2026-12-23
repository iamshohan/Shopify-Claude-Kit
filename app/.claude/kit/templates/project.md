# {{APP}} · Project

> Context every change reads first. Short and factual; the archived changes and the code hold the behaviour.

## What the app is

## Who uses it

<!-- Merchant staff in the admin, buyers in checkout, the storefront via app proxy, POS. -->

## Stack

<!-- Framework, database, hosting, Admin API version, extensions. -->

## Distribution

<!-- Custom app for one store (which plan) or public app. -->

## The client's store vs the dev store

<!-- What QA on the dev store can't show by itself: the client's checkout layout (one-page or three steps; on a phone a
one-page checkout shows the order summary twice), Shopify Plus or not, checkout branding (colours, fonts), markets and
languages, the A/B tool, and the apps already in checkout. Then how the dev store differs. "unknown" until checked. -->

## The client's checkout inventory

<!-- ASP-2069 passed QA twice on the dev store; on the client's checkout a gift app, a Germany-only checkout layout, the
client's own checkout rule and a region redirect broke it. List what's there, with where you read it; "unknown" until
checked, "none" when checked and empty. Setup fills it; feasibility and propose re-check the lines a ticket touches.
- Checkout rules and validations (Settings → Checkout → Checkout rules), with what each one checks:
- Checkout layouts per market (the checkout editor's market picker), and which blocks each one has:
- Apps that add or change cart lines (gift, bundle, upsell, subscription apps):
- Redirects by region or language (headless storefront, a market redirect app), and what an emptied checkout does:
- Existing client features that do the same job as a new change (messages, blocks, validations):
- The staging store (URL, how to get in, whether this app is installed there), or "none: the live store":
-->


## Theme logic this app replicates

<!-- When an extension copies the client theme's logic (cart rules, dates, thresholds): the theme repo's local path and
the files that hold it. Recon cites file:line for each rule it copies; three rules taken from the live page were wrong
until the dev gave the theme source. "none" otherwise. -->

## Sibling repos

<!-- Other app repos next to this one with similar extensions (app.mjs precedent searches them). -->

## Data policy

<!-- What customer data the app stores or sees, and where. -->

## Conventions

<!-- Where things live, naming, the repo's own rules (CLAUDE.md, AGENTS.md, .cursor/rules). -->
