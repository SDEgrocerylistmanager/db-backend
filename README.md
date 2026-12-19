[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE.md)
[![Tests](https://github.com/SDEgrocerylistmanager/db-backend/actions/workflows/test.yml/badge.svg)](https://github.com/SDEgrocerylistmanager/db-backend/actions/workflows/test.yml)

# Grocery List Manager Database Backend

Express REST API for the PostgreSQL grocery list database. It manages local and Authentik
authentication, per-user lists and items, and private product suggestions backed by shared category and
product tables.

## Run

Copy `.env.example` to `.env`, set the PostgreSQL connection, replace `LOCAL_JWT_SECRET` with a
random value of at least 32 bytes, and configure the Authentik issuer/JWKS URL if SSO is enabled.
Install dependencies and start the server:

```sh
npm install
npm start
```

The backend uses `DATABASE_URL`, or `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD`
(the equivalent `POSTGRES_*` variables are also supported). `PGSSL=true` enables TLS for PostgreSQL
connections. The default database name and user are `grocery`.

Local registration and login use Argon2id password hashes and API-issued HS256 JWTs. Existing
Authentik RS256 JWTs are also accepted. The defaults for Authentik match the project's Docker
deployment; inside Docker, use `authentik-server` for the issuer and JWKS host. Local JWTs require
`LOCAL_JWT_SECRET`. All `/api/v1` routes except registration and login require a bearer token.

Requests are rate limited per client address: 120 per 30 seconds overall, and 10 per 15 minutes for
registration and login. Behind a reverse proxy, set `TRUST_PROXY` so the client address is read from
`X-Forwarded-For`: a number of proxy hops (`1` for the Docker deployment's nginx) or a
comma-separated list of proxy addresses, subnets, `loopback`, `linklocal` or `uniquelocal`. Leave it
unset when clients connect directly. `TRUST_PROXY=true` is refused at startup, because it would let
any client spoof its address and bypass the limits.

## API

- Swagger UI: `http://localhost:8080/api/docs`
- OpenAPI JSON: `http://localhost:8080/api/openapi.json`
- Health check: `http://localhost:8080/health`
- API prefix: `/api/v1`

Registration and login are available at `POST /api/v1/auth/register` and `POST /api/v1/auth/login`.
The authenticated account routes are `GET/PATCH/DELETE /api/v1/auth/me` and
`PATCH /api/v1/auth/me/password`. `PATCH /api/v1/auth/me` also sets `telegram_chat_id` (a string of
digits, negative for groups, or `null` to unlink Telegram). Authentik users are provisioned on first valid request using the
token `sub`; their local profile has no password hash. Deleting an Authentik profile disables its
access to this API but does not delete the upstream Authentik identity.

Categories and products are internal database tables; they have no public API endpoints. Items and
product history use these tables internally.

| Resource | Item key |
| --- | --- |
| `/lists` | Authenticated user's lists |
| `/lists/{listId}/items` | Authenticated user's items in that list |
| `/product-history` | Authenticated user's product suggestions |

Responses use a JSON `data` field. Creates return `201` and a `Location` header; deletes return
`204`. Invalid input and database constraints return `400`, missing or non-owned records return
`404`, and unique-key conflicts return `409`. Local passwords are hashed with Argon2id and are never
returned. Authentik profiles have no local password hash.
Adding an item whose name (ignoring case) is already in the list creates no new row: the quantity
is added to the existing item. When an item is added to a list, the API creates or reuses its product and upserts a history row for
the authenticated user in the same database transaction. Suggestions are only returned to that
user. Updating an item's name or category also records the changed product for suggestions.

## Database migration

At startup the backend applies the SQL files it has not applied yet, in name order, and records
each one in `backend_schema_migrations`. It reads them from the first directory that exists among
`DATABASE_MIGRATIONS_DIR`, `database/migrations` of the `database` repository (checked out inside
or beside this one) and its own [`migrations/`](migrations/), so it can upgrade the schema of
`database/init` by itself.

- `001_attach_items_to_lists.sql` links list items to their lists, enforces matching list
  ownership, allows Authentik profiles to have no local password, and records deleted Authentik
  subjects. Existing items are assigned to the user's first list; a `Default` list is created if
  the user has items but no lists.
- `002_seed_departments.sql` inserts the 8 departments of `grocery-categorizer` into
  `categories`, so the categories it returns can be saved on items.

## Tests

The integration suite uses a disposable PostgreSQL database. Set `TEST_DATABASE_URL` to a database
whose name ends in `_test`, then run `npm test`. The suite drops and recreates that database's `public`
schema before applying the initial schema and database migrations. GitHub Actions checks out the
database repository into the backend workspace so CI and the container image use the same migrations.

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
