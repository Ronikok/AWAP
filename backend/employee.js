import { Router } from "express";
import { registerShowtimeRoutes } from "./showtimes.js";

// Employee panel API. Mounted at /api/staff.
//
// Employees (and owners) can:
//   - change showtimes (same routes the owner uses, see showtimes.js)
//   - see the reservations of a screening, move a reservation to other seats,
//     or cancel it
//
// Employees can NOT change which movies are on the front page: that route
// (PUT /api/admin/featured) stays owner-only, and nothing here touches the
// movies table except to read the list for the showtime form.

// Same rule the seat map and checkout use: a reservation holds its seats if it
// is paid, or pending payment and not yet expired.
const ACTIVE_RESERVATION = `(r.status = 'paid' OR (r.status = 'pending_payment' AND r.expires_at > (NOW() AT TIME ZONE 'Europe/Helsinki')))`;

// start_time is theatre wall-clock time (no time zone), so compare it to the
// current time in Helsinki (same approach as profile.js).
const NOT_STARTED = `s.start_time > (NOW() AT TIME ZONE 'Europe/Helsinki')`;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createEmployeeRouter(pool, requireAuth, requireRole) {
  const router = Router();

  router.use(requireAuth, requireRole("employee", "owner"));

  // ---------- Movies (read only, for the showtime form) ----------

  router.get("/movies", async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, image_url, duration_minutes
       FROM movies
       ORDER BY title ASC`,
    );
    res.json(rows);
  });

  // ---------- Showtimes: GET/POST/PUT/DELETE /showtimes, GET /rooms ----------

  registerShowtimeRoutes(router, pool);

  // ---------- Reservations of one screening ----------

  router.get("/showtimes/:id/reservations", async (req, res) => {
    const showtimeId = Number(req.params.id);
    if (!Number.isInteger(showtimeId)) {
      return res.status(400).json({ error: "Showtime ID must be an integer" });
    }

    const { rows } = await pool.query(
      `SELECT
         r.id,
         r.status,
         r.customer_name,
         r.customer_email,
         r.expires_at,
         r.total_price::float8 AS total_price,
         json_agg(
           json_build_object(
             'seat_id', st.id,
             'row_number', st.row_number,
             'seat_number', st.seat_number,
             'is_wheelchair', st.is_wheelchair,
             'ticket_type', rs.ticket_type
           )
           ORDER BY st.row_number, st.seat_number
         ) AS seats
       FROM reservations r
       JOIN reservation_seats rs ON rs.reservation_id = r.id
       JOIN seats st ON st.id = rs.seat_id
       WHERE r.showtime_id = $1 AND ${ACTIVE_RESERVATION}
       GROUP BY r.id
       ORDER BY r.created_at ASC, r.id ASC`,
      [showtimeId],
    );
    res.json(rows);
  });

  // Runs fn(client, reservation) inside a transaction with the same locks the
  // checkout takes (showtime row first, then the reservation), so nobody can
  // grab a seat while it is being moved. The reservation passed to fn is
  // guaranteed to be active and for a screening that hasn't started.
  async function withLockedReservation(reservationId, fn) {
    const first = await pool.query(
      "SELECT showtime_id FROM reservations WHERE id = $1",
      [reservationId],
    );
    if (first.rows.length === 0) {
      throw new HttpError(404, "Reservation not found");
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query("SELECT id FROM showtimes WHERE id = $1 FOR UPDATE", [
        first.rows[0].showtime_id,
      ]);

      const { rows } = await client.query(
        `SELECT r.id,
                r.status,
                r.showtime_id,
               r.user_id,
               r.loyalty_discount_applied,
               s.room_id,
                (${NOT_STARTED}) AS not_started,
                (${ACTIVE_RESERVATION}) AS is_active
         FROM reservations r
         JOIN showtimes s ON s.id = r.showtime_id
         WHERE r.id = $1
         FOR UPDATE OF r`,
        [reservationId],
      );
      const reservation = rows[0];
      if (!reservation) throw new HttpError(404, "Reservation not found");
      if (!reservation.is_active) {
        throw new HttpError(
          409,
          "This reservation is no longer active (expired or cancelled)",
        );
      }
      if (!reservation.not_started) {
        throw new HttpError(409, "This screening has already started");
      }

      const result = await fn(client, reservation);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  function sendError(res, error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("Employee reservation change failed:", error);
    return res.status(500).json({ error: "Something went wrong" });
  }

  // Moves a reservation to other seats in the same screening.
  // Body: { seatIds: [12, 13] }
  //
  // The number of seats and the number of wheelchair spaces must stay the same
  // as in the original reservation. That way the ticket types, and so the
  // price the customer already paid, don't change.
  router.put("/reservations/:id/seats", async (req, res) => {
    const reservationId = Number(req.params.id);
    const seatIds = req.body?.seatIds;

    if (!Number.isInteger(reservationId)) {
      return res.status(400).json({ error: "Reservation ID must be an integer" });
    }
    if (
      !Array.isArray(seatIds) ||
      seatIds.length === 0 ||
      !seatIds.every((id) => Number.isInteger(id)) ||
      new Set(seatIds).size !== seatIds.length
    ) {
      return res
        .status(400)
        .json({ error: "seatIds must be a list of unique seat IDs" });
    }

    try {
      await withLockedReservation(reservationId, async (client, reservation) => {
        const current = await client.query(
          `SELECT rs.ticket_type, st.is_wheelchair
           FROM reservation_seats rs
           JOIN seats st ON st.id = rs.seat_id
           WHERE rs.reservation_id = $1`,
          [reservationId],
        );
        const oldCount = current.rows.length;
        const oldWheelchair = current.rows.filter((r) => r.is_wheelchair).length;
        const oldChild = current.rows.filter(
          (r) => r.ticket_type === "child",
        ).length;

        if (seatIds.length !== oldCount) {
          throw new HttpError(
            400,
            `This reservation has ${oldCount} seat(s), so choose exactly ${oldCount}`,
          );
        }

        const seatResult = await client.query(
          `SELECT id, is_wheelchair
           FROM seats
           WHERE room_id = $1
             AND id = ANY($2::int[])
             AND is_client_reserved = FALSE`,
          [reservation.room_id, seatIds],
        );
        if (seatResult.rows.length !== seatIds.length) {
          throw new HttpError(409, "One or more seats are invalid");
        }

        const wheelchairIds = new Set(
          seatResult.rows.filter((s) => s.is_wheelchair).map((s) => s.id),
        );
        if (wheelchairIds.size !== oldWheelchair) {
          throw new HttpError(
            400,
            `This reservation has ${oldWheelchair} wheelchair space(s); the new seats must have the same number`,
          );
        }

        // Seats held by anyone else (this reservation's own seats are fine)
        const taken = await client.query(
          `SELECT rs.seat_id
           FROM reservation_seats rs
           JOIN reservations r ON r.id = rs.reservation_id
           WHERE r.showtime_id = $1
             AND r.id <> $2
             AND ${ACTIVE_RESERVATION}
             AND rs.seat_id = ANY($3::int[])`,
          [reservation.showtime_id, reservationId, seatIds],
        );
        if (taken.rows.length > 0) {
          throw new HttpError(409, "One or more seats are already reserved");
        }

        // Keep the same mix of normal / child tickets on the regular seats
        let childLeft = oldChild;
        const ticketTypes = seatIds.map((id) => {
          if (wheelchairIds.has(id)) return "wheelchair";
          if (childLeft > 0) {
            childLeft -= 1;
            return "child";
          }
          return "normal";
        });

        await client.query(
          "DELETE FROM reservation_seats WHERE reservation_id = $1",
          [reservationId],
        );
        await client.query(
          `INSERT INTO reservation_seats (reservation_id, seat_id, ticket_type)
           SELECT $1, seat_id, ticket_type
           FROM UNNEST($2::int[], $3::varchar[]) AS selected(seat_id, ticket_type)`,
          [reservationId, seatIds, ticketTypes],
        );

        // Paid reservations also have tickets: move them along
        if (reservation.status === "paid") {
          const old = await client.query(
            "SELECT MIN(purchased_at) AS purchased_at FROM tickets WHERE reservation_id = $1",
            [reservationId],
          );
          const discountCount = reservation.loyalty_discount_applied
            ? 1
            : reservation.user_id === null
              ? Math.floor(ticketTypes.length / 10)
              : 0;
          const discountSeatIds = ticketTypes
            .map((type, index) => ({ type, seatId: seatIds[index] }))
            .sort(
              (left, right) =>
                ["normal", "child", "wheelchair"].indexOf(left.type) -
                  ["normal", "child", "wheelchair"].indexOf(right.type) ||
                left.seatId - right.seatId,
            )
            .slice(0, discountCount)
            .map(({ seatId }) => seatId);
          await client.query("DELETE FROM tickets WHERE reservation_id = $1", [
            reservationId,
          ]);
          await client.query(
            `INSERT INTO tickets (
               reservation_id, seat_id, ticket_type, child_discount,
               tenth_ticket_discount, purchased_at
             )
             SELECT $1, seat_id, ticket_type, ticket_type = 'child',
                    seat_id = ANY($5::int[]), COALESCE($4::timestamp, NOW())
             FROM UNNEST($2::int[], $3::varchar[]) AS selected(seat_id, ticket_type)`,
            [
              reservationId,
              seatIds,
              ticketTypes,
              old.rows[0]?.purchased_at ?? null,
              discountSeatIds,
            ],
          );
        }
      });
      res.json({ ok: true });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Cancels a reservation and frees its seats.
  //
  // NOTE: this does not refund a card payment. For a paid reservation the
  // refund has to be made in the Stripe dashboard.
  router.post("/reservations/:id/cancel", async (req, res) => {
    const reservationId = Number(req.params.id);
    if (!Number.isInteger(reservationId)) {
      return res.status(400).json({ error: "Reservation ID must be an integer" });
    }

    try {
      await withLockedReservation(reservationId, async (client) => {
        // Tickets point at the reservation, and a cancelled reservation must
        // not leave valid tickets behind (they would also block deleting the
        // screening later).
        await client.query("DELETE FROM tickets WHERE reservation_id = $1", [
          reservationId,
        ]);
        await client.query(
          "UPDATE reservations SET status = 'cancelled' WHERE id = $1",
          [reservationId],
        );
        await client.query(
          `UPDATE users
           SET loyalty_discount_status = CASE
                 WHEN r.loyalty_discount_earned_in_reservation THEN 'none'
                 ELSE 'available'
               END,
               loyalty_discount_reservation_id = NULL
           FROM reservations r
           WHERE loyalty_discount_status = 'reserved'
             AND loyalty_discount_reservation_id = r.id
             AND r.id = $1`,
          [reservationId],
        );
      });
      res.json({ ok: true });
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}
