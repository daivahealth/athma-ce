---
"@zeal/frontend": minor
---

Close the critical gaps found while testing the oncology plugin. The rules are enforced on the server:

- **Doses:** the unit decides how a dose is calculated, drugs can be given more than once a day, and the server calculates, stores and fixes the doses on each order. An order with an uncalculated dose cannot be submitted or approved.
- **Administration:** drug preparation needs lot number and expiry; each drug can be paused, stopped or not given with a reason; a day closes only when every drug is accounted for.
- **Schedules:** hold, cancel and skip need a reason and carry over to open orders; the care plan's number of cycles is respected.
- **Staging:** systems and categories are coded, and impossible combinations need a reason.
- **Tumour board and care plans:** a completed case is locked until reopened with a reason; a care plan becomes active only by approval.
- **Radiation:** dose, fractions and dates must agree; treatment patterns and holidays; activation, delivery and completion checks; make-up and moved fractions.
- **Timeline:** courses are grouped by schedule or prescription, and a cycle counts only when all its days are done.
- Every oncology form now shows the server's reason when a save is refused.

Before deploying: run `npm run db:push` in `plugins/oncology`, then `backend/prisma/data-fixes/2027-01-oncology-gap-fixes.sql` once per clinical database. It lists protocols and stagings that need a clinician's review.
