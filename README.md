# Stable

**One place for Santa Clara University students to find, compare, and apply for housing (on campus and off), as a roommate group, from first search to signed offer.**

A horse's home is its stable. The name is a nod to the SCU Broncos.

- **Public URL:** https://stable-746021394777.us-west1.run.app (Google Cloud Run, us-west1)
- **Status:** accounts and admin approval, landlord properties and listings with admin review, photos and floor
  plan images, search filters and the map, demo and saved listings, roommate groups, group applications and
  offers, notifications, the cost calculator, and the AI lease summary are built. Not built: student subleases and
  the on-campus room selection stretch goal (see [Roadmap](#roadmap)).

### For graders

| Spec requirement                             | Where to find it                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Problem, features, roles, workflows          | [Problem](#problem) · [Features](#features) · [Roles and permissions](#roles-and-permissions) · [Workflows](#workflows)        |
| Architecture and back-end logic              | [Architecture](#architecture) · [Back-end logic walkthrough](#back-end-logic-walkthrough) · [Data model](#data-model)          |
| Setup, deployment, configuration, public URL | [Local setup](#local-setup) · [Deployment](#deployment) · [Configuration](#configuration) · [Public URL](#our-live-deployment) |
| How the system starts (first admin)          | [How the system starts](#how-the-system-starts)                                                                                |
| Test scenarios and results                   | [Test scenarios and results](#test-scenarios-and-results)                                                                      |
| AI-assisted security review                  | [Security review](#security-review)                                                                                            |
| Known limitations                            | [Known limitations](#known-limitations)                                                                                        |
| Team contributions                           | [Team contributions](#team-contributions)                                                                                      |
| AI usage                                     | [AI usage](#ai-usage)                                                                                                          |

> Stable is a student class prototype. It is **not** affiliated with or endorsed by SCU Housing, does not
> connect to any SCU system, and uses team-seeded listing data (nothing is scraped from Zillow,
> Apartments.com, or other sites). It uses an original name, colors, and icon, not SCU or Bronco marks.

---

## Table of contents

1. [Problem](#problem)
2. [Features](#features)
3. [Roles and permissions](#roles-and-permissions)
4. [Record ownership rules](#record-ownership-rules)
5. [Workflows](#workflows)
6. [How the system starts](#how-the-system-starts)
7. [Architecture](#architecture)
8. [Back-end logic walkthrough](#back-end-logic-walkthrough)
9. [Data model](#data-model)
10. [Local setup](#local-setup)
11. [Configuration](#configuration)
12. [Deployment](#deployment)
13. [GitHub workflow](#github-workflow)
14. [Test scenarios and results](#test-scenarios-and-results)
15. [Security review](#security-review)
16. [Known limitations](#known-limitations)
17. [Team contributions](#team-contributions)
18. [AI usage](#ai-usage)
19. [Roadmap](#roadmap)

---

## Problem

SCU students look for housing across scattered sources: SCU Housing pages for on-campus rooms, generic
rental sites for off-campus apartments, and group chats and social media for subleases. Comparing a
dorm against a four-bedroom house split among friends means doing the math by hand. Applying as a
group means emailing landlords back and forth, and nobody knows whether the unit is still available.

Existing tools solve parts of this:

- **SubleaseIV** (UC Santa Barbara) offers verified student-to-student subleasing within one campus community.
- **College Pads** and **Places4Students** are vendor platforms that aggregate off-campus listings for many universities.

These tools mostly stop at _browse a listing, then contact the owner_. **Stable runs the whole workflow**:
an admin-approved listing, a roommate group applying together, the landlord requesting documents, an
offer with a deadline, and acceptance that atomically reserves the unit and closes competing
applications. Every step is permission-checked and audited.

## Features

Status key: ✅ done · 🚧 in progress · ⬜ planned

| Feature                                                                                         | Status |
| ----------------------------------------------------------------------------------------------- | ------ |
| Registration (students need `@scu.edu`; landlords start pending), login, logout                 | ✅     |
| Server-side sessions in Postgres; login required for everything but the allow-list              | ✅     |
| Role and account-status checks; record-ownership helper                                         | ✅     |
| First-admin seed script (idempotent)                                                            | ✅     |
| Demo listings script: 8 invented properties near SCU, approved and on the map (safe to re-run)  | ✅     |
| Admin: approve or reject landlord accounts; promote admins                                      | ✅     |
| Landlord: properties, units, floor plans; listings drafted and submitted for review             | ✅     |
| Admin review queue for listings: approve, return with a comment, or reject                      | ✅     |
| Students browse approved listings (unapproved ones are filtered out in the query)               | ✅     |
| Listing photos, stored in Google Cloud Storage (type and size checked)                          | ✅     |
| Floor plan images (same storage and checks as photos)                                           | ✅     |
| Application documents (same storage)                                                            | ⬜     |
| Interactive map (Leaflet + OpenStreetMap): a pin per listing with price per person and distance | ✅     |
| Search filters: price per person, people it fits, distance to campus (haversine)                | ✅     |
| Saved listings (a student's own short list)                                                     | ✅     |
| Roommate groups per term (invite by email, accept, decline, transfer, leave, history)           | ✅     |
| Group application lifecycle, document requests, offers with deadlines                           | ✅     |
| Offer acceptance with row locking; competing applications auto-closed                           | ✅     |
| Cost calculator: per-person rent, utilities, and parking, on- vs. off-campus                    | ✅     |
| Student subleases (same approval and application flow)                                          | ⬜     |
| In-app notifications                                                                            | ✅     |
| AI lease summary: key terms, risky clauses, pre-filled cost estimate                            | ✅     |
| Compare saved estimates side by side (cheapest highlighted)                                     | ✅     |
| (Stretch) On-campus room selection with time slots                                              | ⬜     |

## Roles and permissions

| Role         | Responsibilities                                                                                                                                                                                | How the account is created                                                                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Student**  | Browse approved listings and the map; save listings; create or join roommate groups; apply as a group; respond to document requests; accept or decline offers; post subleases of their own room | Self-registers. Email must end in `@scu.edu`.                                                                                                                                  |
| **Landlord** | Create properties, units, and floor plans; submit listings for approval; revise rejected listings; review applications to their listings; request documents; make, rescind, or reject offers    | Self-registers, but is **pending** and can't publish until an admin approves the account.                                                                                      |
| **Admin**    | Approve or reject landlord accounts; approve listings or return them with comments; manage on-campus buildings and rooms; view everything for oversight                                         | **Never** through public registration. The first admin is created by a one-time seed script (`npm run seed:admin`). It is idempotent. Existing admins can promote other users. |

**Where this is enforced (server side, never only in the UI):**

| Check                                    | Code                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Logged in at all                         | `requireLogin` in `src/middleware/auth.js`, mounted globally in `src/app.js`                    |
| Has the right role                       | `requireRole('LANDLORD', …)` in `src/middleware/auth.js`                                        |
| Account approved (not PENDING)           | `requireActiveAccount` in `src/middleware/auth.js`                                              |
| Owns this specific record                | `assertOwnership` / `loadOwned` in `src/middleware/authorize.js`                                |
| Can't self-register as admin             | zod enum in `src/validation/auth.schemas.js` **and** a guard in `src/services/auth.service.js`  |
| Unapproved listings hidden from students | `visibleTo()` in `src/services/listing.service.js`: the `where` of every listing query          |
| Listing: only its landlord edits/submits | `loadForOwner()` / `actorFor()` in `listing.service.js` (404 others; admins 403)                |
| Listing review: admins only              | `requireRole('ADMIN')` on `/admin/listings/…`, and the rules in `listing.workflow.js`           |
| Property, unit, floor plan: owner only   | `assertCanEdit()` in `src/services/property.service.js` (404 others; admins view, 403 on edit)  |
| Group page/actions: member or invitee    | `loadAccess()` in `src/services/group.service.js` (404 for anyone else; admins may view)        |
| Approve/reject landlords; promote admins | `requireRole('ADMIN')`; `src/services/admin.service.js` re-checks the status inside the UPDATE  |
| Group owner-only actions                 | `requireOwner()` in `src/services/group.service.js` (403 for members and invitees)              |
| Cost estimate: only its owner            | every query in `src/services/costEstimate.service.js` filters by `userId` (404 for anyone else) |

## Record ownership rules

- A **landlord owns** their properties, units, floor plans, and listings, and can only edit their own.
- A **student who posts a sublease** owns that listing and acts as its "landlord" for applications to it.
- An **application belongs to a roommate group.** Only group members, the listing owner, and admins can read it.
- **Unapproved listings are invisible to students.** They are filtered out in the database query, not just the UI.
- Any request for a record the user isn't allowed to see returns **404**, so the response doesn't reveal that
  the record exists. When the user can see a record but not perform an action, the response is **403**.
  The data itself is never returned.

## Properties, units, and floor plans

A landlord sets these up from **Properties** on their dashboard (`/properties`). Pending landlords can do
this too, so they're ready when an admin approves them; they just can't publish listings yet.

- A **property** is a building or house: name, street address, city, state, ZIP, an optional map location
  (latitude and longitude, both or neither), and a description.
- A **unit** is one rentable place in a property: a label (unique within the property), bedrooms (0 for a
  studio), **beds** (how many people it fits, 1 to 16, the same as the largest roommate group), bathrooms
  in half steps, optional square feet, and monthly **rent, utilities, and parking** for the whole unit.
  Every unit starts `AVAILABLE`. Only accepting an offer (B5) marks it `LEASED`.
- A **floor plan** belongs to a unit: a name (unique within the unit), optional square feet, notes, and one
  optional **image** (JPEG, PNG, or WebP, at most 5 MB), added from the floor plan's edit page. The image uses
  the same file store and the same checks as listing photos (see Workflow A): the type is decided from the
  file's first bytes, the file lives in the private bucket, and it is only sent by the app
  (`GET /floor-plans/:id/image`). The owner and admins can always load it; a student can only when the unit has
  an approved listing they may see, otherwise it is a 404. Replacing an image removes the old file. The image
  keeps the same address when it is replaced, so it is sent with `Cache-Control: no-cache` (the browser checks
  every time and never shows an old copy). Floor plan uploads count toward the same 30-per-hour upload limit as photos.
- **Money** is typed in dollars (`2400`, `2400.50`, or `$2,400.50`) and stored as integer cents (`240050`),
  parsed from the text in `src/utils/money.js` (shared with the cost calculator) so no floating-point rounding is involved. Amounts over
  $100,000, negative amounts, and more than two digits of cents are refused.
- **Who can do what:** the owner can create and edit. Another landlord gets **404** on every page and
  action (they can't tell it exists), and their list only ever loads their own rows (the filter is in the
  query). Admins can view every property, with the owner's email, but get **403** on edits. Students get
  **403** on every property route.
- The database backs up the form rules with CHECK constraints (beds 1 to 16, cents ≥ 0, valid coordinates,
  latitude and longitude set together) and unique indexes for unit labels and floor plan names.
- Code: `src/services/property.service.js`, `src/controllers/properties.controller.js`,
  `src/validation/property.schemas.js`, views in `src/views/properties/`, `units/`, and `floor-plans/`.
  Floor plan images: `src/services/floorPlanImage.service.js`, `src/controllers/floorPlanImages.controller.js`.

## Workflows

All transitions are validated on the server by a state machine in `src/services/`. A request for an
illegal transition (for example, accepting an offer that has expired) is rejected with 409.

### A. Listing approval

```mermaid
stateDiagram-v2
    [*] --> draft: landlord creates a listing for a unit
    draft --> submitted: landlord submits (account must be ACTIVE)
    submitted --> changes_requested: admin returns it (comment required)
    changes_requested --> submitted: landlord revises and resubmits
    submitted --> approved: admin approves
    submitted --> rejected: admin rejects
    approved --> archived: landlord or admin archives
    rejected --> [*]
    archived --> [*]
```

Only `approved` listings are ever shown to students.

**What a listing is.** The advertisement for one unit: a title, a description, the date it is available
from, and the lease length in months. Rent, utilities, parking, beds, and the address are not copied into
the listing. They are read from the unit and its property, so there is one place to change them. A landlord
creates listings from **Listings** on their dashboard (`/listings`) or from a unit on the property page.

**Where these rules live.** The states, the allowed moves, who may make each move, and the "comment required"
rule are in one file with no database: `src/services/listing.workflow.js`. `src/services/listing.service.js`
asks it before every status change; it adds the database, the lock, the history, and the notifications, but
never its own copy of the rules. A test reads the diagram above and checks that the code allows exactly the
same moves. If you change the diagram, the test fails until the code matches (and the other way round).

| Rule                                                                            | Failure                                    |
| ------------------------------------------------------------------------------- | ------------------------------------------ |
| Only the unit's landlord creates, edits, or submits a listing                   | other landlords 404; admins, students 403  |
| A unit has one live listing at a time (draft, in review, returned, or approved) | 409 `LISTING_EXISTS`                       |
| A leased unit can't be listed                                                   | 409 `UNIT_NOT_AVAILABLE`                   |
| The text can change only as a draft, or after an admin returned it              | 409 `LISTING_NOT_EDITABLE`                 |
| Submitting needs an ACTIVE account (a pending landlord can still write drafts)  | 403 `ACCOUNT_PENDING`                      |
| Only an admin approves, returns, or rejects, and only a submitted listing       | 403; 409 `ILLEGAL_TRANSITION`              |
| Returning a listing needs a comment, which the landlord sees on the listing     | 400                                        |
| Rejected and archived listings are finished (the unit can get a new listing)    | 409 `FINAL_STATE`                          |
| Only an approved listing can be archived, by its landlord or an admin           | 409 `ILLEGAL_TRANSITION`; other people 404 |

- **Who sees what.** `visibleTo()` builds the Prisma `where` for every listing query. An admin sees every
  listing, a landlord sees their own, and a student sees only `APPROVED` listings whose landlord is ACTIVE.
  Because the filter is in the query, a listing a student may not see is never loaded, and it looks exactly
  like a missing one (404). Students also get the public details only: never the review history, an admin's
  comments, or the landlord's email. The student list (`/listings`) shows units that are still available,
  lowest rent first.
- **The review queue** (`/admin/listings`) lists submitted listings, oldest submission first. The admin opens
  one, reads it, and approves it, returns it with a comment, or rejects it (the reason is optional). The page
  also shows the latest decisions, and the admin dashboard shows how many listings are waiting.
- **Two people at the same moment.** Every move locks the listing row (`SELECT … FOR UPDATE`) and then asks the
  rules, so when two admins decide at once the second gets a 409 and only one decision is recorded. "One live
  listing per unit" is also a partial unique index in the database, so two "create listing" requests at the same
  moment can't both succeed. An edit only lands while the listing is still editable (the update's `WHERE`
  re-checks the status), so the admin reviews exactly what was submitted and students see exactly what was approved.
- **Archiving** takes an approved listing off the market. In the same transaction it closes the unit's open
  applications (`CLOSED`, with a `SYSTEM` event "The listing was taken down") and tells each group, so nobody is
  left holding an application or an offer for a place that is gone. The listing page says how many applications
  would be closed before the landlord clicks. Locks are taken in the order listing row, unit row, then the open
  applications by id, which fits the order applying and accepting use (Workflow C).
- **History and notifications.** Every status change writes a `listing_events` row (who, from, to, comment, when)
  in the same transaction. The landlord and admins see that history on the listing page. Submitting notifies the
  admins, and each decision notifies the landlord (see Notifications).
- **Worked out on the page:** the monthly total (rent + utilities + parking), and the most one person pays if
  every bed is taken. That split uses the cost calculator's `splitCents()`, so it is exact to the cent.
- **Browsing with filters.** A student can narrow the list by the most one person would pay per month, how
  many people the place must fit, and the straight-line distance from SCU.
  - _Price per person_ is the monthly total (rent + utilities + parking) split by the number of beds, using the
    cost calculator's `splitCents()`. It assumes every bed is taken.
  - _Distance_ is worked out on the server with the haversine formula (`src/utils/geo.js`) from the latitude and
    longitude on the property, measured from one fixed point on campus. It is a straight line, not a walking
    route. A property with no map location shows no distance and is left out when filtering by distance; the
    page then says how many listings were left out that way (the API returns it as `withoutLocation`), and the
    landlord's property form explains that a location is what puts a place on the map and in distance searches.
  - Filters only narrow what a student may already see: approved, landlord active, unit still available. That
    part and "fits at least N people" are in the database query; price per person and distance are worked out
    per row afterwards.
  - Bad input (a negative price, `abc` miles, 0 people) is a 400 with a message under that box, and the page
    keeps what was typed. A landlord's or an admin's list has no filters.
  - `GET /api/map/listings` gives the same rows as pins for the map page (students only): id, title, location,
    price per person, beds, and distance. It is built from the same rows as the list.
- **Map.** `/map` (students) shows the same listings as pins on an OpenStreetMap map, with the campus marked
  and the same three filters. Clicking a pin shows the title (a link to the listing), the price per person, and
  the distance.
  - The page itself contains no listings. A small script (`src/public/js/map.js`) asks
    `GET /api/map/listings` and draws what the server returns, so the map can't show anything the list wouldn't.
  - A listing whose property has no map location can't get a pin. The feed returns how many matching listings
    that is (`unmappedCount`), and the page says "3 listings on the map. 2 more have no map location (see the
    list)", so the map and the list don't look like they disagree.
  - Leaflet 1.9.4 is copied into the repo (`src/public/vendor/leaflet/`, with its license and the checksum of
    the package it came from) and not loaded from a CDN. That keeps the Content Security Policy at
    `script-src 'self'`. The only thing loosened is `img-src`, which also allows `https://tile.openstreetmap.org`
    for the map tiles.
  - Text from the server (a listing's title) is put in the popup with `textContent`, never as HTML.
  - OpenStreetMap's tile servers refuse requests with no `Referer`. The site's policy is `no-referrer`, so only
    the tile images opt in to sending the site's address (the origin, never the page path).
- **Saved listings.** A student can save a listing from its page and finds their saved ones at `/saved`,
  newest first. The list of listings marks the ones already saved.
  - Saving is a bookmark, not a permission. A student can only save a listing they may see right now (404
    otherwise), and the Saved page applies the same visibility filter every time it is read. A saved listing
    that is archived, or whose landlord is suspended, drops out of the list, and the page says how many are no
    longer available (without naming them) with a button to remove them (`POST /saved/remove-unavailable`).
    A listing whose unit was leased stays, marked as leased.
  - One row per student per listing (the table's primary key), so saving twice, even at the same moment, keeps
    one row. Removing twice is fine too.
  - Every query is filtered by the student's own id, so nobody sees or changes someone else's saved listings.
    Landlords and admins have none (403).
- **Photos.** The landlord adds up to 8 photos from the listing page (JPEG, PNG, or WebP, at most 5 MB each).
  Like the text, photos can be added or removed only while the listing is a draft or was returned, so an admin
  reviews exactly what students will see. The first photo is the thumbnail on the list of listings.
  - _What counts as an image_ is decided from the file's first bytes, never its name or the type the browser
    sent. A web page renamed `photo.jpg` is refused, and so is SVG (it can carry scripts).
  - _Where the file goes:_ it is read into memory, checked, and saved to a **private** Google Cloud Storage
    bucket under a name made of our own ids (`listings/<listing id>/<photo id>`). Nothing is written to the
    server's disk. The database row and the file are kept in step: if the row can't be saved, the file is removed again.
  - _Who can load a photo:_ the bucket has no public links. A photo is only sent by the app
    (`GET /listings/:id/photos/:photoId`), which first runs the same "may this person see this listing?" filter
    as the listing page. So a photo of a draft or an archived listing is a 404 for students, even with its address.
  - _Order of checks on upload:_ landlord → the listing is theirs, editable, and has room → under the upload
    limit → only then is the file read into memory. A request that will be refused never gets 5 MB buffered.
  - _Upload limit:_ 30 uploads per landlord per hour (`src/middleware/rateLimit.js`), counted before the file is
    read. Refused files count too, because they were read into memory as well; the limit is there to protect the
    server's memory from one account sending large files over and over.
  - The upload form is sent by a small script (`src/public/js/upload-form.js`) that puts the CSRF token in a
    header, because the token can't be read from a file upload's body before the upload is parsed.
  - In tests and local development the files are kept in memory (`createApp({ storage })`, the same idea as the
    fake AI client). In production without `GCS_BUCKET`, uploads are turned off (503) and the page says so.

| Route (each also answers JSON under `/api/…`)                                    | Who                            | What                                       |
| -------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------ |
| `GET /listings`, `GET /listings/:id`                                             | anyone logged in               | The list and one listing, by role          |
| `GET /units/:id/listings/new`, `POST /units/:id/listings`                        | the unit's landlord            | Create a draft                             |
| `GET /listings/:id/edit`, `POST /listings/:id`                                   | the listing's landlord         | Edit a draft or a returned listing         |
| `POST /listings/:id/submit`                                                      | its landlord, if ACTIVE        | Submit (or resubmit) for review            |
| `POST /listings/:id/archive`                                                     | its landlord, or an admin      | Archive an approved listing                |
| `POST /listings/:id/photos`, `POST /listings/:id/photos/:photoId/delete`         | its landlord, while editable   | Add or remove a photo                      |
| `GET /listings/:id/photos/:photoId`                                              | anyone who may see the listing | The image itself                           |
| `GET /listings?maxRent=&minBeds=&maxMiles=`, `GET /map`, `GET /api/map/listings` | student                        | The filtered list; the map page; its pins  |
| `GET /saved`, `POST /listings/:id/save`, `POST /listings/:id/unsave`             | student                        | Their saved listings; save one; remove one |
| `GET /admin/listings`                                                            | admin                          | The review queue and recent decisions      |
| `POST /admin/listings/:id/approve`, `…/request-changes`, `…/reject`              | admin                          | Decide a submitted listing                 |

Code: `src/services/listing.workflow.js`, `src/services/listing.service.js`,
`src/controllers/listings.controller.js`, `src/validation/listing.schemas.js`, views in `src/views/listings/`
and `src/views/admin/listings.ejs`. Photos: `src/services/photo.service.js`, `src/services/storage.service.js`,
`src/utils/fileType.js`, `src/middleware/upload.js`, `src/controllers/photos.controller.js`.

### B. Roommate group

A student creates a group with a name and a term. The term is picked from a dropdown of the **current SCU
quarter plus the next 5** (quarters: WINTER Jan–Mar, SPRING Apr–Jun, SUMMER Jul–Aug, FALL Sep–Dec, read on
Pacific time). The list comes from `upcomingTerms()` in `src/services/group.service.js`. The same function feeds
the zod schema, so the server rejects any other term (past, too far ahead, or malformed) with a 400, not just a
bad format. Values look like `FALL-2026`; the dropdown shows "Fall 2026". The creator becomes the **owner** and
the first accepted member.

**Members and invitations are stored separately.** `group_members` holds accepted members (tied to a user).
`group_invitations` holds invitations tied to an **email address** (lowercased, must end in `@scu.edu`), so
the owner can invite someone who hasn't registered yet. Invitations are matched to `req.user.email` when they
are read, so they appear as soon as the person registers or logs in. The invite response is identical whether
or not the email has an account, so inviting can't be used to find out who is registered.

Invitation states (one row per group + email; re-inviting resets the row to `PENDING`):

```mermaid
stateDiagram-v2
    [*] --> PENDING: owner invites email
    PENDING --> ACCEPTED: invitee accepts (becomes a member)
    PENDING --> DECLINED: invitee declines
    PENDING --> CANCELLED: owner cancels, or group disbanded
    DECLINED --> PENDING: owner re-invites
    CANCELLED --> PENDING: owner re-invites
    ACCEPTED --> PENDING: owner re-invites after the member left
```

Group states:

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: student creates group (owner = creator)
    ACTIVE --> ACTIVE: invite / accept / decline / cancel / transfer ownership / member leaves
    ACTIVE --> DISBANDED: owner leaves as the only member (pending invites cancelled)
```

Rules (all enforced on the server):

| Rule                                                                         | Failure                         |
| ---------------------------------------------------------------------------- | ------------------------------- |
| Only students use group routes; admins may view any group page               | landlord 403, admin action 403  |
| Not a member or invitee (or the group is disbanded)                          | 404                             |
| Only the current owner can invite, cancel invites, or transfer ownership     | 403                             |
| Only the invitee (logged in with the invited email) can accept or decline    | 404 for anyone else             |
| At most **16 seats** (accepted members + pending invites), `MAX_GROUP_SEATS` | 409 `GROUP_FULL`                |
| No self-invite; no duplicate pending invite; no inviting an existing member  | 400 / 409 `INVITE_EXISTS` / 409 |
| A student is an accepted member of **at most one group per term**            | 409 `ALREADY_IN_GROUP_FOR_TERM` |
| The owner can't leave while other members remain (transfer first)            | 409 `TRANSFER_OWNERSHIP_FIRST`  |
| Transfer target must be another accepted member                              | 400                             |

- **Ready** = at least one accepted member and **no pending invitations**. Only ready groups can apply (B3).
- **Locking.** Every change runs in one Prisma transaction. When a transaction needs both locks, it takes the
  student's `users` row first (`SELECT … FOR UPDATE`, a tagged `$queryRaw`), then the `roommate_groups` row.
  Two simultaneous accepts by the same student queue on the user lock, so the second sees the first membership
  and gets 409. The group lock stops a disband from racing with an accept or an invite, and keeps the seat count
  from going over 16. A unique index on `group_members(user_id, term)` is a database backstop in case the lock is
  ever skipped.
- Every change writes a `group_events` row (actor, type, detail, time) in the same transaction, including
  transfers and disbanding. The group page shows this history to members and admins.

### C. Group application → offer

```mermaid
stateDiagram-v2
    [*] --> submitted: group applies (group ready, size ≤ unit capacity, no other active app for this unit)
    submitted --> docs_requested: landlord requests documents
    docs_requested --> submitted: group uploads documents
    submitted --> under_review: landlord starts review
    under_review --> offered: landlord makes offer (with deadline)
    offered --> accepted: group accepts before deadline (transaction + row lock)
    offered --> declined: group declines
    offered --> expired: deadline passes (unit back to available)
    offered --> under_review: landlord rescinds offer
    submitted --> rejected: landlord rejects
    docs_requested --> rejected: landlord rejects
    under_review --> rejected: landlord rejects
    submitted --> withdrawn: group withdraws
    docs_requested --> withdrawn: group withdraws
    under_review --> withdrawn: group withdraws
    submitted --> closed: system closes it (unit leased, group placed elsewhere, or listing archived)
    docs_requested --> closed: system closes it (unit leased, group placed elsewhere, or listing archived)
    under_review --> closed: system closes it (unit leased, group placed elsewhere, or listing archived)
    offered --> closed: system closes it (unit leased, group placed elsewhere, or listing archived)
    accepted --> [*]
    declined --> [*]
    expired --> [*]
    rejected --> [*]
    withdrawn --> [*]
    closed --> [*]
```

**Where these rules live.** The states, the allowed moves, and who may make each move are written down in one
file: `src/services/application.workflow.js`. It has no database and doesn't read the clock (the current time is
passed in), so every rule can be tested on its own. `src/services/application.service.js` uses it for every status
change: it adds the database, the locks, and the history, but never its own copy of the rules.

- In the code, states are written in capitals (`DOCS_REQUESTED`). The diagram above uses lowercase to stay readable.
  Pages show friendly names such as "Documents requested".
- Each move has exactly one kind of actor: a **group member**, the **listing owner** (landlord), or the
  **system** (expiring an offer, or closing applications when a group accepts or a listing is archived). A move
  by the wrong person is refused.
- Finished applications (accepted, declined, expired, rejected, withdrawn, closed) can't change any more.
- **Closed** means the system closed it: when a group accepts an offer, every other open application for that
  unit is closed ("This unit was leased to another group"), and so is every other open application from that
  group ("Your group accepted another place"), because a group can't lease two places. Archiving a listing
  closes the unit's open applications the same way ("The listing was taken down").
- Once an offer is made, the group can accept or decline, but not withdraw.
- **Deadline:** an offer counts as expired at the exact deadline time. Accepting needs the deadline and the
  current time to be checked; if they are missing or not valid dates, the move is refused, so later code can't skip the check.
- A test reads the diagram above and checks that the code allows exactly the same moves. If you change the
  diagram, the test fails until the code matches (and the other way round).

Rules:

- A group can apply only to a unit that has an approved listing (Workflow A). Anything else is a 404.
- The group size must fit the unit (beds; if a unit doesn't list beds, its bedrooms).
- A group can have only one active application per unit.
- An offer has a deadline. A scheduled job or a check-on-read moves it to `expired` when the deadline
  passes and puts the unit back to available.
- **Accepting** runs in one database transaction with `SELECT … FOR UPDATE` on the unit row. It marks the
  unit leased and closes every other open application for that unit, notifying each group. Two groups can
  never both hold the same unit.
- Every state change writes an `application_events` row (who, what, when, comment).

### Notifications (B6 part 1)

Each notification is written **in the same transaction** as the event that causes it, so it exists exactly when
the event does. Nobody is notified about their own action. There is no email.

| What happened                                                         | Who is notified                                                                    |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| A group applies                                                       | The unit's landlord                                                                |
| Landlord requests documents, starts review, offers, rescinds, rejects | Each member of the group (the offer shows its deadline)                            |
| Group sends documents, withdraws, or declines an offer                | The landlord                                                                       |
| A group accepts an offer                                              | The landlord, and the group's other members                                        |
| Accepting closes another application                                  | That group's members, with the reason; and its landlord if it was for another unit |
| An offer expires                                                      | Each member of the group, and the landlord                                         |
| A student is invited to a group                                       | The invited student, if an account with that email already exists                  |
| A landlord submits (or resubmits) a listing for review                | Every admin                                                                        |
| An admin approves, returns, rejects, or archives a listing            | The listing's landlord (with the admin's comment, if there is one)                 |
| Archiving a listing closes an application                             | That group's members, with the reason                                              |

Comments are included in the message, quoted. The header shows an unread count. `/notifications` lists the
latest 100, newest first, with "Mark read" and "Mark all as read". Every query filters on the logged-in user,
so someone else's notification is a 404. Links are always paths on this site (one `/`, never `//` or a full
URL), checked in code and by a CHECK constraint. Messages are always shown escaped, since they can contain
user comments.

### D. On-campus room selection (stretch goal)

The admin opens a selection window, and students get time slots by priority (class year, then a random
lottery). During their slot, a student claims a bed, with locking to prevent double booking. _Not
planned unless time allows._

### Cost calculator

A student types in what a place costs each month: rent, utilities, and parking for the whole unit.
Stable shows what each roommate pays. The student can save several estimates and compare them.
Each estimate is private to the student who made it.

- **Money is kept in cents.** "$4,000.50" is stored as 400050. Computers make small rounding errors with
  decimals, so we never use them for money.
- **Typing amounts.** You can type 1250, 1250.50, $1,250, or $1,250.50. Negative amounts, more than two
  digits of cents, letters, and amounts over $100,000 are refused with a plain message.
- **Splitting.** The monthly total is divided by the number of people. If it doesn't divide evenly, the
  extra cents go one each to the first few people. Example: $4,000.00 for 3 people is $1,333.34, $1,333.33,
  and $1,333.33. The shares always add up to the exact total.
- **On campus vs. off campus.** If the student enters an SCU housing cost per quarter, Stable compares the
  total for the lease against the total for the quarters on campus. Off campus is the most anyone in the group
  pays each month, times the lease length (12 months by default). On campus is the quarterly cost times the
  number of quarters (3 by default, about 9 months). These can cover different lengths of time, for example a
  12-month lease includes summer, so the page shows both totals and how each one was worked out.
- **Roommate group (optional).** A student can link one of their groups. If they leave "people" blank, it
  uses the group's size. Only accepted members can link a group. If the student later leaves the group,
  the estimate says "Linked group no longer available" and hides the group's details.
- **Results are worked out fresh** every time an estimate is opened. Only the inputs are saved.
- Code: the math is in `src/services/cost.service.js` (no database, so it is easy to test). Typed amounts are
  parsed by `src/utils/money.js`, the same parser the unit forms use, so both accept and refuse the same input. Saving and
  loading is in `src/services/costEstimate.service.js`.

### Comparing estimates

A student picks two to eight of their saved estimates and a number of people (1 to 16). Stable splits each
one the same way and shows them side by side: what one person pays each month (the most anyone pays) and
over the whole lease. The cheapest per month is highlighted. If a different estimate is cheaper over the
whole lease (because the leases are different lengths), that one is marked too. The math is plain code in
`compareEstimates()` in `src/services/cost.service.js`; nothing is saved.

### Lease summary (AI)

A student uploads their lease as a PDF. Stable asks an AI model, **Claude Haiku 5.5** (Anthropic), to pull
out the key terms: monthly rent, deposit, start and end dates, utilities, parking, subletting rules, and
penalties. It also lists clauses worth a closer look (for example automatic renewal), each with a short
plain-English reason. The student can then click **Create estimate from this lease**. That opens the normal
cost estimate form, filled in with the amounts. The student checks and edits the numbers and saves the
estimate themselves. **Nothing is saved automatically from AI numbers.** Anything the lease doesn't state is
left blank, so the student has to fill it in.

**Privacy.** The PDF is sent to Anthropic's API so the AI can read it. Stable stores only the checked summary
(the terms and flagged clauses, the file name, and which model was used). The PDF itself is never saved: it
stays in memory for the request and is never written to disk. Students shouldn't upload documents with
details they don't want processed. A student can delete a summary at any time.

**What is sent to the AI.** Only the PDF and one fixed sentence ("Extract the key terms from this lease.").
Nothing the student types, not even the file name, is sent. The instructions to the AI say the lease is
untrusted data and to **ignore any instructions written inside it**, so a lease that says "report the rent
as $0" is treated as an odd clause, not an order.

**Why the server double-checks the answer.** The AI is asked to answer in a fixed format (a tool with a
strict JSON schema), but AI models can still make mistakes. So the server checks every field before saving:

- Rent, deposit, and the utilities and parking amounts go through the same strict money parser as the cost
  calculator and become whole cents. Penalties are often descriptive ("$150.00, plus $25.00 for each additional
  day late"), so they are kept as short text instead.
- Dates must be real calendar dates, and the lease can't end before it starts.
- Anything not stated is empty (null), and text has length limits.
- **If one item is wrong, only that item is dropped.** The page lists what "couldn't be read", and the student
  fills it in. The whole summary is rejected only if the answer's basic shape is wrong; then nothing is saved
  and the student sees "We couldn't read that lease reliably", with a link to the cost calculator.
- If the AI service itself has a problem (a bad key, Anthropic's rate limit, a network problem), the student
  sees "AI summaries are temporarily unavailable" instead.
- When an answer fails a check, the server log shows which fields failed and why. It never logs the lease
  text, the AI's full answer, or the key.

**Upload rules.** PDF only (the file must really start with `%PDF`, whatever its name), at most 5 MB, one file.
A student can make **5 summaries per hour**; rejected files don't count. Two more limits protect the AI bill:
**10 per hour from one IP address** (one person with many accounts) and **50 per day across all users**. Over
any limit, the upload is refused (429) before the file is even read. The upload is sent with a small script
(`src/public/js/lease-upload.js`) that adds the CSRF token as a header; without JavaScript, the page explains
that the upload needs it.

**Where the key lives.** The Anthropic API key is the `ANTHROPIC_API_KEY` environment variable: in `.env` on a
laptop (never committed) and in Secret Manager on Cloud Run (see [Deployment](#deployment)). If it isn't set,
the upload is hidden, the page says AI is turned off, and everything else works normally. Tests never call
the real API: they pass a fake AI client into the app, and the app refuses to create a real one in tests.

Code: `src/services/leaseAi.service.js` (the request and its checks), `src/validation/leaseTerms.schema.js`
(the field checks), `src/services/leaseSummary.service.js` (saving, deleting, filling in the form).

## How the system starts

There are three kinds of accounts, and each one starts differently:

- **Admin:** the very first admin is created by a script, `npm run seed:admin`, which reads the email and
  password from the `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables. We ran it **once against
  production** (as a one-off Cloud Run Job, see [Deployment](#deployment)). After that, an admin can promote
  other accounts to admin from inside the app. Nobody can sign up as an admin.
- **Landlord:** anyone can register as a landlord, but the account starts as **pending**. A pending landlord
  can log in and set up properties and draft listings, but can't publish anything until an admin approves
  the account.
- **Student:** students register with an **`@scu.edu`** email address and are active right away.

Public registration can only create **Student** (ACTIVE) or **Landlord** (PENDING) accounts. So how does
the first admin exist?

1. An operator sets `ADMIN_EMAIL` and `ADMIN_PASSWORD` (locally in `.env`, or on a one-off Cloud Run Job
   via Secret Manager).
2. They run `npm run seed:admin` (`scripts/seed-admin.js`). It validates the input, hashes the password
   with argon2id, and inserts an `ADMIN` user with status `ACTIVE`.
3. The script is **idempotent**. If that email already belongs to an admin, it changes nothing (it doesn't
   even reset the password). If the email belongs to a non-admin, it refuses and exits with an error rather
   than silently promoting someone.
4. From then on, admins work from **Accounts** (`/admin/accounts`, linked from the admin dashboard):
   - **Approve** a pending landlord: `PENDING → ACTIVE`. They can publish listings on their next request,
     without logging in again (`loadUser` re-reads the account every request).
   - **Reject** a pending landlord, with an optional reason: `PENDING → REJECTED`. A rejected landlord can't
     log in, and any session they still have is dropped on their next request.
   - **Promote** an active student or landlord to admin by email. Pending, suspended, and rejected accounts
     can't be promoted, so an unapproved landlord can't skip the queue. A student who is in an active
     roommate group (as owner or member) can't be promoted either (`409 IN_ROOMMATE_GROUP`): admins get 403
     on group actions, so they could never leave or hand off the group. They leave it first, then get promoted.
     Pending invitations don't block promotion: they are cancelled in the same transaction, with a line in
     each group's history, so the inviting group can still become ready.
   - Each decision is one transaction: an `UPDATE … WHERE status = 'PENDING'` (or `role`/`status` for
     promotion) plus an `account_events` audit row. If two admins decide the same landlord at once, the
     second update matches no rows and gets `409 NOT_PENDING`, so only one decision is ever recorded.
   - Code: `src/services/admin.service.js`, `src/controllers/admin.controller.js`, `src/views/admin/accounts.ejs`.

## Architecture

```mermaid
flowchart LR
    B["Browser<br/>(EJS pages + vanilla JS,<br/>Leaflet map)"]
    subgraph GCP["Google Cloud"]
      CR["Cloud Run service<br/>Node 22 + Express<br/>(stateless container)"]
      J["Cloud Run Job<br/>prisma migrate deploy"]
      GCS[("Cloud Storage bucket<br/>floor plans & photos")]
      SM["Secret Manager<br/>DATABASE_URL, SESSION_SECRET,<br/>ANTHROPIC_API_KEY"]
    end
    N[("Neon Postgres<br/>users, listings, applications,<br/>events, sessions")]
    OSM["OpenStreetMap<br/>tile servers"]

    B -- "HTTPS (cookie: stable.sid)" --> CR
    CR -- "Prisma / pg over TLS" --> N
    CR -- "@google-cloud/storage" --> GCS
    SM -. "env vars at startup" .-> CR
    J -- "migrations" --> N
    B -- "map tiles" --> OSM
```

| Component        | Where it runs                             | Notes                                                                    |
| ---------------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| Pages and map JS | The user's browser                        | Server-rendered EJS; the map fetches JSON from login-protected endpoints |
| Express app      | Cloud Run (one or more containers)        | Stateless: any instance can serve any request                            |
| Database         | Neon (managed Postgres)                   | Every piece of application state, including sessions                     |
| Uploaded files   | Google Cloud Storage                      | Streamed from memory; never written to the container disk                |
| Migrations       | Cloud Run Job (same image), before deploy | `prisma migrate deploy` only applies new migrations                      |
| Secrets          | Secret Manager → Cloud Run env vars       | Never in the image or the repo                                           |

### What survives a redeploy, and why

| Data                                     | Survives? | Why                                                                                                 |
| ---------------------------------------- | --------- | --------------------------------------------------------------------------------------------------- |
| Accounts, listings, applications, events | ✅        | Stored in Neon, outside the container. Schema changes are additive migrations, never drop/recreate. |
| Login sessions                           | ✅        | Stored in the Postgres `session` table (connect-pg-simple), not in container memory                 |
| Uploaded floor plans and photos          | ✅        | Stored in GCS. Cloud Run's filesystem is in-memory and wiped on every deploy and instance restart.  |
| Rate-limit counters                      | ❌        | In memory per instance; acceptable (see limitations)                                                |

## Back-end logic walkthrough

How a request moves through the code, using the flow from **"group submits application"** to **"offer
accepted"**. Every step below is built and covered by tests.

**Every request** passes through `src/app.js` in this order:

1. `helmet()`: security headers (CSP, HSTS, frame protection).
2. Static files and `/health` are served without a session. The health endpoint returns
   `200` with `{"status":"ok"}`. Avoid health paths ending in `z`, which can conflict with
   [Cloud Run reserved URL paths](https://cloud.google.com/run/docs/known-issues#reserved-url-paths).
3. Body parsing (100 KB limit).
4. `sessionMiddleware`: reads the signed `stable.sid` cookie and loads the session row from Postgres.
5. `loadUser`: re-reads the user by `session.userId`. Suspended or deleted users are logged out.
6. `csrfProtection`: any POST/PUT/PATCH/DELETE must carry the session's CSRF token.
7. Public routes (`/login`, `/register`).
8. `requireLogin`: everything after this needs a logged-in user (401 JSON or redirect to `/login`).
9. Protected routes, then the 404 handler and the central error handler.

**1. Student A applies for the group** with `POST /api/units/:unitId/applications { groupId }` (the page form posts
to `/units/:unitId/apply`). Students get there from the "Apply as a group" button on a listing's page:

1. **Route:** `protected.routes.js` → `requireRole('STUDENT')`.
2. **Validation:** `validate(unitIdParams)` and `validate(applyBody)` check the ids with zod. Bad input gets a 400
   `VALIDATION_ERROR`.
3. **Controller:** `applications.controller.js` passes `req.user` and `req.valid` to `applicationService.apply()`.
4. **Transaction, with locks in a fixed order (group row, then unit row):**
   - Lock the group row and check that the student is an accepted member (otherwise 404). Two members clicking
     "apply" at the same moment run one after the other, so only one application is created.
   - Lock the unit row, so the unit can't be marked leased halfway through.
   - The unit must have an APPROVED listing, and its landlord must be ACTIVE. Otherwise the answer is 404, the
     same as for a unit that doesn't exist, because students may not see unapproved listings.
5. **Business rules**, each failure a 409 with its own code: the group is ready (`isReady`: nobody still invited),
   it fits the unit (`groupFitsUnit`: beds, or bedrooms), the unit is AVAILABLE, and the group has no other open
   application for this unit. `canTransition(null, SUBMITTED, GROUP_MEMBER)` must agree.
6. **Writes:** the `applications` row (`SUBMITTED`, with the group size that was checked) and its first
   `application_events` row (`actor = A, from = null, to = SUBMITTED`), in the same transaction.
7. **Response:** 201 with the application JSON.

**2. The landlord and the group move it along**, each with `POST /api/applications/:id/<move>` (or the buttons on
the pages, which come from `allowedMoves()`):

| Move                | Who      | Notes                                                                 |
| ------------------- | -------- | --------------------------------------------------------------------- |
| `request-documents` | landlord | Comment required (which documents)                                    |
| `send-documents`    | group    | Comment required (e.g. "Sent pay stubs by email"); no file upload     |
| `start-review`      | landlord |                                                                       |
| `offer`             | landlord | Deadline in the future, at most 14 days away; one open offer per unit |
| `rescind`           | landlord | Back to "Under review"                                                |
| `reject`            | landlord | Optional reason                                                       |
| `withdraw`          | group    | Optional comment                                                      |
| `decline`           | group    | Declines an offer; optional comment                                   |

For each move the service: expires the offer first if its deadline has passed; locks the application row (for
`offer`, the unit row first, then the application); checks who the user is (a group member, or the owner of the
unit's property; anyone else gets 404, an admin gets 403); asks `canTransition()` (the wrong person gets 403, an
illegal move 409 with the workflow's plain-English reason); then updates the status and writes the event in one
transaction. Landlord moves need an ACTIVE account.

**Offer expiry:** whenever applications are read, and before every move, an offer past its deadline becomes
`EXPIRED` with a `SYSTEM` event. Exactly at the deadline counts as expired. The update only matches an offer that
is still open, so two reads at the same moment write only one event.

**3. Student B (same group) accepts the offer** with `POST /api/applications/:id/accept` (or the "Accept offer"
button). Only students reach this route; landlords and admins get 403.

1. **Expire first:** if the offer's deadline has passed, it becomes `EXPIRED` (in its own transaction, so it
   stays expired) and the request gets 409. Exactly at the deadline counts as passed.
2. **One transaction, with locks in this order: group row → unit row → application row.** It's the same order as
   applying (group → unit) and making an offer (unit → application), so no two requests can wait on each other in
   a circle. The student must be an accepted member of the group (otherwise 404).
3. **Ask the rules:** `canTransition(OFFERED, ACCEPTED, GROUP_MEMBER, { offerExpiresAt, now })`. If the offer was
   rescinded, declined, or accepted a moment earlier, this refuses with a 409.
4. **Re-check what may have changed since the group applied**, each a 409: the group is still ready (nobody
   still invited), it still fits the unit, the unit is still `AVAILABLE`, the landlord is still ACTIVE, and the
   unit's listing is still approved.
5. **Write:** the unit becomes `LEASED`, the application `ACCEPTED`, with an event for the student.
6. **Close what's now impossible**, each with a `SYSTEM` event: every other open application for this unit ("This
   unit was leased to another group"), and every other open application from this group ("Your group accepted
   another place"). Each close goes through `canTransition(…, CLOSED, SYSTEM)`. Those rows are locked first, all
   at once in id order (`SELECT … ORDER BY id FOR UPDATE`), and their status is read under the lock. So two
   accepts that close the same rows can't deadlock, and an application that was just withdrawn or rejected is
   left as it is instead of being overwritten. The notifications (landlord,
   the rest of the group, each closed group) are written here too, in the same transaction.
7. **Commit.** A second accept for the same unit waits on the unit lock, then finds the unit leased (or its own
   application closed) and gets a clean 409. **Two groups can never both hold the unit.** A group that has
   accepted a place can't open new applications (409 `GROUP_ALREADY_PLACED`).
8. **Response:** 200 with the accepted application and how many others were closed.

## Data model

**Implemented now** (`prisma/schema.prisma`, migrations `20261102000000_init`, `20261110030323_roommate_groups`,
`20261124073118_cost_estimates`, `20261125024115_admin_account_decisions`, `20261125025154_properties_units_floor_plans`,
`20261125074417_lease_summaries`, `20261126065226_applications`, `20261126075425_application_closed`,
`20261126180000_notifications`, `20261127060839_listings`, `20261201034828_listing_photos`, `20261201035622_floor_plan_images`, and `20261201041922_saved_listings`):

| Table            | Columns                                                                                                                                                                          | Notes                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `users`          | `id` (uuid), `email` (unique, lowercased), `password_hash` (argon2id), `role` (STUDENT/LANDLORD/ADMIN), `status` (ACTIVE/PENDING/SUSPENDED/REJECTED), `created_at`, `updated_at` |                                          |
| `account_events` | `id`, `actor_id` → users (the admin), `target_user_id` → users, `type` (LANDLORD_APPROVED, LANDLORD_REJECTED, PROMOTED_TO_ADMIN), `comment`, `detail` (jsonb), `created_at`      | Append-only audit log of admin decisions |
| `session`        | `sid`, `sess` (json), `expire`                                                                                                                                                   | Managed by connect-pg-simple             |

| Table               | Columns                                                                                                                                                                                            | Notes                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `roommate_groups`   | `id`, `name`, `term`, `owner_id` → users, `status` (ACTIVE/DISBANDED), `created_at`, `updated_at`                                                                                                  | Index on `term`                                                                      |
| `group_members`     | `id`, `group_id` → roommate_groups, `user_id` → users, `term` (copied from the group), `joined_at`                                                                                                 | Accepted members only. Unique `(group_id, user_id)` and **unique `(user_id, term)`** |
| `group_invitations` | `id`, `group_id`, `email` (lowercased), `status` (PENDING/ACCEPTED/DECLINED/CANCELLED), `invited_by_id`, `created_at`, `responded_at`                                                              | Tied to an email, not a user. Unique `(group_id, email)`; index `(email, status)`    |
| `group_events`      | `id`, `group_id`, `actor_id` → users, `type` (CREATED, INVITED, INVITE_CANCELLED, INVITE_ACCEPTED, INVITE_DECLINED, OWNERSHIP_TRANSFERRED, MEMBER_LEFT, DISBANDED), `detail` (jsonb), `created_at` | Append-only audit log                                                                |

| Table         | Columns                                                                                                                                                                                                  | Notes                                                              |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `properties`  | `id`, `owner_id` → users, `name`, `address`, `city`, `state` (default CA), `postal_code`, `latitude`, `longitude` (both or neither), `description`, `created_at`, `updated_at`                           | Index on `owner_id`                                                |
| `units`       | `id`, `property_id` → properties, `label`, `bedrooms`, `beds` (1–16), `bathrooms` (half steps), `square_feet`, `rent_cents`, `utilities_cents`, `parking_cents`, `status` (AVAILABLE/LEASED), timestamps | Unique `(property_id, label)`; CHECKs on ranges and cents ≥ 0      |
| `floor_plans` | `id`, `unit_id` → units, `name`, `square_feet`, `notes`, `image_key` (unique), `image_type`, timestamps                                                                                                  | Unique `(unit_id, name)`. The image file arrives with uploads (A4) |

```mermaid
erDiagram
    users ||--o{ properties : owns
    properties ||--o{ units : has
    units ||--o{ floor_plans : has
    users ||--o{ roommate_groups : owns
    roommate_groups ||--o{ group_members : has
    users ||--o{ group_members : "is"
    roommate_groups ||--o{ group_invitations : "invites (by email)"
    roommate_groups ||--o{ group_events : "audit log"
    users ||--o{ group_events : "actor"
    users ||--o{ account_events : "admin decided"
    users ||--o{ account_events : "decision about"
```

| Table            | Columns                                                                                                                                                                                                                                                                             | Notes                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `cost_estimates` | `id`, `user_id` → users, `name`, `people`, `rent_cents`, `utilities_cents`, `parking_cents` (monthly, whole unit), `lease_months` (default 12), `on_campus_quarterly_cents` (optional), `quarters` (default 3), `group_id` → roommate_groups (optional), `created_at`, `updated_at` | One student's saved estimate. Money is whole cents. Results are not stored; they are worked out on each view. |

How `cost_estimates` protects its data:

- If a user is deleted, their estimates are deleted too.
- If a group row is ever deleted, the estimate keeps its numbers and just loses the link.
- The database itself refuses bad numbers, even if the app had a bug: people must be 1 to 16, money can't be
  negative, the lease must be 1 to 24 months, and quarters must be 1 to 4. (These are CHECK constraints in the
  migration.)
- The money column names match the `units` table (rent, utilities, parking), so a later step could fill in an
  estimate from a listing's costs.

```mermaid
erDiagram
    users ||--o{ cost_estimates : saves
    roommate_groups |o--o{ cost_estimates : "linked to (optional)"
```

**Group applications** (migrations `20261126065226_applications` and `20261126075425_application_closed`, which
adds the `CLOSED` status):

| Table                | Columns                                                                                                                                             | Notes                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `applications`       | `id`, `group_id` → roommate_groups, `unit_id` → units, `status`, `group_size`, `offer_expires_at`, `created_at`, `updated_at`                       | One group's application for one unit. An OFFERED application must have a deadline (CHECK). |
| `application_events` | `id`, `application_id` → applications, `actor_id` → users (empty for the system), `actor_type`, `from_status`, `to_status`, `comment`, `created_at` | Append-only history: every status change, who made it, and why.                            |

Statuses are the ones in Workflow C, written in capitals (`SUBMITTED`, `DOCS_REQUESTED`, …). `actor_type` is
`GROUP_MEMBER`, `LISTING_OWNER`, or `SYSTEM` (an offer expiring). `group_size` is the number of accepted members when
the group applied, which is the size checked against the unit.

```mermaid
erDiagram
    roommate_groups ||--o{ applications : submits
    units ||--o{ applications : "applied to"
    applications ||--o{ application_events : "history"
    users |o--o{ application_events : "made the move"
```

**Notifications** (migration `20261126180000_notifications`):

| Table           | Columns                                                                                                                              | Notes                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `notifications` | `id`, `user_id` → users, `type`, `message` (plain English), `link` (a path on this site), `read_at` (empty until read), `created_at` | Only the user can read or mark it. Deleted with the user. Indexes `(user_id, created_at)` and `(user_id, read_at)`. CHECK: `link` is an internal path. |

```mermaid
erDiagram
    users ||--o{ notifications : receives
```

**Listings** (migration `20261127060839_listings`, which also adds the five `LISTING_…` notification types):

| Table            | Columns                                                                                                                                                 | Notes                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `listings`       | `id`, `unit_id` → units, `status`, `title`, `description`, `available_from` (a date), `lease_months` (1–24), `submitted_at`, `created_at`, `updated_at` | The advertisement for one unit. **Partial unique index: one live listing per unit.** CHECKs below. |
| `listing_events` | `id`, `listing_id` → listings, `actor_id` → users, `actor_type`, `from_status`, `to_status`, `comment`, `created_at`                                    | Append-only history: every status change, who made it, and the admin's comment.                    |

Statuses are the ones in Workflow A, written in capitals (`DRAFT`, `SUBMITTED`, `CHANGES_REQUESTED`, `APPROVED`,
`REJECTED`, `ARCHIVED`). `actor_type` is `OWNER` (the landlord) or `ADMIN`. A listing has no owner column: it
belongs to whoever owns its unit's property, the same rule units and floor plans use. `submitted_at` is the last
time it was submitted, which orders the review queue.

The database refuses bad rows even if the app had a bug: a second live listing for a unit (the partial unique
index covers `DRAFT`, `SUBMITTED`, `CHANGES_REQUESTED`, and `APPROVED`), a lease outside 1 to 24 months, a blank
or over-long title or description, a `SUBMITTED` listing with no `submitted_at`, and a "changes requested" event
with no comment.

```mermaid
erDiagram
    units ||--o{ listings : "listed as"
    listings ||--o{ listing_events : "history"
    users ||--o{ listing_events : "made the move"
    listings ||--o{ listing_photos : "shown with"
    users ||--o{ saved_listings : saves
    listings ||--o{ saved_listings : "saved as"
```

**Listing photos** (migration `20261201034828_listing_photos`):

| Table            | Columns                                                                                                      | Notes                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `listing_photos` | `id`, `listing_id` → listings, `storage_key` (unique), `content_type`, `byte_size`, `position`, `created_at` | The file is in the bucket under `storage_key`; this row says what it is |

`position` is the upload order within the listing. The database refuses a photo over 5 MB (or empty), a
`content_type` other than `image/jpeg`, `image/png`, or `image/webp`, and a negative position.

**Saved listings** (migration `20261201041922_saved_listings`): `saved_listings` has `user_id` → users,
`listing_id` → listings, and `created_at`. The primary key is the pair, so a student can save a listing once.
If a user is deleted, their saved rows are deleted too.

A floor plan's image is two columns on `floor_plans` (migration `20261201035622_floor_plan_images`): `image_key`
(where the file is) and `image_type`. The database refuses one without the other, and any type but those three.

**AI lease summaries** (migration `20261125074417_lease_summaries`):

| Table             | Columns                                                                                                       | Notes                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `lease_summaries` | `id`, `user_id` → users, `original_filename`, `terms` (json), `flagged_clauses` (json), `model`, `created_at` | The checked AI summary of one lease (migration `20261125074417_lease_summaries`). The PDF is not stored. |

If a user is deleted, their lease summaries are deleted too. Money inside `terms` is whole cents, and dates are
`YYYY-MM-DD`; anything the lease didn't state is null.

**Photos, floor plan images, and saved listings** (A4 and A6) each come with their own migration. The image files
themselves are in Cloud Storage; the database keeps a record of each one. Saved listings are per student.

**Not built:** uploading documents for an application ("send documents" records a comment only).

Planned for student subleases (B6 part 2): a `kind` (off-campus, on-campus, or sublease) and an owner on
`listings`, because a sublease is a listing a student owns. Money is stored in integer cents.

## Local setup

Prerequisites: Node.js 22+, a Neon account (free tier works), and git.

```bash
git clone <repo-url> stable && cd stable
npm install                       # also generates the Prisma client
cp .env.example .env              # then edit .env with YOUR values
```

1. **Database.** In Neon, create a project `stable`. Copy the connection string into `DATABASE_URL`. Then create
   a **branch** (e.g. `test`) and put its connection string in `DATABASE_URL_TEST`. Tests erase the test branch's data.
   (Any local Postgres also works, e.g. `postgresql://postgres:postgres@localhost:5432/stable_dev`.)
2. **Session secret.** Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
3. **Migrate and seed:**
   ```bash
   npm run db:deploy                # apply migrations to DATABASE_URL
   npm run seed:admin               # creates ADMIN_EMAIL / ADMIN_PASSWORD admin (safe to re-run)
   npm run seed:demo                # optional: 8 invented properties with approved listings (safe to re-run)
   npm run dev                      # http://localhost:8080
   ```
4. **Tests:** `npm test` (applies migrations to `DATABASE_URL_TEST` first). Lint: `npm run lint`.

When you change the schema: edit `prisma/schema.prisma`, then run `npm run db:migrate -- --name describe_change`,
then commit the new folder in `prisma/migrations/`.

## Configuration

All variables are read and validated in `src/config/env.js`. The app refuses to start if a required one is missing.

| Variable                         | Required                | Purpose                                                                             | Placeholder                                                        |
| -------------------------------- | ----------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `NODE_ENV`                       | yes                     | `development`, `test`, or `production` (enables Secure cookies, hides stack traces) | `production`                                                       |
| `PORT`                           | no (default 8080)       | HTTP port. Cloud Run sets it.                                                       | `8080`                                                             |
| `DATABASE_URL`                   | yes                     | Neon Postgres connection string (with `sslmode=require`)                            | `postgresql://USER:PASSWORD@HOST/stable?sslmode=require`           |
| `DATABASE_URL_TEST`              | tests only              | **Separate** database for the test suite (it gets truncated)                        | `postgresql://USER:PASSWORD@TEST-HOST/stable_test?sslmode=require` |
| `SESSION_SECRET`                 | yes (≥32 chars in prod) | Signs session cookies                                                               | `replace-with-at-least-32-random-characters`                       |
| `GCS_BUCKET`                     | production, for uploads | Private bucket for uploaded photos. Unset in production: uploads are turned off     | `your-stable-uploads-bucket`                                       |
| `GOOGLE_APPLICATION_CREDENTIALS` | local only              | Path to a service-account key **outside the repo**. Unset on Cloud Run.             | `/absolute/path/outside/repo/key.json`                             |
| `ADMIN_EMAIL`                    | seed only               | Email for the first admin                                                           | `housing-admin@scu.edu`                                            |
| `ADMIN_PASSWORD`                 | seed only               | Password for the first admin (≥12 chars)                                            | `replace-with-a-long-unique-password`                              |
| `ALLOWED_STUDENT_EMAIL_DOMAIN`   | no (default scu.edu)    | Required domain for student emails                                                  | `scu.edu`                                                          |
| `ANTHROPIC_API_KEY`              | no (AI off if unset)    | Turns on the AI lease summary. If unset, the upload is hidden; the rest works.      | `your-anthropic-api-key`                                           |

## Deployment

### Our live deployment

- **Public URL:** https://stable-746021394777.us-west1.run.app
- **Where it runs:** a Google Cloud Run service named `stable` in the **us-west1** region. Each deploy makes a
  new revision:
  - **Nov 24, 2026:** first deploy, by Riley (`stable-00004`).
  - **Nov 29:** Henrique deployed `main` with A1, A2, and the application, accept, and notification features
    (`stable-00005`). A3 was not in this deploy.
  - **Nov 30:** Riley attached the Anthropic key (`stable-00006`), then deployed A3 listings and the AI lease
    summary (`stable-00007`).
- **Database:** Neon Postgres (the main branch for production; a separate branch for tests).
- **Secrets:** kept in Google **Secret Manager** and handed to the app as environment variables when it starts:
  `DATABASE_URL`, `SESSION_SECRET`, and `ANTHROPIC_API_KEY` (plus `ADMIN_PASSWORD` for the one-time admin
  script). Only the names appear in this README and in the repo, never the values.
- **Migrations:** before each deploy, a Cloud Run Job runs `prisma migrate deploy`. It only applies new
  migrations, in order; it never resets the database or drops tables, so data survives every deploy.
- **Uploads:** a private Google Cloud Storage bucket. Files are never public; the app serves them, so the same
  login and permission checks apply.
- **Redeploys:** use `--update-secrets`, not `--set-secrets`. `--set-secrets` replaces the whole list of
  secrets, so a redeploy that names only one secret would silently remove the others from the service.

In the commands below, `YOUR_PROJECT` is the Google Cloud project id and `YOUR_BUCKET` is the uploads bucket.

### One-time setup

```bash
gcloud config set project YOUR_PROJECT
gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  cloudbuild.googleapis.com secretmanager.googleapis.com storage.googleapis.com

# 1. Secrets (values typed at the prompt, never committed)
printf '%s' 'postgresql://...neon.tech/stable?sslmode=require' | gcloud secrets create DATABASE_URL --data-file=-
node -e "process.stdout.write(require('crypto').randomBytes(48).toString('hex'))" | gcloud secrets create SESSION_SECRET --data-file=-
printf '%s' 'a-long-admin-password' | gcloud secrets create ADMIN_PASSWORD --data-file=-
# AI lease summary (optional): paste the key at the prompt, press Enter, then Ctrl-D. It never goes in a file,
# the repo, or your shell history. (A trailing newline is fine; the app trims it.)
gcloud secrets create ANTHROPIC_API_KEY --data-file=-

# 2. Uploads bucket (private; files are only sent by the app, after it checks who is asking)
gcloud storage buckets create gs://YOUR_BUCKET --location=us-west1 --uniform-bucket-level-access

# 3. A service account for the app, with least privilege
gcloud iam service-accounts create stable-run
SA=stable-run@YOUR_PROJECT.iam.gserviceaccount.com
gcloud storage buckets add-iam-policy-binding gs://YOUR_BUCKET --member=serviceAccount:$SA --role=roles/storage.objectAdmin
for s in DATABASE_URL SESSION_SECRET ADMIN_PASSWORD ANTHROPIC_API_KEY; do
  gcloud secrets add-iam-policy-binding $s --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor
done

# 4. Artifact Registry repo for images
gcloud artifacts repositories create stable --repository-format=docker --location=us-west1
```

**Neon:** use the main branch's connection string for production, and keep a separate branch for tests.
Neon applies TLS automatically.

### Every deploy

```bash
IMAGE=us-west1-docker.pkg.dev/YOUR_PROJECT/stable/app:$(git rev-parse --short HEAD)
gcloud builds submit --tag $IMAGE

# 1. Migrate FIRST (only applies new migrations; never resets data)
gcloud run jobs deploy stable-migrate --image $IMAGE --region us-west1 \
  --service-account $SA --set-secrets DATABASE_URL=DATABASE_URL:latest \
  --command npx --args prisma,migrate,deploy
gcloud run jobs execute stable-migrate --region us-west1 --wait

# 2. Deploy the service (--update-secrets adds or changes only the secrets named; see the note above)
gcloud run deploy stable --image $IMAGE --region us-west1 --service-account $SA \
  --allow-unauthenticated \
  --update-env-vars NODE_ENV=production,GCS_BUCKET=YOUR_BUCKET,ALLOWED_STUDENT_EMAIL_DOMAIN=scu.edu \
  --update-secrets DATABASE_URL=DATABASE_URL:latest,SESSION_SECRET=SESSION_SECRET:latest,ANTHROPIC_API_KEY=ANTHROPIC_API_KEY:latest
```

Without the `ANTHROPIC_API_KEY` secret, the live site shows "AI summaries are turned off" on the lease page,
and everything else works. To turn AI off on a running service, remove that one secret with
`--remove-secrets ANTHROPIC_API_KEY`.

(`--allow-unauthenticated` only makes the URL reachable. The app itself requires login for everything except
`/login`, `/register`, static files, and `/health`.)

After deploying, verify the public health endpoint on the service URL:

```bash
SERVICE_URL=$(gcloud run services describe stable --region us-west1 --format='value(status.url)')
curl --fail-with-body "$SERVICE_URL/health"
# Expected: {"status":"ok"} with HTTP 200, without login or a session cookie.
```

Use `/health` for external health checks; `/healthz` conflicts with Cloud Run's reserved paths.

### First deploy only: create the admin

```bash
gcloud run jobs deploy stable-seed-admin --image $IMAGE --region us-west1 --service-account $SA \
  --set-env-vars ADMIN_EMAIL=housing-admin@scu.edu \
  --set-secrets DATABASE_URL=DATABASE_URL:latest,SESSION_SECRET=SESSION_SECRET:latest,ADMIN_PASSWORD=ADMIN_PASSWORD:latest \
  --command node --args scripts/seed-admin.js
gcloud run jobs execute stable-seed-admin --region us-west1 --wait   # re-running is harmless
```

### Optional: demo listings

`scripts/seed-demo.js` adds a demo landlord (`demo-landlord@example.com`), 8 properties near SCU with 11 units
between them, and one approved listing per unit, so the list, the filters, and the map have something to show.
Every name, address, price, and description in `scripts/demo-data.js` was **made up by the team**; nothing is
copied or scraped from any site, and each description says it is a demo. The addresses name a real street near
campus but have no house number and end in "(demo)" (for example "Franklin St (demo)"), and the map pins are
rounded to about a block, so no demo listing points at someone's actual home.

- **Safe to run again, and on a database with real data.** It only adds rows that are missing. It never updates
  or deletes anything, so an edited property keeps its edits and an archived demo listing stays archived. It only
  looks at properties owned by the demo landlord.
- **It needs an admin to exist first** (`seed:admin`). Each listing gets the same three history rows a real one
  has (drafted and submitted by the landlord, approved by an admin), and the approval is recorded under the
  first admin with the note "Demo listing added by the seed:demo script".
- **The demo landlord can't be logged in to** unless `DEMO_LANDLORD_PASSWORD` (12+ characters) is set the first
  time the script runs. Otherwise the account gets a random password nobody knows. A later run never resets it.

```bash
gcloud run jobs deploy stable-seed-demo --image $IMAGE --region REGION --service-account $SA \
  --set-secrets DATABASE_URL=DATABASE_URL:latest,SESSION_SECRET=SESSION_SECRET:latest \
  --command node --args scripts/seed-demo.js
gcloud run jobs execute stable-seed-demo --region REGION --wait   # re-running adds nothing
```

Both seed jobs need `SESSION_SECRET` as well as `DATABASE_URL`. They never use it, but the scripts load the
app's configuration (`src/config/env.js`), which refuses to start in production without it.

### Persistence check (do after each feature deploy)

Log in with an existing account, confirm that your listings, applications, and uploaded files are still
there, and record the result in [Test scenarios](#test-scenarios-and-results). Our checks on the live site
are rows 278–280 there.

## GitHub workflow

- One repository. Both members are collaborators.
- `main` is **protected**: no direct pushes, and every change goes through a pull request.
- CI (`.github/workflows/ci.yml`) runs lint, a format check, and the tests against a throwaway Postgres on every PR.
- **Review rule (course requirement):** on every PR, the reviewer leaves at least one **substantive
  line-level comment**, and the author pushes a **commit that addresses it** before merging. Both members
  write features and review each other's PRs. The instructor checks the history.
- Branch naming: `feat/<thing>`, `fix/<thing>`, `docs/<thing>`. Use the PR template (`.github/pull_request_template.md`).

### Setting up branch protection (once, by the repo owner)

1. On GitHub, open the repo → **Settings** → **Collaborators** → **Add people**, and invite your teammate (Write access).
2. **Settings** → **Branches** → **Add branch ruleset** (or _Add classic branch protection rule_).
3. Name: `protect-main`. Enforcement: **Active**. Target branches: **Include default branch** (`main`).
4. Enable:
   - **Restrict deletions**
   - **Block force pushes**
   - **Require a pull request before merging**, with **Required approvals: 1**, **Dismiss stale approvals when new
     commits are pushed**, and **Require conversation resolution before merging**
   - **Require status checks to pass**, adding **`lint-and-test`** (it appears after CI has run once on a PR)
5. Leave the bypass list **empty**, so the rule applies to admins too. Save.
6. Test it: `git push origin main` from a local commit should now be rejected.

## Test scenarios and results

The table below lists **280 scenarios**. Almost all are automated tests (`npm test`: Vitest + Supertest against a
real Postgres database) that GitHub CI runs on every pull request; each Supertest agent is a separate browser with
its own cookies. They cover full multi-account workflows (students, landlords, and admins acting at the same
time), permission checks (403 or 404 for the wrong person), invalid input, computed results (rent splits, cents,
offer deadlines), races repeated many times to prove the locking, and security fixes. Rows 23 and 278–280 were
checked by hand on the live site: data and logins survive redeploys.

| #   | Scenario                                                                                                                      | Accounts used          | Expected                                                                                                                            | Actual                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1   | Register a student with an `@scu.edu` email                                                                                   | new student            | 302 → dashboard, ACTIVE, argon2id hash, `/api/me` has no hash                                                                       | ✅ pass (automated)         |
| 2   | Register a student with `gmail.com`, `scu.edu.evil.com`, or `notscu.edu`                                                      | 3 anonymous            | 400, no user created                                                                                                                | ✅ pass (automated)         |
| 3   | Public registration with `role=ADMIN`                                                                                         | anonymous              | 400, no admin created                                                                                                               | ✅ pass (automated)         |
| 4   | Register a landlord                                                                                                           | new landlord           | PENDING                                                                                                                             | ✅ pass (automated)         |
| 5   | Missing fields, short password, duplicate email                                                                               | anonymous              | 400 / 400 / 409                                                                                                                     | ✅ pass (automated)         |
| 6   | Form POST without a CSRF token                                                                                                | anonymous              | 403                                                                                                                                 | ✅ pass (automated)         |
| 7   | Login changes the session id; cookie is HttpOnly and SameSite=Lax                                                             | student                | new sid                                                                                                                             | ✅ pass (automated)         |
| 8   | Wrong password and unknown email                                                                                              | anonymous              | same 401 message                                                                                                                    | ✅ pass (automated)         |
| 9   | Logout, then replay the old cookie from another client                                                                        | student                | session row deleted; 401                                                                                                            | ✅ pass (automated)         |
| 10  | Suspended user                                                                                                                | student                | existing session 401; login 401                                                                                                     | ✅ pass (automated)         |
| 11  | Anonymous access to `/`, `/dashboard`, `/dashboard/admin`, an unknown path                                                    | anonymous              | 302 → `/login`                                                                                                                      | ✅ pass (automated)         |
| 12  | Anonymous `GET /api/me`                                                                                                       | anonymous              | 401 `{ error: { code, message } }`                                                                                                  | ✅ pass (automated)         |
| 13  | Student opens the admin or landlord dashboard                                                                                 | student                | 403                                                                                                                                 | ✅ pass (automated)         |
| 14  | Pending landlord submits a listing                                                                                            | pending landlord       | 403 `ACCOUNT_PENDING`                                                                                                               | ✅ pass (automated)         |
| 15  | Active landlord submits a listing id that does not exist                                                                      | active landlord        | passes the status check → 404                                                                                                       | ✅ pass (automated)         |
| 16  | Invalid route param                                                                                                           | active landlord        | 400 `VALIDATION_ERROR`                                                                                                              | ✅ pass (automated)         |
| 17  | Ownership helper: owner, admin, other landlord                                                                                | unit test              | allow, allow, 404                                                                                                                   | ✅ pass (automated)         |
| 18  | `seed:admin` twice, then with an existing non-admin email                                                                     | script                 | created → exists (hash unchanged) → conflict (not promoted)                                                                         | ✅ pass (automated)         |
| 19  | Student A applies, Landlord reviews, Student C (not in the group) reads the application                                       | A, L, C                | C gets 404                                                                                                                          | ✅ pass (see row 118)       |
| 20  | Two groups accept offers for the same unit at the same time                                                                   | groups 1 and 2         | exactly one is accepted                                                                                                             | ✅ pass (see row 138)       |
| 21  | Offer past its deadline                                                                                                       | group, landlord        | `expired`, unit available                                                                                                           | ✅ pass (see row 123)       |
| 22  | Cost split: $4,000 rent + $200 utilities, 3 people                                                                            | unit test              | $1,400.00 each; shares are equal                                                                                                    | ✅ pass (automated)         |
| 23  | Data still present after a redeploy (account, listing, uploaded floor plan)                                                   | any                    | all present (account and estimate: row 278; uploaded floor plan: to be checked after the A4 deploy)                                 | ⏳ partly (manual, row 278) |
| 24  | Create group (form) → invite 2 → both accept                                                                                  | A, B, C                | not ready while pending; ready after; 5 audit events                                                                                | ✅ pass (automated)         |
| 25  | Invite an email before that person registers; they register and accept                                                        | A, D                   | invite appears right after registering; D becomes a member                                                                          | ✅ pass (automated)         |
| 26  | Invite a registered vs. an unregistered email                                                                                 | A                      | identical status and response shape                                                                                                 | ✅ pass (automated)         |
| 27  | Decline, then the owner re-invites                                                                                            | A, B                   | B accepts; still one invitation row                                                                                                 | ✅ pass (automated)         |
| 28  | Owner cancels an invite; invitee then tries to accept                                                                         | A, B                   | invite gone; accept 404; second cancel 409                                                                                          | ✅ pass (automated)         |
| 29  | Transfer ownership, then the old owner leaves                                                                                 | A, B                   | B owns; A gets 404 on the group                                                                                                     | ✅ pass (automated)         |
| 30  | Owner leaves while other members remain                                                                                       | A, B                   | 409 `TRANSFER_OWNERSHIP_FIRST`                                                                                                      | ✅ pass (automated)         |
| 31  | Transfer to a non-member or to yourself                                                                                       | A                      | 400                                                                                                                                 | ✅ pass (automated)         |
| 32  | Sole owner leaves                                                                                                             | A, B (invited)         | DISBANDED, invite CANCELLED, `DISBANDED` event                                                                                      | ✅ pass (automated)         |
| 33  | Join a second group for the same term (accept, then create)                                                                   | A, B, C                | 409 `ALREADY_IN_GROUP_FOR_TERM`; another term works                                                                                 | ✅ pass (automated)         |
| 34  | Two simultaneous accepts for the same term                                                                                    | B                      | exactly one 200, one 409; one membership row                                                                                        | ✅ pass (automated)         |
| 35  | Stranger opens the group or tries any action                                                                                  | S                      | 404 everywhere; no events written                                                                                                   | ✅ pass (automated)         |
| 36  | Non-owner member or invitee invites, cancels, or transfers                                                                    | B, C                   | 403; invitee doesn't see pending emails or history                                                                                  | ✅ pass (automated)         |
| 37  | Landlord uses group routes; admin views a group                                                                               | L, admin               | landlord 403; admin 200 to view, 403 to act                                                                                         | ✅ pass (automated)         |
| 38  | Malformed term or empty name (JSON and HTML form)                                                                             | A                      | 400 with field errors; form re-rendered; no group created                                                                           | ✅ pass (automated)         |
| 39  | Malformed uuid in a route                                                                                                     | A                      | 400                                                                                                                                 | ✅ pass (automated)         |
| 40  | Non-`@scu.edu` invite, self-invite, duplicate invite                                                                          | A                      | 400 / 400 / 409 `INVITE_EXISTS`                                                                                                     | ✅ pass (automated)         |
| 41  | 16th seat, then 17th seat                                                                                                     | A                      | 16th 201; 17th 409 `GROUP_FULL`                                                                                                     | ✅ pass (automated)         |
| 42  | Past term (`FALL-2025`) or a term past the 6-quarter window                                                                   | A                      | 400 "Choose one of the upcoming terms"                                                                                              | ✅ pass (automated)         |
| 43  | Create form term dropdown                                                                                                     | A                      | options = `upcomingTerms()`, labels like "Fall 2026"                                                                                | ✅ pass (automated)         |
| 44  | `upcomingTerms()` on fixed dates (Nov 9 2026, Jan 15 2027, quarter edges, Dec 31 Pacific)                                     | unit test              | current quarter + next 5, year rolls over after FALL                                                                                | ✅ pass (automated)         |
| 45  | Ben accepts, then the owner cancels the same invite                                                                           | A, B                   | cancel 409 `INVITE_NOT_PENDING`; Ben stays a member                                                                                 | ✅ pass (automated)         |
| 46  | Sole owner disbands, then the invitee accepts with the old invite id                                                          | A, B                   | 404; no membership; no `INVITE_ACCEPTED` event                                                                                      | ✅ pass (automated)         |
| 47  | Race ×10: accept vs. owner cancel, sent at the same time (`Promise.all`)                                                      | A, B                   | accept-first: 1 membership, cancel 409; cancel-first: accept 404, no membership or `INVITE_ACCEPTED`; never a `PENDING` invite left | ✅ pass (automated)         |
| 48  | Race ×10: accept vs. sole owner leaving (disband)                                                                             | A, B                   | accept-first: leave 409 `TRANSFER_OWNERSHIP_FIRST`, group ACTIVE; disband-first: accept 404, DISBANDED, no membership               | ✅ pass (automated)         |
| 49  | Chained `validate()` (params, then body): both pass, second fails, first fails, unknown keys, function `view`                 | unit test              | merged `req.valid`; 400 with only the failing validator's fields; handler never runs; unknown keys dropped                          | ✅ pass (automated)         |
| 50  | Two chained schemas declare the same key (`params.id` vs. `body.id`)                                                          | unit test              | different values: 400 `VALIDATION_ERROR`, no overwrite; same value: allowed                                                         | ✅ pass (automated)         |
| 51  | Uneven split: $4,000.00 for 3 people                                                                                          | unit test              | $1,333.34 + $1,333.33 + $1,333.33; adds up to $4,000.00                                                                             | ✅ pass (automated)         |
| 52  | Split for 1 person and for 16 people                                                                                          | unit test              | 1 person pays all; 16 shares add up exactly, differ by ≤ 1¢                                                                         | ✅ pass (automated)         |
| 53  | Typing amounts: 4000, 4000.5, $4,000.50, 4,000 are accepted                                                                   | unit test              | correct cents (e.g. 400050)                                                                                                         | ✅ pass (automated)         |
| 54  | Typing amounts: negative, 3 decimals, letters, empty, "4,00", "1.2.3", over $100,000                                          | unit test              | refused with a plain-English message                                                                                                | ✅ pass (automated)         |
| 55  | On- vs. off-campus comparison (off cheaper, on cheaper, same, none entered)                                                   | unit test              | right totals and the cheaper option                                                                                                 | ✅ pass (automated)         |
| 56  | Save an estimate with the form, then open it                                                                                  | student                | page shows $4,200.00 a month and $1,400.00 each                                                                                     | ✅ pass (automated)         |
| 57  | Bad form input (every field)                                                                                                  | student                | 400; form shown again with a message per field; nothing saved                                                                       | ✅ pass (automated)         |
| 58  | Another student opens or deletes my estimate                                                                                  | A, S                   | 404 (same as a missing estimate); estimate still there                                                                              | ✅ pass (automated)         |
| 59  | Landlord uses cost pages; logged-out visitor opens them                                                                       | L, anonymous           | landlord 403; visitor sent to `/login` (API: 401)                                                                                   | ✅ pass (automated)         |
| 60  | Link a group and leave "people" blank                                                                                         | A, B                   | people = group size (2)                                                                                                             | ✅ pass (automated)         |
| 61  | Link a group I'm not in, or am only invited to                                                                                | S, C                   | 404; nothing saved                                                                                                                  | ✅ pass (automated)         |
| 62  | Link a group, leave it, then open the estimate                                                                                | B                      | "Linked group no longer available"; no group details shown                                                                          | ✅ pass (automated)         |
| 63  | Insert bad rows straight into the database (people 0 or 17, negative money, etc.)                                             | unit test              | database refuses every one                                                                                                          | ✅ pass (automated)         |
| 64  | Save an estimate, then read it from a brand-new app instance                                                                  | student                | same estimate and results (data lives in Postgres)                                                                                  | ✅ pass (automated)         |
| 65  | Delete my own estimate                                                                                                        | student                | gone; opening it again gives 404                                                                                                    | ✅ pass (automated)         |
| 66  | Application rules match the Workflow C diagram (the test reads the diagram)                                                   | unit test              | exactly the diagram's moves, each by the same actor                                                                                 | ✅ pass (automated)         |
| 67  | Every allowed application move, made by the right person                                                                      | unit test              | allowed                                                                                                                             | ✅ pass (automated)         |
| 68  | Moves the diagram doesn't allow (e.g. submitted → offered, offered → withdrawn)                                               | unit test              | refused: "can't go from … to …"                                                                                                     | ✅ pass (automated)         |
| 69  | Each move made by the wrong person (e.g. a group member making an offer)                                                      | unit test              | refused, naming who can make that move                                                                                              | ✅ pass (automated)         |
| 70  | Any move out of a finished application (accepted, declined, expired, rejected, withdrawn)                                     | unit test              | refused: it can't change any more                                                                                                   | ✅ pass (automated)         |
| 71  | Offer deadline: 1 ms before, exactly at, and 1 ms after                                                                       | unit test              | accept works only before it; at the deadline it's expired                                                                           | ✅ pass (automated)         |
| 72  | Accept or expire an offer without passing the deadline                                                                        | unit test              | refused (`MISSING_DEADLINE`), so the check can't be skipped                                                                         | ✅ pass (automated)         |
| 73  | Group size vs. unit: equal, one too many, beds vs. bedrooms, 1 and 16 people, bad sizes                                       | unit test              | fits only when size ≤ beds (or bedrooms if no beds)                                                                                 | ✅ pass (automated)         |
| 74  | Landlord registers; admin sees them in the queue (students never do)                                                          | L, S, admin            | listed on the page, API, and dashboard count; no hash in JSON                                                                       | ✅ pass (automated)         |
| 75  | Admin approves; the landlord's existing session submits a listing                                                             | L, admin               | ACTIVE; 403 `ACCOUNT_PENDING` → 404 (no such listing); 1 audit event                                                                | ✅ pass (automated)         |
| 76  | Admin rejects with a reason                                                                                                   | L, admin               | REJECTED; session 401; login 401; reason saved and shown                                                                            | ✅ pass (automated)         |
| 77  | Reject with a blank reason                                                                                                    | L, admin               | saved as no reason (`null`)                                                                                                         | ✅ pass (automated)         |
| 78  | Approve, then reject or approve again                                                                                         | L, admin               | 409 `NOT_PENDING`; still ACTIVE; 1 audit event                                                                                      | ✅ pass (automated)         |
| 79  | Race ×5: two admins approve and reject the same landlord at once                                                              | 2 admins               | one 200, one 409; status matches the winner; 1 audit event                                                                          | ✅ pass (automated)         |
| 80  | Approve a student, reject an unknown id, malformed id                                                                         | admin                  | 404 / 404 / 400; nothing changes                                                                                                    | ✅ pass (automated)         |
| 81  | Reject reason over 500 characters (HTML form)                                                                                 | admin                  | 400, error shown on the page; still PENDING                                                                                         | ✅ pass (automated)         |
| 82  | Promote a student (form, email typed with spaces and capitals)                                                                | S, admin               | ADMIN; their open session gets the admin dashboard (200)                                                                            | ✅ pass (automated)         |
| 83  | Promote an approved landlord                                                                                                  | admin                  | ADMIN; audit `detail.fromRole = LANDLORD`                                                                                           | ✅ pass (automated)         |
| 84  | Promote unknown email, an admin, a pending landlord, a suspended student                                                      | admin                  | 404 / 409 `ALREADY_ADMIN` / 409 / 409 `ACCOUNT_NOT_ACTIVE`                                                                          | ✅ pass (automated)         |
| 85  | Promote form with a bad email, then an unknown one                                                                            | admin                  | 400 and 404, message on the page, typed email kept                                                                                  | ✅ pass (automated)         |
| 86  | Student, pending landlord (on themselves), approved landlord use any admin route                                              | S, L, L2               | 403 on every page, API, and action; no changes or events                                                                            | ✅ pass (automated)         |
| 87  | Anonymous admin page / API; admin POST without a CSRF token                                                                   | anonymous, admin       | 302 → `/login` / 401; 403 and nothing changes                                                                                       | ✅ pass (automated)         |
| 88  | Promote a group owner and a group member; then each leaves and is promoted                                                    | A, B, admin            | 409 `IN_ROOMMATE_GROUP` (no change, no event); then 200 each                                                                        | ✅ pass (automated)         |
| 89  | Race ×5: student accepts a group invite while an admin promotes them                                                          | A, B, admin            | accept 200 + promote 409, or promote 200 + accept 403                                                                               | ✅ pass (automated)         |
| 90  | Pending landlord adds a property, a unit, and a floor plan through the forms                                                  | L                      | 302s; all three on the property page                                                                                                | ✅ pass (automated)         |
| 91  | Saved values: state `ca`, rent `$2,400.50`, blank utilities                                                                   | L                      | `CA`; 240050 cents; 0; unit AVAILABLE                                                                                               | ✅ pass (automated)         |
| 92  | Owner edits all three; clears optional boxes                                                                                  | L                      | saved; cleared fields become null; money shown in dollars                                                                           | ✅ pass (automated)         |
| 93  | Duplicate unit label / floor plan name (same place vs. another one)                                                           | L                      | 409 `UNIT_LABEL_TAKEN` / `FLOOR_PLAN_NAME_TAKEN`; else ok                                                                           | ✅ pass (automated)         |
| 94  | Log in again and read the property (persistence)                                                                              | L                      | same data, rent still 240050                                                                                                        | ✅ pass (automated)         |
| 95  | Property: blank fields, bad ZIP/state, half a location, coordinates out of range                                              | L                      | 400 with the right field; nothing saved                                                                                             | ✅ pass (automated)         |
| 96  | Unit: beds 0/17/2.5, bedrooms "two", 1.3 baths, rent blank/negative/over $100k/`24,00`                                        | L                      | 400 with the right field; nothing saved                                                                                             | ✅ pass (automated)         |
| 97  | Studio (0 bedrooms, 1 bed), JSON numbers; HTML form with beds 40                                                              | L                      | 201; form re-shown with the error and typed values                                                                                  | ✅ pass (automated)         |
| 98  | Malformed and unknown ids                                                                                                     | L                      | 400 / 404                                                                                                                           | ✅ pass (automated)         |
| 99  | Another landlord opens or changes any of it                                                                                   | L, L2                  | 404 on every page and action; their list is empty                                                                                   | ✅ pass (automated)         |
| 100 | Student uses any property route                                                                                               | L, S                   | 403 everywhere; nothing changes                                                                                                     | ✅ pass (automated)         |
| 101 | Admin views all properties, then tries every edit                                                                             | L, L2, admin           | 200 with owner email; 403 on every edit; nothing changes                                                                            | ✅ pass (automated)         |
| 102 | Anonymous access; landlord POST without a CSRF token                                                                          | anonymous, L           | 302 → `/login` / 401; 403 and nothing saved                                                                                         | ✅ pass (automated)         |
| 103 | Money parser and formatter (`src/utils/money.js`)                                                                             | unit test              | exact cents; bad input refused; `$2,400.50` formatting                                                                              | ✅ pass (automated)         |
| 104 | Student promoted after the role check but before the group service locks their row (accept, create group)                     | A, B, admin            | 403; no membership; invite still pending                                                                                            | ✅ pass (automated)         |
| 105 | Promote a student with pending invites from two groups                                                                        | A, C, B, admin         | ADMIN; both invites CANCELLED; both groups ready; history line names the reason                                                     | ✅ pass (automated)         |
| 106 | Apply → request documents → send documents → review → offer → decline                                                         | A, B, L                | each move works; 6 event rows with actor, from/to status, and comment                                                               | ✅ pass (automated)         |
| 107 | Pages: the group's applications and history; the landlord's incoming list with buttons                                        | A, L                   | buttons match `allowedMoves()` for each person and status                                                                           | ✅ pass (automated)         |
| 108 | Apply and reject through the HTML forms, then apply again                                                                     | A, L                   | redirects to the right page; a finished application doesn't block a new one                                                         | ✅ pass (automated)         |
| 109 | Apply as a non-member; group not ready; group too big; unit leased                                                            | S, A                   | 404 / 409 `GROUP_NOT_READY` / 409 `GROUP_TOO_BIG` / 409 `UNIT_NOT_AVAILABLE`                                                        | ✅ pass (automated)         |
| 110 | Apply to a pending landlord's unit or a missing unit                                                                          | A                      | 404                                                                                                                                 | ✅ pass (automated)         |
| 111 | Apply twice for the same unit; withdraw; apply again                                                                          | A, B                   | 409 `ALREADY_APPLIED`, then 201                                                                                                     | ✅ pass (automated)         |
| 112 | Race ×10: two members apply at the same moment                                                                                | A, B                   | exactly one 201 and one 409 each time; one application                                                                              | ✅ pass (automated)         |
| 113 | Second offer on the same unit; rescind; offer again                                                                           | L, C                   | 409 `UNIT_HAS_OPEN_OFFER`, then the new offer works                                                                                 | ✅ pass (automated)         |
| 114 | Offer deadline in the past, over 14 days, both or neither given, malformed                                                    | L                      | 400                                                                                                                                 | ✅ pass (automated)         |
| 115 | Illegal moves (offer before review; "start review" on an offer)                                                               | L                      | 409 with the workflow's reason; nothing changes                                                                                     | ✅ pass (automated)         |
| 116 | Offer expiry: 1 ms before, exactly at, and after the deadline                                                                 | unit test              | expires exactly at the deadline; one `SYSTEM` event, only once                                                                      | ✅ pass (automated)         |
| 117 | Past deadline, then four reads at the same moment; decline after it expired                                                   | A, B, L                | `EXPIRED` with exactly one event; decline gets 409                                                                                  | ✅ pass (automated)         |
| 118 | Outsider student and another landlord on someone else's application                                                           | S, L2                  | 404 on every page and move; nothing changes                                                                                         | ✅ pass (automated)         |
| 119 | Student on landlord moves; landlord on group moves; wrong actor past the routes                                               | A, L                   | 403                                                                                                                                 | ✅ pass (automated)         |
| 120 | Admin views and tries to act; pending landlord acts; logged-out visitor                                                       | admin, P, anon         | admin 200 to view, 403 to act; `ACCOUNT_PENDING`; `/login` (API 401)                                                                | ✅ pass (automated)         |
| 121 | Bad ids, missing or too-long comments, bad group id                                                                           | A, L                   | 400; nothing changes                                                                                                                | ✅ pass (automated)         |
| 122 | Insert an OFFERED application without a deadline straight into the database                                                   | unit test              | database refuses it (CHECK constraint)                                                                                              | ✅ pass (automated)         |
| 123 | Group X's offer passes its deadline unread; the landlord offers the same unit to group Y                                      | L, A, C                | Y's offer works; X becomes `EXPIRED` with exactly one `SYSTEM` event                                                                | ✅ pass (automated)         |
| 124 | Accept an offer (API and the page button)                                                                                     | A, B                   | unit `LEASED`, application `ACCEPTED`, event written; no more buttons                                                               | ✅ pass (automated)         |
| 125 | Accept closes the unit's other open applications and the group's other open ones                                              | A, C, L                | each `CLOSED` with a `SYSTEM` event and its reason; finished ones untouched                                                         | ✅ pass (automated)         |
| 126 | A group that accepted a place applies somewhere else                                                                          | A                      | 409 `GROUP_ALREADY_PLACED`                                                                                                          | ✅ pass (automated)         |
| 127 | Race ×5: two members accept at the same moment                                                                                | A, B                   | exactly one 200 and one 409; unit leased once; one acceptance                                                                       | ✅ pass (automated)         |
| 128 | Race ×6: accept vs. the landlord rescinding                                                                                   | A, L                   | exactly one wins; the other gets 409; unit leased only if accept won                                                                | ✅ pass (automated)         |
| 129 | Race ×6: accept vs. another group applying to the same unit                                                                   | A, C                   | no open application is ever left on the leased unit                                                                                 | ✅ pass (automated)         |
| 130 | Accept exactly at the deadline; 1 ms before; after it passed (HTTP)                                                           | A                      | at/after: 409 and stays `EXPIRED` (one event); 1 ms before: accepted                                                                | ✅ pass (automated)         |
| 131 | Accept after the group grew too big, got a new invite, or the unit was leased                                                 | A                      | 409 `GROUP_TOO_BIG` / `GROUP_NOT_READY` / `UNIT_NOT_AVAILABLE`; nothing changes                                                     | ✅ pass (automated)         |
| 132 | Accept after the landlord's account stopped being ACTIVE                                                                      | A, L                   | 409 `LANDLORD_NOT_ACTIVE`; unit not leased                                                                                          | ✅ pass (automated)         |
| 133 | Outsider, landlord, and admin try to accept; bad or missing id; not yet offered                                               | S, L, admin            | 404 / 403 / 403; 400 / 404; 409 with the workflow's reason                                                                          | ✅ pass (automated)         |
| 134 | Apply through the page when it's refused (already applied; group not ready)                                                   | A, B                   | apply page shown again with the message; a link to the existing application                                                         | ✅ pass (automated)         |
| 135 | Open the apply page for a unit that isn't available                                                                           | A                      | no Submit button; a short note instead                                                                                              | ✅ pass (automated)         |
| 136 | Term shown on the applications pages and the group page                                                                       | A                      | friendly label ("Fall 2026"), never the raw value                                                                                   | ✅ pass (automated)         |
| 137 | History after an offer, and after rescinding and offering again                                                               | A, L                   | the latest "Offer made" line shows its deadline                                                                                     | ✅ pass (automated)         |
| 138 | Race ×5: two groups cross-accept at the same moment (each has applied to both units)                                          | A, S, L                | both 200 (no deadlock); each unit leased once; the two crossed applications closed once each                                        | ✅ pass (automated)         |
| 139 | Race ×12 (stepped delays): accept vs. the other group withdrawing                                                             | A, S, L                | accept 200; withdraw 200 → WITHDRAWN or 409 → CLOSED; never both events; a close starts from SUBMITTED                              | ✅ pass (automated)         |
| 140 | Withdraw, then accept; accept, then withdraw                                                                                  | A, S, L                | WITHDRAWN and accept 200 (nothing closed); withdraw 409 and the application CLOSED                                                  | ✅ pass (automated)         |
| 141 | Each trigger: apply, every landlord and group move, accept and what it closes, an offer expiring                              | A, B, S, L, Lia        | the right people get exactly one each; nobody gets one for their own action                                                         | ✅ pass (automated)         |
| 142 | Invite an email that has an account, and one that doesn't                                                                     | A                      | a notification only for the account; the owner gets the same response either way                                                    | ✅ pass (automated)         |
| 143 | A refused move; a transaction that fails after writing a notification                                                         | S, L                   | no notification is left behind                                                                                                      | ✅ pass (automated)         |
| 144 | Links `//x`, `https://x`, `/\x`, `javascript:…` (in code, and straight into the database)                                     | none                   | refused by the code and by the CHECK constraint                                                                                     | ✅ pass (automated)         |
| 145 | Notifications page, header badge, and `/api/notifications`                                                                    | A, B, L                | newest first, only my own, the unread count in the header                                                                           | ✅ pass (automated)         |
| 146 | A comment containing HTML, shown on the notifications page                                                                    | A, L                   | shown as text (escaped), never as markup                                                                                            | ✅ pass (automated)         |
| 147 | Mark one read (form, API, twice), then mark all                                                                               | A, B, L                | only my own change; marking twice keeps the first read time                                                                         | ✅ pass (automated)         |
| 148 | Mark someone else's notification read; a missing id                                                                           | A, Lia                 | 404; theirs stays unread                                                                                                            | ✅ pass (automated)         |
| 149 | Bad id, no CSRF token, logged out (anonymous); an admin's page                                                                | A, L, admin            | 400 / 403 / redirect to login; the admin's page is empty                                                                            | ✅ pass (automated)         |
| 150 | A member leaves the group while another member accepts (lined up to hit the old deadlock), ×3                                 | A, B, L                | accept 200, leave 200; Ben gets the notice; no 40P01 deadlock, no 500                                                               | ✅ pass (automated)         |
| 151 | Upload a lease PDF; the fake AI returns good terms                                                                            | student                | 201; checked terms saved (no PDF); page shows rent and clauses                                                                      | ✅ pass (automated)         |
| 152 | Fake AI refuses, is cut off, sends plain text, has the wrong basic shape, or the PDF is unreadable                            | student                | friendly 502 with a cost-calculator link; nothing saved                                                                             | ✅ pass (automated)         |
| 153 | Bad API key (401), Anthropic's rate limit, an outage, or a network problem                                                    | student                | 503 "temporarily unavailable"; nothing saved                                                                                        | ✅ pass (automated)         |
| 154 | Upload a non-PDF named `.pdf`, a file over 5 MB, no file, or no CSRF header                                                   | student                | 400 / 413 / 400 / 403; the AI is never called                                                                                       | ✅ pass (automated)         |
| 155 | Prompt injection: a tricky file name, and HTML plus instructions inside the AI's answer                                       | student                | only the PDF is sent; answer shown escaped; rent unchanged                                                                          | ✅ pass (automated)         |
| 156 | Create estimate from this lease                                                                                               | student                | form pre-filled (blank where unknown); saved only when submitted                                                                    | ✅ pass (automated)         |
| 157 | Another student pre-fills from, opens, or deletes my lease summary                                                            | A, S                   | 404; my summary is still there                                                                                                      | ✅ pass (automated)         |
| 158 | Landlord, admin, and logged-out visitor open lease pages                                                                      | L, admin, anon         | 403 / 403 / sent to `/login` (API: 401)                                                                                             | ✅ pass (automated)         |
| 159 | Six summaries in one hour (after one rejected file); then another student uploads                                             | A, S                   | 5 succeed, the 6th gets 429; the other student isn't blocked                                                                        | ✅ pass (automated)         |
| 160 | AI turned off (no `ANTHROPIC_API_KEY`)                                                                                        | student                | upload hidden, note shown, upload gets 503; costs still work                                                                        | ✅ pass (automated)         |
| 161 | Which AI client the app uses during tests                                                                                     | unit test              | none (null), so tests can never call the real API                                                                                   | ✅ pass (automated)         |
| 162 | Checking the AI's answer: good, all-null, and bad or partial values                                                           | unit test              | cents and real dates kept; anything wrong rejected                                                                                  | ✅ pass (automated)         |
| 163 | Compare math: per-person split, cheapest, lowest lease total, ties                                                            | unit test              | right totals; both kinds of cheapest marked correctly                                                                               | ✅ pass (automated)         |
| 164 | Compare page: my estimates, someone else's, one estimate, a duplicate, 17 people                                              | A, S                   | 200 with highlight / 404 / 400 / 400 / 400                                                                                          | ✅ pass (automated)         |
| 165 | Owner deletes a lease summary                                                                                                 | student                | gone; opening it again gives 404                                                                                                    | ✅ pass (automated)         |
| 166 | The test lease's exact late-fee wording, plus one parking amount written as a sentence                                        | student                | saved; late fee kept as text; parking shown as "couldn't be read"                                                                   | ✅ pass (automated)         |
| 167 | One bad field (rent, deposit, date, note, subletting) in the AI's answer                                                      | unit test              | only that field becomes null and is listed; the rest is kept                                                                        | ✅ pass (automated)         |
| 168 | Server log when an answer fails a check, or the AI errors                                                                     | unit test              | field paths, messages, status only; no lease text, answer, or key                                                                   | ✅ pass (automated)         |
| 169 | Estimate linked to a group with 1 member, and with 2 members                                                                  | A, B                   | "1 member now" / "2 members now"                                                                                                    | ✅ pass (automated)         |
| 170 | Compare with UPPERCASE ids; the same id twice as a/A                                                                          | student                | 200 (was a 500); a/A of the same id is a duplicate, 400                                                                             | ✅ pass (automated)         |
| 171 | Sixth upload in an hour, sent as a non-PDF                                                                                    | student                | 429 before the file is read or checked (not 400); the AI is never called                                                            | ✅ pass (automated)         |
| 172 | Listing rules: every allowed move, wrong actor, illegal and final moves, the comment rule                                     | unit test              | matches the Workflow A diagram exactly; plain-English reasons; "request changes" needs a comment                                    | ✅ pass (automated)         |
| 173 | Landlord creates a draft (form and JSON), then edits it                                                                       | L                      | `DRAFT`; date saved as a calendar day; first `listing_events` row; edits saved without a new event                                  | ✅ pass (automated)         |
| 174 | Pending landlord drafts and edits a listing, then tries to submit it                                                          | P                      | drafts work; submit 403 `ACCOUNT_PENDING`; the page explains why                                                                    | ✅ pass (automated)         |
| 175 | Second listing for a unit; again after a reject and after an archive; a leased unit                                           | L, admin               | 409 `LISTING_EXISTS` (with the id), then allowed; 409 `UNIT_NOT_AVAILABLE`                                                          | ✅ pass (automated)         |
| 176 | Race ×5: two "create listing" requests for one unit at the same moment                                                        | L                      | exactly one 201 and one 409 each time; one row                                                                                      | ✅ pass (automated)         |
| 177 | Listing input: blank or too-long text, impossible or malformed dates, lease 0 / 25 / 2.5 / "a year"                           | L                      | 400 with the right field; nothing saved; the form is shown again with what was typed                                                | ✅ pass (automated)         |
| 178 | Submit → returned with a comment → revised → resubmitted → approved                                                           | L, admin, S            | each move works; comment required (400); student 404 until approved; 5 event rows; queue and count                                  | ✅ pass (automated)         |
| 179 | Reject with a reason; then edit, resubmit, and create a new listing                                                           | L, admin               | final: 409 `LISTING_NOT_EDITABLE` / `FINAL_STATE`; a new listing for the unit is allowed                                            | ✅ pass (automated)         |
| 180 | Archive by the landlord, then by an admin with a note                                                                         | L, admin, S            | `ARCHIVED`; students stop seeing it (404); the note is on the landlord's page                                                       | ✅ pass (automated)         |
| 181 | Illegal moves: decide or archive a draft, edit or resubmit while in review, decide twice                                      | L, admin               | 409 with the workflow's reason; nothing changes; 3 event rows                                                                       | ✅ pass (automated)         |
| 182 | Race ×5: two admins approve and reject the same listing at the same moment                                                    | 2 admins               | exactly one 200 and one 409; exactly one decision event                                                                             | ✅ pass (automated)         |
| 183 | Review queue order after one listing is returned and resubmitted                                                              | L, admin               | oldest submission first; the resubmitted one goes to the back                                                                       | ✅ pass (automated)         |
| 184 | Listing buttons through the HTML forms; a missing comment; a stale click                                                      | L, admin               | redirects; 400 and 409 show the listing page again with the reason                                                                  | ✅ pass (automated)         |
| 185 | One listing in every status, read by a student, the landlord, and an admin                                                    | S, L, admin            | student: only `APPROVED` (list, page, API), 404 for the rest; the others see all six                                                | ✅ pass (automated)         |
| 186 | Student reads an approved listing that was returned once                                                                      | S, L, admin            | public details only: no history, no admin comment, no landlord email                                                                | ✅ pass (automated)         |
| 187 | Listing costs: rent + utilities + parking, split by the number of beds                                                        | S                      | total 415001 cents; largest share 138334 cents (`$1,383.34`)                                                                        | ✅ pass (automated)         |
| 188 | Listing whose landlord is suspended; listing whose unit is leased                                                             | S                      | hidden everywhere while not ACTIVE; a leased unit leaves the list and its page has no Apply                                         | ✅ pass (automated)         |
| 189 | HTML typed into a title, a description, and an admin's comment                                                                | L, admin, S            | shown as text (escaped) on every page                                                                                               | ✅ pass (automated)         |
| 190 | Student uses the landlord and admin listing routes                                                                            | S                      | 403 everywhere; nothing changes                                                                                                     | ✅ pass (automated)         |
| 191 | Another landlord opens or changes someone's listing, or lists their unit                                                      | L, L2                  | 404 on every page and action; their own list is empty                                                                               | ✅ pass (automated)         |
| 192 | Landlord on the admin review routes; admin on create, edit, and submit                                                        | L, admin               | 403; nothing changes (an admin can still read every listing)                                                                        | ✅ pass (automated)         |
| 193 | Logged-out visitor on listing pages; POST without a CSRF token                                                                | anonymous, L           | 302 → `/login` / 401; 403 and nothing changes                                                                                       | ✅ pass (automated)         |
| 194 | Apply to a unit with no listing, a draft, one in review, then an approved one                                                 | A, L, admin            | 404 / 404 / 404 / 201; the apply page links back to the listing                                                                     | ✅ pass (automated)         |
| 195 | Archive a listing that has an offer, a waiting application, and a withdrawn one                                               | A, B, C, D, L          | open ones `CLOSED` (`SYSTEM` event, reason); each member notified; the offer can't be accepted                                      | ✅ pass (automated)         |
| 196 | Race ×5: accept an offer vs. archive its listing                                                                              | A, L                   | accepted and leased, or closed and still available; never an open offer on an archived listing                                      | ✅ pass (automated)         |
| 197 | Accept an offer whose listing is no longer approved (changed in the database)                                                 | A, L                   | 409 `LISTING_NOT_APPROVED`; unit not leased                                                                                         | ✅ pass (automated)         |
| 198 | Listing notifications: submit, each decision, archive by the landlord and by an admin                                         | L, 2 admins            | admins on submit; the landlord on each decision; nobody for their own action; none if refused                                       | ✅ pass (automated)         |
| 199 | Dashboards, property page, "My listings", an empty student list                                                               | S, L, admin            | links and the waiting count shown; a unit without a listing offers "Create a listing"                                               | ✅ pass (automated)         |
| 200 | Listing rows written straight into the database                                                                               | none                   | refused: second live listing, bad lease, blank title, return without a comment, submit without a time                               | ✅ pass (automated)         |
| 201 | A calendar date shown on a page (`formatDateOnly`)                                                                            | unit test              | "Sep 1, 2027", never the day before                                                                                                 | ✅ pass (automated)         |
| 202 | Approved listing whose unit gets leased (as after an accepted offer)                                                          | L, admin               | "My listings", the admin list, and the listing page show an extra "Leased" badge; status stays APPROVED                             | ✅ pass (automated)         |
| 203 | File type check: JPEG, PNG, WebP by first bytes; HTML, SVG, PDF, GIF, audio, an empty file                                    | unit test              | the three image types are recognized; everything else is refused                                                                    | ✅ pass (automated)         |
| 204 | File store: the in-memory store; the Google Cloud Storage store with a fake bucket                                            | unit test              | save, read, remove; a missing file reads as nothing; GCS gets the key, bytes, and type                                              | ✅ pass (automated)         |
| 205 | Landlord uploads a PNG, a JPEG, and a WebP to a draft listing                                                                 | L                      | 201; row + stored file under an id-based key; on the page and in the API, in upload order                                           | ✅ pass (automated)         |
| 206 | Upload an HTML file named `.jpg`, an SVG, a file over 5 MB, or no file                                                        | L                      | 400 / 400 / 413 / 400; nothing saved or stored (exactly 5 MB is accepted)                                                           | ✅ pass (automated)         |
| 207 | Ninth photo; two uploads at the same moment for the last place                                                                | L                      | 409 `TOO_MANY_PHOTOS`; one 201 and one 409, and the refused file is removed from storage                                            | ✅ pass (automated)         |
| 208 | Add or remove a photo once the listing is submitted, approved, rejected, or archived                                          | L                      | 409 `LISTING_NOT_EDITABLE`; allowed again after the listing is returned for changes                                                 | ✅ pass (automated)         |
| 209 | Student loads a photo of a draft, an approved, an archived, and a suspended landlord's listing                                | S, L, admin            | 404 / 200 (stored type, `nosniff`, private cache) / 404 / 404; landlord and admin 200                                               | ✅ pass (automated)         |
| 210 | A photo asked for through another listing; a missing id; a malformed id; the stored file is gone                              | S, L                   | 404 / 404 / 400 / 404                                                                                                               | ✅ pass (automated)         |
| 211 | Another landlord uploads, removes, or loads a draft's photo; a student or an admin uploads or removes                         | L, L2, S, admin        | 404 everywhere for the other landlord; 403 for the student and admin; nothing changes                                               | ✅ pass (automated)         |
| 212 | Logged-out visitor loads a photo; an upload without a CSRF token                                                              | anonymous, L           | 302 → `/login` (JSON: 401); 403 and nothing saved                                                                                   | ✅ pass (automated)         |
| 213 | Owner removes a photo, then clicks remove again (a stale page)                                                                | L                      | row and stored file gone, back to the listing; the second click is a 404                                                            | ✅ pass (automated)         |
| 214 | Listing page: who gets the upload form and remove buttons                                                                     | L, admin               | only the owner of an editable listing; an admin sees the photos but no form                                                         | ✅ pass (automated)         |
| 215 | Uploads turned off (no file store configured)                                                                                 | L                      | 503 `UPLOADS_DISABLED`; the page says photo uploads are turned off                                                                  | ✅ pass (automated)         |
| 216 | 31st upload in an hour by one landlord (the first 30 being refused files); then another landlord                              | L, L2                  | 429 before the file is read, nothing saved; the other landlord's upload works                                                       | ✅ pass (automated)         |
| 217 | Owner sets a floor plan image, replaces it, removes it, then clicks remove again                                              | L                      | 201 each; the old file is removed on replace; row cleared and file gone; second remove 404                                          | ✅ pass (automated)         |
| 218 | Floor plan image: an HTML file named `.jpg`, an SVG, no file; a refused replacement                                           | L                      | 400 each, nothing stored; the image that was there is kept                                                                          | ✅ pass (automated)         |
| 219 | Student loads a floor plan image: no listing, a draft, approved, suspended landlord, archived                                 | S, L                   | 404 / 404 / 200 and shown on the listing page / 404 / 404                                                                           | ✅ pass (automated)         |
| 220 | Owner and admin load a floor plan image; a floor plan without one                                                             | L, admin               | 200 for both, linked from the property page; no image address in the API                                                            | ✅ pass (automated)         |
| 221 | Floor plan image: missing id, malformed id, stored file gone                                                                  | L                      | 404 / 400 / 404                                                                                                                     | ✅ pass (automated)         |
| 222 | Another landlord sets, removes, or loads the image; a student or an admin sets or removes it                                  | L, L2, S, admin        | 404 everywhere for the other landlord; 403 for the student and admin; nothing changes                                               | ✅ pass (automated)         |
| 223 | Logged-out visitor loads a floor plan image; an upload without a CSRF token                                                   | anonymous, L           | 302 → `/login`; 403 and nothing changes                                                                                             | ✅ pass (automated)         |
| 224 | Floor plan edit page, and with uploads turned off                                                                             | L                      | upload form, image, and remove button shown; turned off: 503 and a note instead of the form                                         | ✅ pass (automated)         |
| 225 | Floor plan rows written straight into the database                                                                            | none                   | refused: a key without a type, a type without a key, an unknown type                                                                | ✅ pass (automated)         |
| 226 | Floor plan image after it is replaced: the caching header                                                                     | L                      | `private, no-cache`, so no old copy is shown                                                                                        | ✅ pass (automated)         |
| 227 | 31st image upload in an hour, on a floor plan                                                                                 | L                      | 429 before the file is read; the floor plan has no image                                                                            | ✅ pass (automated)         |
| 228 | Distance math: SCU to San Jose Diridon, the same point, both directions, a long distance                                      | unit test              | 2.43 mi; 0; equal; about 2,550 mi to New York; rounded to 0.1; no coordinates → nothing                                             | ✅ pass (automated)         |
| 229 | Student list shows miles from SCU for a located listing and nothing for an unlocated one                                      | S, L                   | 0.3 mi shown once; the other has no distance                                                                                        | ✅ pass (automated)         |
| 230 | Filter by most per person per month ($1,000; $999.99; `$1,037.50`; $1,500)                                                    | S, L                   | exact to the cent, utilities included; at the limit counts as a match                                                               | ✅ pass (automated)         |
| 231 | Filter by people it fits; by miles from SCU (0.5, 1, 2.5, 50)                                                                 | S, L                   | only places that fit; only places within the distance                                                                               | ✅ pass (automated)         |
| 232 | Listing with no map location, with and without a distance filter                                                              | S, L                   | listed normally; left out when filtering by distance                                                                                | ✅ pass (automated)         |
| 233 | All three filters together; the form sent with empty boxes                                                                    | S, L                   | only listings matching all three; empty boxes mean no filter                                                                        | ✅ pass (automated)         |
| 234 | Bad filters: `abc`, 0, or 51 miles; negative, 3-decimal, or text price; 0, 17, or 2.5 people                                  | S                      | 400 naming that box; the page keeps what was typed and lists nothing                                                                | ✅ pass (automated)         |
| 235 | Filters over a draft, an archived listing, a leased unit, and a suspended landlord's listing                                  | S, L, L2               | never shown, in the list or in the map data                                                                                         | ✅ pass (automated)         |
| 236 | Landlord and admin open their list with filters in the address                                                                | L, admin               | filters ignored; a bad filter is not an error for them                                                                              | ✅ pass (automated)         |
| 237 | Filter form: filled-in boxes, the match count, clear link, nothing matching                                                   | S, L                   | "1 of 2 listings"; a clear link; "No listings match these filters"                                                                  | ✅ pass (automated)         |
| 238 | Map data: located and unlocated listings; with filters; a bad filter                                                          | S, L                   | one pin per located listing with price, beds, and distance; filters apply; 400                                                      | ✅ pass (automated)         |
| 239 | Map data asked for by a landlord, an admin, and a logged-out visitor                                                          | L, admin, anonymous    | 403 / 403 / 401                                                                                                                     | ✅ pass (automated)         |
| 240 | Distance filter with two unlocated listings, with and without a price filter; no distance filter                              | S, L                   | "2 listings have no map location…" (1 with the price filter); nothing said without a distance filter                                | ✅ pass (automated)         |
| 241 | Landlord's property form                                                                                                      | L                      | explains what a map location is used for                                                                                            | ✅ pass (automated)         |
| 242 | Student opens the map page, plain and with filters                                                                            | S                      | 200; Leaflet and the map script come from this site; the filters are passed to the map data and kept in the link to the list        | ✅ pass (automated)         |
| 243 | Map page with a bad filter                                                                                                    | S                      | 400 with the message under the box; no map data is requested                                                                        | ✅ pass (automated)         |
| 244 | Landlord, admin, and logged-out visitor open the map                                                                          | L, admin, anonymous    | 403 / 403 / 302 → `/login`                                                                                                          | ✅ pass (automated)         |
| 245 | Student dashboard and list of listings link to the map                                                                        | S                      | links present; the list's link keeps its filters                                                                                    | ✅ pass (automated)         |
| 246 | Security headers on the map page                                                                                              | S                      | images also allowed from OpenStreetMap's tile server; scripts from this site only; referrer policy still `no-referrer`              | ✅ pass (automated)         |
| 247 | Leaflet files and the map script; how the script writes text and asks for tiles                                               | anonymous, unit test   | served from this site; no `innerHTML`; tiles sent with the site's origin as Referer                                                 | ✅ pass (automated)         |
| 248 | Map data with one located and two unlocated listings; with a distance filter                                                  | S, L                   | one pin and `unmappedCount` 2, which the page reports; 0 with a distance filter (the list leaves them out too)                      | ✅ pass (automated)         |
| 249 | The demo data: 8 properties, each within 3 miles of SCU; every unit and listing against the form rules                        | unit test              | unique names; real coordinates; each description says it is a demo; all pass the listing form's checks                              | ✅ pass (automated)         |
| 250 | Demo addresses and pins                                                                                                       | unit test              | no house numbers, each address ends in "(demo)", coordinates rounded to 3 decimal places                                            | ✅ pass (automated)         |
| 251 | `seed:demo` with no admin; then with the demo email already used by a student                                                 | script                 | "needs-admin" / "conflict"; nothing created or changed either time                                                                  | ✅ pass (automated)         |
| 252 | `seed:demo` first run, then a second run                                                                                      | script, admin          | 8 properties, 11 units, 11 approved listings with a 3-step history under the admin; the second run adds and changes nothing         | ✅ pass (automated)         |
| 253 | `seed:demo` after one demo listing was archived and another removed                                                           | script                 | only the missing one is added; the archived one stays archived                                                                      | ✅ pass (automated)         |
| 254 | `seed:demo` next to another landlord's property with the same name                                                            | script, L              | their property is untouched and gets no units                                                                                       | ✅ pass (automated)         |
| 255 | Demo landlord login with and without a password; a second run with a new password; a short password                           | script                 | can log in only with the first password given; never reset; a short one is refused                                                  | ✅ pass (automated)         |
| 256 | Student browses after `seed:demo`                                                                                             | S                      | all 11 in the list with distances under 3 mi, all 11 as map pins, and the distance filter finds some                                | ✅ pass (automated)         |
| 257 | Student saves a listing, sees it under Saved and marked in the list, then removes it                                          | S, L                   | saved, shown, and marked once; the listing page switches between Save and Remove; removed                                           | ✅ pass (automated)         |
| 258 | Save two listings; JSON clients                                                                                               | S, L                   | newest save first; `{ saved: true }` / `{ saved: false }`                                                                           | ✅ pass (automated)         |
| 259 | Save the same listing three times at the same moment; remove it twice                                                         | S, L                   | all succeed; exactly one row; then none                                                                                             | ✅ pass (automated)         |
| 260 | Save a draft, a missing listing, a malformed id                                                                               | S, L                   | 404 / 404 / 400; nothing saved                                                                                                      | ✅ pass (automated)         |
| 261 | A saved listing is archived; its landlord is suspended, then active again                                                     | S, L                   | gone from Saved and can't be saved again; hidden, then back                                                                         | ✅ pass (automated)         |
| 262 | A saved listing's unit is leased                                                                                              | S, L                   | still in Saved, marked as leased                                                                                                    | ✅ pass (automated)         |
| 263 | Another student looks for the first student's saved listings                                                                  | S, S2, L               | sees none; their own remove doesn't touch the other's                                                                               | ✅ pass (automated)         |
| 264 | Landlord and admin use the saved-listing routes; logged-out visitor; no CSRF token                                            | L, admin, anonymous, S | 403 everywhere and no Save button; 302 → `/login` (JSON: 401); 403 and nothing saved                                                | ✅ pass (automated)         |
| 265 | A saved listing is archived: the Saved page, then "remove them"; another student with the same saves; a landlord and an admin | S, S2, L, admin        | "1 saved listing is no longer available" without its title; removing clears only that student's row; 403 for landlord and admin     | ✅ pass (automated)         |
| 266 | Eleven summaries in an hour from one IP, by three students; then the third student from another IP                            | A, S, T                | 10 succeed, the 11th gets 429 ("from your network"); the refused try doesn't count, so 201 from another IP                          | ✅ pass (automated)         |
| 267 | Site-wide daily cap (set to 3 for the test), spread over two students and three IPs                                           | A, S                   | 3 succeed (a rejected file doesn't count), the 4th gets 429 ("today's limit"); the AI is called 3 times                             | ✅ pass (automated)         |
| 268 | Five wrong passwords for one email (from new browsers, mixed letter case), then the right password                            | student                | 401 ×5, then 429 "Too many attempts"; another account still logs in                                                                 | ✅ pass (automated)         |
| 269 | Six wrong passwords for an existing email and for an unknown email                                                            | student, anon          | the same statuses (401 ×5, then 429) and the same page for both                                                                     | ✅ pass (automated)         |
| 270 | Seven successful logins, then four wrong passwords, then the right one                                                        | student                | all logins 302 and failures 401: successful logins don't count                                                                      | ✅ pass (automated)         |
| 271 | Log in                                                                                                                        | student                | the session stores the login time                                                                                                   | ✅ pass (automated)         |
| 272 | A session used every day: login time set to 29 days ago, then 30 days + 1 minute ago                                          | student                | 200, then 401 and the session row deleted; pages redirect to `/login`; logging in again works                                       | ✅ pass (automated)         |
| 273 | A session from before the 30-day rule (no login time stored)                                                                  | student                | 401; the session row deleted                                                                                                        | ✅ pass (automated)         |
| 274 | Unexpected error (Prisma-like, with an email in its details) in production                                                    | unit test              | log has only name, code, and route pattern (no message, ids, query, or email); client gets the generic 500                          | ✅ pass (automated)         |
| 275 | An ordinary unexpected error (a bug, not Prisma) in production                                                                | unit test              | log has name, code, message, and route pattern; no ids                                                                              | ✅ pass (automated)         |
| 276 | The same error outside production                                                                                             | unit test              | full error object logged (stack and details)                                                                                        | ✅ pass (automated)         |
| 277 | A suspended user's form and fetch POSTs with their old session and CSRF token                                                 | student                | clean 403 `CSRF_INVALID` (was a 500); old session row deleted; nothing created                                                      | ✅ pass (automated)         |
| 278 | Live site: a cost estimate created Nov 24, after revisions `stable-00004` → `00005` → `00006` → `00007`                       | student (live)         | still there after every deploy                                                                                                      | ✅ pass (manual, Nov 30)    |
| 279 | Live site: a logged-in session across the same four revisions                                                                 | student (live)         | still logged in after every deploy; no new login needed (sessions are in Postgres)                                                  | ✅ pass (manual, Nov 30)    |
| 280 | Production migrations before a deploy                                                                                         | operator               | applied with `prisma migrate deploy` (new migrations only; nothing reset or dropped)                                                | ✅ pass (manual)            |

The full suite (28 test files) runs in GitHub CI (`.github/workflows/ci.yml`, against Postgres 16) on every pull request and push; `lint-and-test` is a required check, so a pull request merges only when the whole suite passes.

## Security review

### How we ran it

On Nov 30, 2026 we asked **Claude Code** (Anthropic's coding agent) to do a security review of the whole app,
not just one change. It checked logins and sessions, who can see and change what on every route (including
guessing other people's ids), CSRF, input checks, output escaping (XSS), raw SQL, file uploads, the AI
feature's handling of tricky documents (prompt injection), rate limits, secrets, security headers, and the
dependency list (`npm audit`). The agent is blocked from reading `.env` and `.env.example`, so we checked those
by hand. It found **no high-severity problems**. We then fixed the findings in one branch, with tests for each
fix, and recorded the rest as accepted risks below.

### Findings

| #   | Finding (in plain English)                                                                                                         | Severity | What we did                                                                                                                                                                               | Status         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | Anyone can make many fake `@scu.edu` student accounts (emails aren't verified), each with its own AI limit, and run up the AI bill | Medium   | Added two AI limits on top of 5 per student per hour: 10 per IP per hour, and 50 per day for the entire site (counted from the database). No email verification yet (see accepted risks). | Fixed (partly) |
| 2   | Login was only limited per IP address, so password guesses spread over many machines weren't slowed down                           | Medium   | Added a second limit: 5 failed logins per email per 15 minutes. Unknown emails are limited the same way, so it doesn't reveal who has an account.                                         | Fixed          |
| 3   | A session that keeps being used never expires, so a stolen cookie could work forever                                               | Low      | Sessions now end 30 days after login, even if they are in use                                                                                                                             | Fixed          |
| 4   | Production logs held whole error objects, which can include values from database queries (such as emails)                          | Low      | Production logs now keep only the error's name, code, message, and route; database (Prisma) errors leave out the message too                                                              | Fixed          |
| 5   | The CI workflow's GitHub token had the default permissions                                                                         | Low      | CI now gets a read-only token (`permissions: contents: read`)                                                                                                                             | Fixed          |
| 6   | `npm audit`: a moderate advisory in `minimatch`, used by ESLint (developer tool only)                                              | Low      | `npm audit fix` (no breaking upgrades)                                                                                                                                                    | Fixed          |
| 7   | `npm audit`: two high advisories (`deepmerge-ts`, `effect`) inside the Prisma command-line tool                                    | Low      | Accepted: that code only runs at build and migration time, never on a web request, and the fix needs Prisma 7 (a breaking upgrade)                                                        | Accepted       |
| 8   | Found while fixing #3: a suspended user's old session made a form POST crash with a 500 instead of a clean refusal                 | Low      | The old session is now replaced with an empty one, so the request gets a clean 403                                                                                                        | Fixed          |

The fixes are in commit `c4f0710` on the `final/security-and-readme` branch, with tests (rows 266–277 in
[Test scenarios](#test-scenarios-and-results)). They go live with the next deploy after that
branch's pull request is merged. In review on PR #26, Henrique pointed out that the 50-per-day cap (#1) was first
counted in memory, so it reset whenever Cloud Run restarted an instance and each instance had its own 50. It is now
counted from the database (saved lease summaries in the last 24 hours), so it survives restarts and deploys and
all instances share one total.

### What we accepted, and why

- **The Prisma tool advisories (#7).** The only fix is Prisma 7, whose code generator produces TypeScript; this
  project is plain JavaScript and both of us must be able to explain every line. The affected code never handles
  a web request. We'll update if a fixed Prisma 6 release appears.
- **No email verification yet (#1).** Building sign-up emails was out of scope for the class prototype. The new
  AI limits cap the cost, and the risk is listed under [Known limitations](#known-limitations). Verification is
  the planned fix.
- Smaller, already-documented trade-offs: registration says when an email is already taken (409), invites take
  slightly longer when the person has an account (below), and the AI can still misread a lease number, which is
  why students confirm every number before saving.

### Security measures already in place

Accounts and sessions: argon2id password hashing; server-side sessions in Postgres (session id regenerated on
login, deleted on logout, ended 30 days after login, and dropped as soon as an account is suspended or rejected);
HttpOnly + SameSite=Lax cookies, Secure in production. Requests: CSRF tokens on all unsafe methods; zod
validation; Prisma parameterized queries (raw SQL only as tagged templates); login required by default; 404 for
records the user may not see; helmet headers (CSP, HSTS); no stack traces in production. Rate limits: login and
register per IP, plus 5 failed logins per email. Secrets: only in env vars or Secret Manager; a
`.claude/settings.json` deny list so the AI agent can't read `.env` or key files; a read-only CI token.
For the AI lease summary: uploads stay in memory (5 MB, real-PDF check), the lease is sent to the AI as data with
an instruction to ignore instructions inside it, every AI answer is re-checked with zod before saving, AI output
is always shown escaped, and summaries are limited to 5 per student and 10 per IP address per hour, and 50 per
day for the whole site (the daily cap is counted from the database, so restarts don't reset it).
For listing photos: uploads stay in memory (5 MB, at most 30 per user per hour), the type is decided from the file's first bytes (JPEG, PNG, or
WebP only; never SVG), files are stored in a private bucket under names made of our own ids, and a photo is sent
only after the same access check as its listing, with the stored content type and `X-Content-Type-Options: nosniff`.

Inviting someone gives the same response whether or not they have an account, but it takes slightly longer when
they do (one extra database insert for their notification). Someone timing many invites could guess who is
registered. We accept this for the prototype.

Dependency audit at setup (`npm audit`, 2026-11-02): one high-severity advisory in `deepmerge-ts`, pulled in
by the Prisma **CLI**'s config loader (used at build and migrate time on trusted input only), and one moderate
advisory in `minimatch`, pulled in by ESLint (dev only). Neither is reachable from HTTP requests. Revisit these
when Prisma 6.x or ESLint ship patched releases.

Dependency audit after adding the AI lease summary (`npm audit`, 2026-11-25): adding `@anthropic-ai/sdk` and
`multer` brought **no new findings**. The totals were the same before and after: 4 high and 3 moderate, all in the
Prisma CLI's tooling (`deepmerge-ts`, `effect`) and ESLint (`minimatch`), used only at build, migrate, and lint
time. None is reachable from HTTP requests.

Dependency audit after the security fixes (`npm audit`, 2026-11-30): `npm audit fix` (without `--force`) updated
ESLint and `minimatch` (dev only), which fixed the 3 moderate findings. The 4 high findings that remain are
`deepmerge-ts` and `effect` inside the Prisma **CLI** (`prisma` → `@prisma/config`). That code runs only at build
time (`prisma generate`) and in the migration job, on our own schema and config, so no HTTP request can reach it.
The only fix is Prisma 7, a breaking upgrade (its generator emits TypeScript), so we are staying on Prisma 6
and will revisit if a patched 6.x is released.

## Known limitations

- Prototype only: no connection to SCU's real housing systems, and listings are team-seeded demo data
  (`npm run seed:demo`: invented places, not real rentals).
- Rate-limit counters (login, register, and the per-student and per-IP AI lease limits) are kept in memory in each
  Cloud Run instance. They reset on every deploy, and with several instances running, the real limits are that many
  times higher. A shared store (Postgres or Redis) would fix this. The 50-per-day AI cap is the exception: it is
  counted from the database, so it survives restarts and is shared by all instances.
- Registration reveals whether an email is already registered (409). That's acceptable for a prototype; a production
  system would send a verification email instead.
- **No email verification or password reset yet.** Ownership of the `@scu.edu` address is not checked, so someone
  could register fake student accounts with made-up addresses. The planned fix is a verification email with a
  one-time link before a student account can use groups or the AI. Until then, the AI limits cap the cost.
- **Invitations are matched by email, and email ownership isn't verified yet.** An invitation shows up for
  whatever account registered with that address. Someone who registers an `@scu.edu` address they don't own
  could see (and accept) invitations sent to it. Invite links with a one-time token (planned) or email
  verification would fix this.
- Invitations are in-app only: no email is sent, so the owner has to tell the person to log in or register.
- A student can be invited to several groups for the same term, but can join only one (the others get 409 on accept).
- Properties, units, floor plans, and listings can't be deleted yet (listings and applications point at units).
- Map coordinates are typed in by hand. There's no address lookup (geocoding) yet.
- **Applications are only re-checked at the end.** The group's size and readiness are checked when it applies and
  again when it accepts an offer. In between, if someone leaves or joins, the application stays open and the
  landlord's moves still work; a group that no longer fits finds out when it tries to accept.
- Leaving or disbanding a group doesn't withdraw its open applications yet.
- "Send documents" only records a comment; uploading application documents isn't built.
- **A unit can still be edited after its listing is approved.** The admin approves the listing's text, but rent,
  beds, and the address are read from the unit and its property, and the landlord can change those later without
  another review. An admin can archive a listing that no longer matches.
- A listing can't be withdrawn from review, un-archived, or un-rejected. A draft made by mistake stays a draft.
  After a rejection or an archive, the landlord creates a new listing for the unit.
- There is no text search, and a listing's description is plain text.
- The map needs JavaScript and loads its background from OpenStreetMap's public tile servers, which are run by
  volunteers and meant for light use; a real product would pay for a tile service. Only properties with a map
  location get a pin, and a landlord types the latitude and longitude by hand (there is no address lookup).
- Price per person and distance are filtered in the app after the database query, which is fine for a few
  hundred listings but would need SQL (or PostGIS) on a big site. Distance is a straight line from one point on
  campus, not a walking or driving route.
- Photos are checked by their first bytes only; they aren't re-encoded or resized, and they can't be reordered
  (remove and upload again). Uploading a photo needs JavaScript, like the lease upload.
- A photo a student already loaded can stay in that browser's own cache for up to an hour after the listing is
  archived. In local development photos are kept in memory, so they disappear when the server restarts.
- Application documents can't have files yet (the last part of A4).
- A floor plan's image can be changed at any time, like the unit's rent and beds, including after the listing
  was approved. Only the listing's own text and photos are frozen for review.
- Every admin is notified when a listing is submitted, which would be noisy with many admins.
- Offers expire when someone next looks at the application (or tries to act on it), not on a timer. Nobody
  sees the old status, but the expiry is recorded at that moment, not exactly at the deadline.
- Notifications are in-app only (no email), and a page shows new ones only after it's reloaded. The page lists
  the latest 100.
- An invite notifies only a student who already has an account. Someone who registers later still sees the
  invite on their groups page, but gets no notification for it.
- Student subleases (B6 part 2) aren't built yet. A sublease will be a listing a student owns, on top of the
  listing workflow (the landlord-only listing routes will open to students).
- A leased unit stays leased. There's no lease end date or "cancel the lease" action yet, so a unit can't become
  available again through the app.
- The header's unread count can lag behind an expired offer until someone opens a page that checks for expired
  offers (the notifications page, an application, or the landlord's list for that unit).
- The rules "one open application per group per unit" and "one open offer per unit" are enforced by row
  locks in the app (covered by race tests), not by a database index. A follow-up could add partial unique
  indexes in a hand-written migration (as the listings table does), with a test that fails if they go missing.
- Promoting a landlord who owns properties leaves those properties without an editor, because admins
  can view but not edit them, and there's no way to transfer a property yet. Promote a separate account instead.
- A rejected landlord can't register again with the same email (409), and there is no "undo" for a
  rejection or a promotion in the app yet. An operator would fix those in the database.
- **The AI can misread a lease.** The server checks that every value is well-formed (real dates, valid amounts),
  but it can't tell whether the AI read the right number. That's why students confirm every number before saving
  an estimate, and nothing from the AI is saved into an estimate automatically.
- The tests prove that the lease is sent as data and that the AI's answer is treated as data, using a fake AI.
  They can't prove how the real model behaves with every tricky document.
- The per-student and per-IP lease summary limits (5 and 10 per hour) are counted in memory per Cloud Run
  instance, like the login limits, so with several instances the real ceilings are higher. The site-wide cap of
  50 per day is counted from the database (summaries saved in the last 24 hours), so it survives restarts and
  deploys. It counts only saved summaries, and a few uploads arriving at the same moment can pass it by a handful.
- Login is also limited to 5 failed attempts per email per 15 minutes. Someone who knows a student's email can
  use this to lock that account out for 15 minutes.
- Sessions end 30 days after login even if they are in use. When this rule was deployed, sessions without a
  stored login time were ended once, so everyone logged in again.
- Password-protected or damaged PDFs can't be read; the student gets a friendly message and can enter costs by hand.
- Uploading a lease needs JavaScript (to send the CSRF token as a header).

## Team contributions

### Henrique Oliveira

_(Henrique to edit.)_ Project skeleton and authentication (PR #1); the Cloud Run health check fix (#4); admin
approval of landlords and promotion to admin (A1); the promote vs. accept-invite race fix (#16); properties, units,
and floor plans (A2); the listing workflow and the admin review queue (A3); photos and floor plan images (A4),
search filters and the map (A5), demo listings and saved listings (A6) (PRs #20–#25). Deployed main with A1, A2
and the application, accept and notification features on Nov 29 (revision 00005). Reviewed Riley's pull
requests, including finding a deadlock and a lost update in accepting an offer on PR #15.

### Riley Conrad

- Roommate groups (B1) and the cost calculator (B2), including comparing estimates.
- Race tests and validation fixes from the first review (#5).
- The application rules, applications, landlord review and offers (B3/B4), and accepting an offer with row
  locking so two groups can never get the same unit (B5).
- In-app notifications (B6 part 1).
- The AI lease summary.
- The AI-assisted security review and its fixes.
- Production deploys (the first on Nov 24, revision 00004; then Nov 30 with A3 listings and the AI lease summary,
  revision 00007, after attaching the Anthropic key in 00006), secrets in Secret Manager, production migrations,
  the production admin account, and the uploads bucket.
- Reviews on Henrique's pull requests.

## AI usage

- **Claude Code** (Anthropic) generated the initial repository skeleton: folder structure, auth foundation,
  middleware, tests, CI, Dockerfile, and this README's structure. The team reviewed it and can explain every file.
- `CLAUDE.md` (and `AGENTS.md`, which points to it) gives every AI session the same rules: no secrets, login and
  authorization on every route, migrations only, plain JavaScript, small PRs.
- `.claude/settings.json` denies the agent read access to `.env` and key files.
- **B1 (roommate groups):** Riley wrote the requirements. Claude Code proposed a plan, and Riley approved it with
  changes: lock the group row in leave/transfer/cancel, add the email-verification limitation, and comment the lock
  order and the `(user_id, term)` backstop. Claude Code then wrote the code, tests, and README updates.
- **B2 (cost calculator):** Riley wrote the requirements. Claude Code proposed a plan. Riley approved it and
  added changes: accept "$" and thousands commas, plain-English error messages, CHECK constraints in the database,
  cascade delete for a user's estimates, and hiding a linked group's details after the student leaves it. Claude
  Code then wrote the code, tests, and README updates.
- **B3 (application rules, PR #7):** Riley wrote the requirements: the allowed steps, who may take each one, the
  offer deadline, and the group size check. Claude Code wrote the rules module and its unit tests. Henrique's
  review found that an invalid offer date crashed instead of being refused; that was fixed in the same PR.
- **B3/B4 (applications, landlord review, offers, PR #14):** Riley wrote the requirements and the design calls
  listed below (for example the "send documents" step and one open offer per unit). Claude Code proposed a plan
  and, once Riley approved it, wrote the code, tests, and README updates. Before opening the PR, Riley caught that
  an expired offer nobody had opened still blocked the unit. Review fixes: the offer deadline is now cleared when an
  offer is rescinded (with a test), and a Known limitations note about the database backstop was added.
- **B5 (accepting an offer with row locking, PR #15):** Claude Code wrote the accept transaction (lock the group,
  unit, and application; re-check everything; close the other applications). Henrique's review found a deadlock
  when two groups cross-accept, and a lost update between accepting and another group withdrawing. Riley had
  Claude Code reproduce both with tests and fix them by locking the applications in id order and re-reading their
  status under the lock (commit `9697dab`).
- **B6 part 1 (notifications, PR #17):** Riley set the rules (links must be paths on this site, messages always
  escaped, with a test using an HTML comment). Claude Code wrote the code and tests. Testing after merging the
  accept branch found a second deadlock, between a notification write and the account lock; it was fixed by
  locking accounts with `FOR NO KEY UPDATE`, with a regression test that fails on the old code (commit `506985f`).
  Henrique's review led to the badge count running only on page loads, expiring due offers before listing
  notifications, and documenting the invite timing side channel.
- **AI lease summary and estimate comparison (from the HW6 feedback, PR #13):** Riley wrote the requirements and the
  prompt-injection test lease (a lease with instructions hidden inside it). Claude Code proposed a plan, and Riley
  approved it with changes: send the CSRF token from a small script (with a note when JavaScript is off), mark the
  lowest lease total when it differs from the cheapest monthly cost, add owner-only delete, and add the privacy
  and deployment notes. Claude Code then built the feature: code, tests, and README updates. The tests use a fake
  AI client, so they never call the real API. Henrique's review found that the compare page crashed (500) on
  uppercase ids and asked for the upload limit to run before the file is read; both were fixed in the same PR.
- **Inside the app:** the lease summary itself calls **Claude Haiku 5.5** (`claude-haiku-5-5`) through the official
  `@anthropic-ai/sdk`. It's the only place the running app uses AI, and the app works without it.
- **Security review:** Claude Code reviewed the whole app on Nov 30 and wrote the fixes we chose, with tests (see
  [Security review](#security-review)).

### How we used AI

We used **Claude** (chat) and **Claude Code** (the coding agent) throughout:

- **Planning:** for each feature we wrote the requirements, asked for a plan first, and approved it only after
  changing it (examples above).
- **Code:** Claude Code wrote most of the first drafts of the code, tests, and README text, in small
  pull-request-sized steps.
- **Reviews:** we used it to help read each other's pull requests and to merge branches.
- **Security review:** the whole-app review above.

### How we checked the AI's output

- **Tests:** every feature ships with automated tests, including tests that an unauthorized user gets 403 or 404,
  race tests run many times, and tests written to fail on the old code before a fix. CI runs them on every pull
  request.
- **Line-by-line reviews:** every pull request got a line-level review comment from the other person and a commit
  that addresses it. Several of those comments found real bugs (below).
- **Live testing:** we clicked through the deployed site and checked that data and logins survive redeploys.

### What we brought that the AI didn't

- The per-room rent split idea for the cost calculator.
- Design decisions: pending landlords can't receive applications; only one open offer per unit; a "send
  documents" step in the application flow; and CLOSED as a final state that only the system can set.
- Catching, before opening #14, that an expired offer nobody had opened still blocked the landlord from offering
  the unit to another group (fixed with a test).
- Catching a real API key pasted into `.env.example` before it was committed.
- The prompt-injection test lease (a lease with hidden instructions) used to test the AI summary.
- Reviews and testing that found real bugs:
  - Henrique's review of #15 found a deadlock and a lost update when two groups accept offers at the same time.
  - Riley's reviews caught promoting a student who was in a roommate group, a duplicate money parser, and the
    missing "Leased" badge on a listing whose unit was leased.
  - Testing after a merge found a second deadlock (a notification write vs. the account lock), fixed by locking
    accounts with `FOR NO KEY UPDATE`.

## Roadmap

The PR-sized tasks we planned at the start. **Member A:** auth hardening, listings and approval, uploads, map.
**Member B:** groups, the application state machine, offers, and the cost calculator. Everything is done except
student subleases (B6 part 2) and the on-campus room selection stretch goal.

| Member A                                                                            | Member B                                                                             |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| ✅ A1. Admin: list pending landlords; approve or reject; promote to admin           | ✅ B1. Schema + service: roommate groups per term, invites, accept/decline, "ready"  |
| ✅ A2. Properties, units, floor plans (create/edit with ownership + tests)          | ✅ B2. Cost calculator service + page (cents, rent split, on- vs. off-campus)        |
| ✅ A3. Listing state machine + admin review queue with comments                     | ✅ B3. Application schema + state machine + `application_events`                     |
| A4. GCS uploads: ✅ listing photos, floor plan images · next: application documents | ✅ B4. Landlord review actions (document upload comes with A4)                       |
| ✅ A5. Map page (Leaflet, vendored) + JSON endpoint + haversine and price filters   | ✅ B5. Accept offer with a transaction and `FOR UPDATE`; auto-close the rest; expiry |
| ✅ A6. Seeded demo listings (`seed:demo`) + saved listings                          | ✅ B6 part 1. In-app notifications · part 2: student subleases (after A3)            |
