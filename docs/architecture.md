# Architecture Overview

## High-level architecture

The platform uses a monorepo so the frontend, backend logic, worker, and shared code can live in one place.

## Main parts

### apps/web
A Next.js application that provides:
- user-facing screens
- API route handlers
- dashboard pages
- future authentication

### apps/worker
A Node.js worker that provides:
- import processing
- sync jobs
- aggregate refresh jobs
- scheduled tasks

### packages/db
Database schema and helpers.

### packages/analytics
Shared calculation logic for metrics such as headcount, attrition, or funnel conversion.

### packages/connectors
Code for reading data from uploads or external sources.

## Data flow

1. user uploads a file or syncs a source
2. the app records an import run
3. a background job processes the data
4. normalized records are stored in PostgreSQL
5. aggregates are calculated
6. dashboards read the results

## Why use Redis

Redis helps with:
- job queues
- short-term cache
- background processing state

## Why use PostgreSQL

PostgreSQL is the main system of record and stores:
- people data
- recruiting data
- lifecycle events
- import history
- analytics facts
