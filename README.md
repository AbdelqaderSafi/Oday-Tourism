<h1 align="center">
  <br />
  Oday Tourism — Backend API
</h1>

<p align="center">
  A production-ready RESTful API for a full-service tourism platform, built with NestJS, Prisma, and MariaDB.
  <br />
  Supports hotel management, trip packages, offers, media uploads, security approvals, and more.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/NestJS-11-E0234E?style=flat-square&logo=nestjs" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript" />
  <img src="https://img.shields.io/badge/Prisma-7-2D3748?style=flat-square&logo=prisma" />
  <img src="https://img.shields.io/badge/MariaDB-MySQL-003545?style=flat-square&logo=mariadb" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js" />
  <img src="https://img.shields.io/badge/Swagger-UI-85EA2D?style=flat-square&logo=swagger" />
</p>

---

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Modules & API Endpoints](#modules--api-endpoints)
- [Database Schema](#database-schema)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Environment Variables](#environment-variables)
  - [Database Setup](#database-setup)
  - [Running the App](#running-the-app)
- [Seeding](#seeding)
- [API Documentation](#api-documentation)
- [Available Scripts](#available-scripts)

---

## Overview

Oday Tourism API is the backend engine for a comprehensive travel and tourism management system. It exposes a REST API consumed by admin dashboards and client-facing applications to manage:

- **Hotels** with multilingual content, rooms, add-ons, and media galleries
- **Trip packages** with options, add-ons, translations, and YouTube previews
- **Offers** and **Photo Galleries** backed by ImageKit CDN
- **Security Approval** services including airline and nationality-based pricing
- **Client Reviews (Comments)** and **FAQ Questions**
- **JWT-based Admin Authentication**

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | NestJS 11 |
| Language | TypeScript 5 |
| ORM | Prisma 7 |
| Database | MariaDB / MySQL |
| Auth | JWT (`@nestjs/jwt`) + Argon2 |
| Media Storage | ImageKit (`@imagekit/nodejs`) via Multer |
| Validation | `class-validator` / `class-transformer` + Zod |
| Rate Limiting | `@nestjs/throttler` |
| API Docs | Swagger / OpenAPI (`@nestjs/swagger`) |
| Runtime | Node.js ≥ 22.13.0 |

---

## Project Structure

```
oday-tourism/
├── prisma/
│   ├── schema.prisma          # Database schema & Prisma models
│   ├── seed.ts                # Database seeder (admin bootstrap)
│   ├── seed-hotel-availability.ts # Local-only availability fixtures
│   └── migrations/            # SQL migration history
├── generated/
│   └── prisma/                # Generated Prisma client output
├── src/
│   ├── main.ts                # App bootstrap, Swagger, global pipes
│   ├── app.module.ts          # Root module
│   ├── decorators/            # Custom decorators (e.g. @IsPublic)
│   ├── pipes/                 # Zod validation pipe
│   ├── types/                 # Shared TypeScript types & env declarations
│   └── modules/
│       ├── admin/             # Admin user management & seeding
│       ├── auth/              # JWT login & guards
│       ├── database/          # Prisma service & pagination helpers
│       ├── file/              # ImageKit provider, Multer, file cleanup
│       ├── hotel/             # Hotel CRUD + translations
│       ├── room/              # Rooms nested under hotels
│       ├── addon/             # Add-ons nested under hotels
│       ├── hotel-availability/ # Dated search, stay quotes, room calendar
│       ├── trip/              # Trip packages CRUD + translations
│       ├── destination/       # Destination images shared by hotels & trips
│       ├── offer/             # Promotional offers
│       ├── photo-gallery/     # Photo gallery with media uploads
│       ├── security-approval/ # Service types, airline & nationality pricing
│       ├── comment/           # Client reviews
│       └── question/          # FAQ questions with translations
├── .env                       # Local environment variables (not committed)
├── .env.example               # Environment variable template
└── package.json
```

---

## Modules & API Endpoints

All routes are relative to the server root (e.g., `http://localhost:3000`).
Interactive documentation is available at `/api/docs`.

### Auth

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/login` | Admin login — returns a JWT access token |

---

### Hotels

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/hotel` | Create a new hotel |
| `GET` | `/hotel` | List all hotels (paginated) |
| `GET` | `/hotel/search` | Dated availability search (public) |
| `GET` | `/hotel/:id` | Get hotel by ID |
| `POST` | `/hotel/:hotelId/stay-quote` | Price a stay: recommendation or exact rooms and upgrades (public) |
| `GET` | `/hotel/:hotelId/stay-calendar` | Per-night availability and one-night party price for a date picker, up to 62 nights (public) |
| `PATCH` | `/hotel/:id` | Update hotel (`rooms_write_mode=by_id` / `addons_write_mode=by_id` keep room and add-on IDs) |
| `DELETE` | `/hotel/:id` | Delete hotel |

#### Rooms *(nested under hotel)*

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/hotel/:hotelId/room` | Add a room to a hotel |
| `GET` | `/hotel/:hotelId/room` | List hotel rooms |
| `GET` | `/hotel/:hotelId/room/:id` | Get room by ID |
| `PATCH` | `/hotel/:hotelId/room/:id` | Update room |
| `DELETE` | `/hotel/:hotelId/room/:id` | Delete room |

#### Add-ons *(nested under hotel)*

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/hotel/:hotelId/addon` | Add an add-on to a hotel |
| `GET` | `/hotel/:hotelId/addon` | List hotel add-ons |
| `GET` | `/hotel/:hotelId/addon/:id` | Get add-on by ID |
| `PATCH` | `/hotel/:hotelId/addon/:id` | Update add-on |
| `DELETE` | `/hotel/:hotelId/addon/:id` | Delete add-on |

#### Room calendar *(admin, nested under hotel)*

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/hotel/:hotelId/rooms/:roomId/calendar?from=&to=` | Nightly units, rate overrides, base rates and revision (`to` exclusive, up to 365 nights) |
| `PATCH` | `/hotel/:hotelId/rooms/:roomId/calendar` | Atomic batch of changes guarded by `revision` (a stale revision returns `409 CALENDAR_CONFLICT`) |

#### Hotel availability rules

- **Tariff:** `visitor_category=egyptian-resident` prices in EGP and `other` in USD, with no conversion.
- **Stay:** `check_in` today or later (Africa/Cairo), 1–30 nights, `check_out` within 365 days; adults ≥ 1 and at most 20 guests.
- **Open/closed:** a room type with a `capacity` (1–50) is open on every night of the booking window unless an admin closes it. `available_units: 0` closes a night; any positive value means open and does not limit how many rooms a party may take (up to one room per guest). Nights without a calendar row are open, and a price-only edit leaves a night's state unchanged. The nightly rate is that night's override, else the room's base price if above zero, else on request.
- **Occupancy by age:** each room may set `adult_capacity`, `child_capacity`, `children_under_3_capacity`, `children_under_6_capacity` and `children_6_to_12_capacity` (null = no limit beyond `capacity`, 0 forbids the category; the age bands are separate: under-3 covers ages 0–2, under-6 covers ages 3–5 only, 6–12 inclusive, 13+ are adults). A booking needs at least one adult and every room at least one guest, so a room may hold children only: one adult with two children can take two rooms when one room cannot hold them all. A room type with an `adult_capacity` is shown only to parties with at least that many adults (a double with `adult_capacity` 2 from 2 adults up); a type without one is shown to everyone. Search, quote and stay calendar take `child_ages` (`2,7` in query strings, an array in the quote body), whose count must equal `children`; while `REQUIRE_CHILD_AGES` is not `true`, a request without ages is accepted and its children count only toward the total and child limits.
- **Extra-child fees:** a room may set `free_child_count` (children per room unit that stay free, 0 up to `child_capacity`, or `capacity` when the child limit is unset) with `extra_child_nightly_rate` (USD) and `extra_child_nightly_rate_egp` (EGP), decimal strings with up to two fractional digits where `"0.00"` is a priced free child. Each unit charges `max(0, children in the unit - free_child_count)` × the visitor's tariff rate × nights, so two units of a type give two allowances. A null `free_child_count` means no policy (legacy pricing), sending it as null clears both rates, and a rate without an allowance is rejected. A charged child whose tariff has no rate makes the stay `ON_REQUEST`. Search and the stay calendar include the fee in `total`; the quote returns `rooms[].extra_children` (`count`, `unit_nightly_rate`, `subtotal`) for types with charged children and `extra_children_total`, with `total = room_total + addons_total + extra_children_total`.
- **Age-based child rules:** a room may also set three JSON fields, all saved in the same `rooms` row as `child_capacity`:
  - `child_fee_policy` (`{ free_under_by_slot, nightly_rate, nightly_rate_egp }`, omitted keeps it, `null` clears it): one exemption per entry of `free_under_by_slot`, each `null` or an exclusive cutoff 3, 4, 6, 7, 12 or 13 (the dashboard's "3 and under" sends 4). A child qualifies when younger than the cutoff and uses at most one exemption; the most children possible are exempted, and every other child pays the nightly rate of the visitor's tariff (a null rate is on request only when someone pays). The list has exactly `child_capacity` entries.
  - `child_age_slots` (exclusive cutoffs 3, 6, 12 or 13; omitted keeps, `[]` clears, `null` is rejected): when nonempty it has exactly `child_capacity` entries, every child needs a distinct slot above their age, and it replaces the three age-band limits for that room.
  - `child_age_rates` (`[{ age, nightly_rate, nightly_rate_egp }]`, ages 0–12 once each, at least one price per rule; omitted keeps, `[]` clears): each child pays the rate of their age per night; a missing age or a null rate is on request.
  - Pricing precedence is `child_fee_policy`, then a nonempty `child_age_rates`, then the extra-child fee above; the inactive settings stay stored. Exemptions never decide whether a child fits. A room with any of these rules needs `child_ages` even when `REQUIRE_CHILD_AGES` is off: without ages it is not offered, and a quote that selects it returns `400 INVALID_INPUT`. The quote returns `child_age_slots` on `available_room_types`; age-priced types have no `extra_children` block, but their fee is in `extra_children_total` and `total`. Age-rule rooms use an exact search with a shared step budget per request (search hotels and calendar nights alike): when the budget runs out the stay is `409 STAY_UNAVAILABLE`, never a partial plan or `ROOM_CAPACITY_EXCEEDED`.
- **Recommendation:** the cheapest fully priced combination of room rates and extra-child fees together, then fewer rooms, then the lowest room IDs; otherwise the fewest rooms on request (`pricing_status: ON_REQUEST`, `total: null`). A quote with `rooms` keeps that exact mix and only places the children in it as cheaply as possible: `409 ROOM_CAPACITY_EXCEEDED` when no placement fits the party, `409 STAY_UNAVAILABLE` when a selected type is closed or not offered for the dates.
- **Room and add-on photos:** every room type and add-on returns an ordered `photos: [{ id, url }]` gallery (`[]` when empty). In the multipart `POST /hotel` / `PATCH /hotel/:id`, a `rooms` or `addons` row may carry `photo_order`: a list of `{ "asset_id" }` (an existing photo of that same row) or `{ "upload_field" }` entries. Omitted keeps the gallery, `[]` clears it, a list replaces its order and membership (up to 10). An upload is the file part `roomPhotos[row][position]` or `addonPhotos[row][position]`, where `row` is the row's index in the submitted array and `position` its index in `photo_order`; each file must be referenced exactly once by that row. Files must be JPEG, PNG or WebP by content, up to 5 MiB. The write is atomic: on any error the previous gallery stays and the uploaded files are deleted; removed photos are deleted from storage after the write commits.
- **Room IDs:** `PATCH /hotel/:id` with `rooms_write_mode=by_id` updates rows that have an `id`, creates rows without one, and archives `delete_room_ids`. Once a hotel has a calendar write, replacing rooms without `by_id` returns `409 ROOM_IDS_REQUIRED`.
- **Add-on IDs:** the same with `addons_write_mode=by_id` and `delete_addon_ids`. Without `by_id`, sending `addons` replaces them (old ones are archived), and returns `409 ADDON_IDS_REQUIRED` once the hotel has a calendar write. Omitting `addons` leaves them unchanged.
- **Errors** on these routes have the shape `{ statusCode, code, message, field?, errors? }`, with codes `INVALID_INPUT`, `UNAUTHENTICATED`, `NOT_FOUND`, `STAY_UNAVAILABLE`, `ROOM_CAPACITY_EXCEEDED`, `CALENDAR_CONFLICT`, `ROOM_IDS_REQUIRED`, `ADDON_IDS_REQUIRED`, `RATE_LIMITED` and `INTERNAL_ERROR`.

---

### Trips

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/trip` | Create a trip package |
| `GET` | `/trip` | List all trips (paginated) |
| `GET` | `/trip/:id` | Get trip by ID |
| `PATCH` | `/trip/:id` | Update trip |
| `DELETE` | `/trip/:id` | Delete trip |

---

### Destinations

Destinations are the fixed `DestinatiosnEnum` values shared by hotels (`destination`) and trips (`city`). Each destination can have one image.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/destination` | List destinations with image, `hotels_count` and `trips_count` (`?type=hotels` or `?type=trips` returns only destinations that have hotels / trips) |
| `GET` | `/destination/:destination` | Get one destination with its image and counts |
| `PUT` | `/destination/:destination/image` | Set or replace the destination image (multipart field `image`) |
| `DELETE` | `/destination/:destination/image` | Remove the destination image |

To list a destination's hotels use `GET /hotel?destination=<DESTINATION>`, and for trips `GET /trip?city=<DESTINATION>`.

---

### Offers

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/offer` | Create an offer |
| `GET` | `/offer` | List all offers |
| `GET` | `/offer/:id` | Get offer by ID |
| `DELETE` | `/offer/:id` | Delete offer |

---

### Photo Gallery

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/photo-gallery` | Upload a photo gallery entry |
| `GET` | `/photo-gallery` | List all gallery entries |
| `GET` | `/photo-gallery/:id` | Get gallery entry by ID |
| `DELETE` | `/photo-gallery/:id` | Delete gallery entry |

---

### Security Approval

#### Service Types

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/security-approval/service-type` | Create service type |
| `GET` | `/security-approval/service-type` | List service types |
| `GET` | `/security-approval/service-type/:id` | Get service type by ID |
| `PATCH` | `/security-approval/service-type/:id` | Update service type |
| `DELETE` | `/security-approval/service-type/:id` | Delete service type |

#### Nationality and airline catalog

Admins add, rename, reprice and delete nationalities and airlines at runtime. Each record has a fixed `UPPER_SNAKE_CASE` key (`nationality` or `airline`), `name_ar`, `name_en` and USD prices. A nationality price of `0` means that processing time is not offered; an airline price of `0` means no extra fee. Reads are public; writes need an admin `Authorization: Bearer <token>`.

| Method | Endpoint | Success |
|---|---|---|
| `GET` | `/security-approval/nationality-pricing?view=catalog` | `200` `{ "data": Nationality[] }` |
| `GET` | `/security-approval/airline-pricing?view=catalog` | `200` `{ "data": Airline[] }` |
| `POST` | `/security-approval/nationality-pricing` | `201` record (`nationality`, `name_ar`, `name_en`, `price_24h`, `price_72h`) |
| `PATCH` | `/security-approval/nationality-pricing/:id` | `200` record (`name_ar`, `name_en`, `price_24h`, `price_72h`) |
| `DELETE` | `/security-approval/nationality-pricing/:id` | `204` empty body (soft delete) |
| `POST` | `/security-approval/airline-pricing` | `201` record (`airline`, `name_ar`, `name_en`, `price`) |
| `PATCH` | `/security-approval/airline-pricing/:id` | `200` record (`name_ar`, `name_en`, `price`) |
| `DELETE` | `/security-approval/airline-pricing/:id` | `204` empty body (soft delete) |

Prices are sent and returned as decimal strings (`"100.50"`). Errors: `409` duplicate key, `400` invalid data (`message` lists each field), `404` missing or deleted record, `401` no valid token. Adding a key that was deleted brings back the same row with the new values.

The `{ data }` envelope is returned only when `SECURITY_APPROVAL_CATALOG_ENABLED=true`; the frontend switches to full catalog management when it sees it. Without the flag, or without `view=catalog`, the endpoints return the old bare array, and older admin builds keep working: price-only `PATCH`, `POST { airline, price }` for a key from the old list, and `GET /security-approval/airlines` / `/nationalities` (active keys). Records can also be read by id or by key (`/airline-pricing/by-airline/:airline`, `/nationality-pricing/by-nationality/:nationality`).

**Rollout.** `prisma migrate deploy` converts the keys to strings, fills the names, and creates every missing airline at price `0`. Nationalities without a saved record are not created, because their default prices live in the frontend's `lib/airport-config.ts`: copy them into `src/modules/security-approval/catalog/default-catalog.ts`, run `npm run seed:security-approval` (dry run), then `npm run seed:security-approval -- --apply`. The script never changes a saved price and never revives a deleted record. Then set `SECURITY_APPROVAL_CATALOG_ENABLED=true`.

#### Requests and payment (Kashier)

| Method | Endpoint | Access | Success |
|---|---|---|---|
| `POST` | `/security-approval/requests` | Public, 10 per minute per visitor | `201`, or `200` for a repeated attempt: `{ "sessionUrl", "trackingToken" }` |
| `GET` | `/security-approval/payments/:trackingToken` | Public | `200` `{ "status": "pending" \| "paid" \| "failed" \| "expired" }` |
| `POST` | `/security-approval/payments/webhook` | Kashier, signed | `200` empty body |
| `GET` | `/security-approval/admin/requests?page=1&limit=20` | Admin | `200` `{ "data": [...], "total" }`, newest first |
| `GET` | `/security-approval/admin/requests/:id/passport` | Admin | File bytes; `?document=2` for the second file |

- **Create:** `multipart/form-data` with an `Idempotency-Key` header, `passport` and an optional `passport_extra` (JPEG, PNG or PDF by content, up to 10 MiB each). The total is the nationality price for the chosen time plus the airline fee. Error codes: `409 PRICE_CHANGED`, `409 IDEMPOTENCY_KEY_REUSED` (same key, different data), `409 REQUEST_IN_PROGRESS`, `422 OPTION_UNAVAILABLE`, `415 UNSUPPORTED_FILE`, `502 PAYMENT_UNAVAILABLE` (safe to retry with the same key), and `503` while Kashier or the bucket is not configured.
- **Session:** one-time, direct capture, open for 60 minutes and 3 declined payments. Kashier receives our references only, never the customer's details. The webhook address is sent with each session, so none has to be registered in the dashboard.
- **Paid:** set only after Kashier's own API returns an order record with the right merchant, reference (unique per session), amount, currency and capture. The webhook, status polling (at most every 5 seconds per request) and a sweep every 5 minutes all trigger that same check, so a lost webhook or a customer who never returns is still resolved. A late confirmation also turns `failed` or `expired` into `paid`.
- **Passports:** stored in a private bucket and served only through the admin endpoint. They are kept until `APPROVAL_RETENTION_PAID_DAYS` / `APPROVAL_RETENTION_UNPAID_DAYS` are set; the request itself is never deleted.
- **Secret key:** needs `Payment sessions: Read, Write` and `Transactions: Read`, with the server's outbound IPv4 addresses in its allow-list.

---

### Comments

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/comment` | Create a client review |
| `GET` | `/comment` | List all comments |
| `GET` | `/comment/:id` | Get comment by ID |
| `PATCH` | `/comment/:id` | Update comment |
| `DELETE` | `/comment/:id` | Delete comment |

---

### Questions (FAQ)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/question` | Create a FAQ question |
| `GET` | `/question` | List all questions |
| `GET` | `/question/:id` | Get question by ID |
| `PATCH` | `/question/:id` | Update question |
| `DELETE` | `/question/:id` | Delete question |

---

## Database Schema

Key entities and their relationships:

```
Admin
Hotel ──── HotelTranslation
       ├── Room ──── RoomCalendarDay (nightly units and rate overrides)
       ├── HotelAddon
       └── Asset (images)

Trip  ──── TripTranslation
       ├── TripOption ──── OptionTranslation
       ├── TripAddon  ──── TripAddonTranslation
       └── Asset (images / video URL)

Offer         ──── Asset
PhotoGallery  ──── Asset
DestinationImage ── Asset
Gallery       ──── Asset

SecurityServiceType ──── SecurityServiceTypeTranslation
AirlinePricing
NationalityPricing
SecurityApprovalRequest  (customer details, amount and payment status)

Comments
Questions ──── QuestionsTranslations

Checkout  (booking snapshots)
Settings  (company info / social links — single-row)
```

**Supported Languages:** `ar` (Arabic), `en` (English)

**Supported Destinations:** Sharm El-Sheikh, Dahab, Hurghada, Marsa Alam, and more (see `DestinatiosnEnum` in schema).

---

## Getting Started

### Prerequisites

- **Node.js** `>= 22.13.0`
- **npm** `>= 10`
- A running **MariaDB** or **MySQL** instance
- An **ImageKit** account (for media uploads)

### Installation

```bash
# Clone the repository
git clone https://github.com/your-org/oday-tourism.git
cd oday-tourism

# Install dependencies
npm install
```

### Environment Variables

Copy the example file and fill in your values:

```bash
cp .env.example .env
```

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | MariaDB/MySQL connection URL |
| `JWT_SECRET` | Yes | Secret key for signing JWT tokens |
| `IMAGEKIT_SECRET_KEY` | Yes | ImageKit private API key |
| `PORT` | No | HTTP server port (default: `3000`) |
| `SECURITY_APPROVAL_CATALOG_ENABLED` | No | `true` returns the `{ data }` catalog for `?view=catalog` (see Security Approval) |
| `KASHIER_*`, `PUBLIC_API_URL`, `FRONTEND_URL`, `APPROVAL_*` | For payments | Kashier keys, public addresses, passport bucket and retention (see `.env.example`) |
| `NODE_ENV` | No | `development` or `production` |
| `ADMIN_EMAIL` | Yes (seed) | Default admin email for bootstrap |
| `ADMIN_PASSWORD` | Yes (seed) | Default admin password for bootstrap |

**Example `.env`:**

```env
DATABASE_URL="mysql://user:password@localhost:3306/oday_tourism"
JWT_SECRET="your-super-secret-jwt-key"
IMAGEKIT_SECRET_KEY="your-imagekit-private-key"
PORT=3000
NODE_ENV=development
ADMIN_EMAIL=admin@odaytourism.com
ADMIN_PASSWORD=StrongPassword123!
```

### Database Setup

```bash
# Run all pending migrations
npx prisma migrate deploy

# Generate the Prisma client
npx prisma generate
```

> For local development you can also use `npx prisma migrate dev` to apply and track new migrations.

### Running the App

```bash
# Development (watch mode)
npm run start:dev

# Production build
npm run build
npm run start:prod

# Debug mode
npm run start:debug
```

The server starts on `http://localhost:3000` by default.

---

## Seeding

Seed the database to create the default admin user (requires `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`):

```bash
npm run seed
```

> The admin is also bootstrapped automatically on application startup via `AdminService` if no admin exists.

For local availability testing, `npm run seed:availability` resets two fixture hotels in `SHARM_EL_SHEIKH` with calendar data relative to today in Cairo. It refuses any database host other than localhost.

---

## API Documentation

Once the server is running, the interactive Swagger UI is available at:

```
http://localhost:3000/api/docs
```

It documents all endpoints with request/response schemas, authentication requirements, and example payloads.

---

## Available Scripts

| Script | Description |
|---|---|
| `npm run start` | Start the application |
| `npm run start:dev` | Start in development watch mode |
| `npm run start:debug` | Start in debug + watch mode |
| `npm run start:prod` | Start the compiled production build |
| `npm run build` | Generate Prisma client and compile TypeScript |
| `npm run seed` | Seed the database with default data |
| `npm run seed:availability` | Reset local availability fixtures (local databases only) |
| `npm run seed:security-approval` | Create missing nationality/airline records from the default catalog (dry run unless `-- --apply`) |
| `npm run format` | Format source code with Prettier |
| `npm run lint` | Lint and auto-fix with ESLint |
| `npm run test` | Run unit tests |
| `npm run test:watch` | Run unit tests in watch mode |
| `npm run test:cov` | Run tests with coverage report |
| `npm run test:e2e` | Run end-to-end tests |

---

## Rate Limiting

The API enforces global rate limits via `@nestjs/throttler`:

- **Short window:** 5 requests / 1 second
- **Medium window:** 100 requests / 60 seconds

Exceeding these limits returns `429 Too Many Requests`.

---

## License

This project is **UNLICENSED** — all rights reserved to Oday Tourism.
