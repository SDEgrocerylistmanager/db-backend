[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE.md)
[![Tests](https://github.com/SDEgrocerylistmanager/db-backend/actions/workflows/test.yml/badge.svg)](https://github.com/SDEgrocerylistmanager/db-backend/actions/workflows/test.yml)

# Grocery List Manager Database Backend

Express REST API for the PostgreSQL grocery list database. It accepts Authentik access tokens and
manages per-user lists and items, and private product suggestions backed by shared category and
product tables.

## Run

Copy `.env.example` to `.env`, set the PostgreSQL connection and the Authentik issuer/JWKS URL.
Install dependencies and start the server:

```sh
npm install
npm start
```

The backend uses `DATABASE_URL`, or `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD`
(the equivalent `POSTGRES_*` variables are also supported). `PGSSL=true` enables TLS for PostgreSQL
connections. The default database name and user are `grocery`.

Every `/api/v1` route requires an Authentik RS256 access token (there is no local login). The
defaults for Authentik match the project's Docker deployment; inside Docker, use `authentik-server`
for the issuer and JWKS host.

## API

- Swagger UI: `http://localhost:8080/api/docs`
- OpenAPI JSON: `http://localhost:8080/api/openapi.json`
- Health check: `http://localhost:8080/health`
- API prefix: `/api/v1`

The account routes are `GET/PATCH/DELETE /api/v1/auth/me`. Authentik users are provisioned on
their first valid request using the token `sub`. `PATCH` only sets `telegram_chat_id` (username and
email belong to Authentik). `DELETE` removes the account with its lists, items and history; it does
not delete the Authentik identity, so a later login starts a new empty account.

Categories and products are internal database tables; they have no public API endpoints. Items and
product history use these tables internally.

| Resource | Item key |
| --- | --- |
| `/lists` | Authenticated user's lists |
| `/lists/{listId}/items` | Authenticated user's items in that list |
| `/product-history` | Authenticated user's product suggestions |

Responses use a JSON `data` field. Creates return `201` and a `Location` header; deletes return
`204`. Invalid input and database constraints return `400`, missing or non-owned records return
`404`, and unique-key conflicts return `409`.
When an item is added to a list, the API creates or reuses its product and upserts a history row for
the authenticated user in the same database transaction. Suggestions are only returned to that
user. Updating an item's name or category also records the changed product for suggestions.

Suggestions are ranked by frecency (`score`): every add counts 1, also adding an item already in the
list, and the weight of past adds halves every 30 days. Renames and department changes record the
product with nothing added to its score, so sorting a list into departments does not change the ranking.
`GET /product-history` returns the highest score first (migration `004_product_history_frecency.sql`).

## Database migration

The backend applies pending SQL files from `migrations/` at startup (`DATABASE_MIGRATIONS_DIR`
overrides the path). Migration `001_attach_items_to_lists.sql` links list items to their lists and
enforces matching list ownership: existing items are assigned to the user's first list, and a
`Default` list is created if the user has items but no lists. `002_seed_departments.sql` adds the
categorizer departments. `003_simplify_users.sql` drops the local password column and the table of
blocked Authentik subjects.

## Tests

The integration suite uses a disposable PostgreSQL database. Set `TEST_DATABASE_URL` to a database
whose name ends in `_test`, then run `npm test`. The suite drops and recreates that database's `public`
schema before applying the initial schema (`test/fixtures`) and the migrations.

## Structure

- `src/config`: database pool and table/column definitions
- `src/repositories`: parameterized PostgreSQL queries
- `src/controllers`: shared validation and HTTP response behavior
- `src/routes`: authenticated API route registration
- `src/middleware`: JWT validation and error handling
- `src/docs`: generated OpenAPI 3.1 specification


## Authors
- Palmieri Filippo @FilizZPalm
- Radice Lorenzo @radix54

## License
Copyright (C) 2026  Palmieri Filippo, Radice Lorenzo

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
