# Getting Started

## Purpose of this project

This platform is for HR and leadership teams who want one place to understand workforce and recruiting insights.

The first version will begin with spreadsheet-based data and then expand to connected sources like Google Sheets and Airtable.

## How to think about the system

### Web app
This is the visible product. It includes dashboards, upload screens, filters, and tables.

### API layer
This receives requests from the web app and sends back data.

### Database
This stores the permanent records.

### Worker
This handles long-running jobs in the background.

## Local setup summary

1. Start PostgreSQL and Redis with Docker Compose.
2. Install JavaScript dependencies with pnpm.
3. Run the web app and worker in development mode.

## Development rule for this codebase

Each new feature should be added in this order:

1. define the business need
2. define the data model
3. build the service logic
4. expose the API
5. build the UI
6. document the feature

This makes the platform easier to understand and maintain.
