[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE.md)

# Grocery List Manager Database Backend

Express REST API for the PostgreSQL grocery list database. The API exposes CRUD operations for
categories, users, lists, list items, products, and product history.

## Run

Copy `.env.example` to `.env` and set the database connection and JWT verification settings. Then
install dependencies and start the server:

```sh
npm install
npm start
```

The backend uses `DATABASE_URL`, or the standard `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and
`PGPASSWORD` variables. `PGSSL=true` enables TLS for PostgreSQL connections. The default database
name and user are `grocery`.

JWTs are verified against the configured issuer and JWKS endpoint using RS256. The defaults match
the Authentik issuer used by the project's Docker deployment. Set `JWT_ISSUER`, `JWT_JWKS_URL`, and
`JWT_AUDIENCE` to match the token source in your environment. The API requires a bearer token on all
`/api/v1` routes.

## API

- Swagger UI: `http://localhost:8080/api/docs`
- OpenAPI JSON: `http://localhost:8080/api/openapi.json`
- Health check: `http://localhost:8080/health`
- API prefix: `/api/v1`

Each resource supports `GET /resource` and `POST /resource`, plus `GET`, `PUT`, `PATCH`, and
`DELETE` on its item path. Collection reads accept `limit` (1–100, default 100) and `offset`
(default 0). `PUT` replaces every writable field; `PATCH` changes only fields in the request body.

| Resource | Item key |
| --- | --- |
| `/categories` | `name` |
| `/users` | `id` |
| `/lists` | `id` |
| `/list-items` | `id` |
| `/products` | `id` |
| `/product-history` | `productId` and `userId` |

Responses use a JSON `data` field. Creates return `201` and a `Location` header; deletes return
`204`. Invalid input and database constraints return `400`, missing records return `404`, and
unique-key conflicts return `409`. The `password_hash` field is accepted on user writes, must
already contain a hash, and is omitted from all responses.

## Structure

- `src/config`: database pool and table/column definitions
- `src/repositories`: parameterized PostgreSQL CRUD queries
- `src/controllers`: shared validation and HTTP response behavior
- `src/routes`: resource route registration
- `src/middleware`: JWT validation and error handling
- `src/docs`: generated OpenAPI 3.1 specification

The API currently validates that a token is valid but does not apply per-user row ownership rules.
All valid tokens can access the CRUD routes for all resources.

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
