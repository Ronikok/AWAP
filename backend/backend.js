import express from "express";
import cors from "cors";
import pg from "pg";
import Stripe from "stripe";
import PDFDocument from "pdfkit";
import cookieParser from "cookie-parser";
import { createAuth } from "./auth.js";
import { createAdminRouter } from "./admin.js";
import { createOwnerRouter, ensureFeaturedColumns } from "./owner.js";
import { createEmployeeRouter } from "./employee.js";
import { createProfileRouter } from "./profile.js";

const { Pool } = pg;

const app = express();
const port = Number(process.env.PORT || 8000);
const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;
const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173";

const pool = new Pool({
  host: process.env.DB_HOST || "db",
  user: process.env.DB_USER || "appuser",
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || "appdb",
});

function hasValidTicketCounts(ticketCounts, seatCount) {
  const validCounts =
    ticketCounts &&
    typeof ticketCounts === "object" &&
    !Array.isArray(ticketCounts) &&
    Number.isInteger(ticketCounts.normal) &&
    ticketCounts.normal >= 0 &&
    Number.isInteger(ticketCounts.child) &&
    ticketCounts.child >= 0;
  return (
    validCounts &&
    (seatCount === undefined ||
      ticketCounts.normal + ticketCounts.child === seatCount)
  );
}

function getTicketTypes(seatIds, ticketCounts, wheelchairSeatIds) {
  const wheelchairIds = new Set(wheelchairSeatIds);
  let regularTicketIndex = 0;
  return seatIds.map((seatId) => {
    if (wheelchairIds.has(seatId)) return "wheelchair";
    return regularTicketIndex++ < ticketCounts.normal ? "normal" : "child";
  });
}

function calculateTicketTotalCents(
  ticketTypes,
  ticketPriceCents,
  { loyaltyDiscount = false, guestBulkDiscount = false } = {},
) {
  const ticketPrices = ticketTypes.map((ticketType) =>
    ticketType === "child"
      ? Math.round(ticketPriceCents / 2)
      : ticketPriceCents,
  );
  const ticketTotal = ticketPrices.reduce((total, price) => total + price, 0);

  if (loyaltyDiscount) {
    const discountedTicketIndex = ticketTypes.findIndex(
      (ticketType) => ticketType === "normal",
    );
    const eligibleIndex =
      discountedTicketIndex >= 0
        ? discountedTicketIndex
        : ticketTypes.findIndex((ticketType) => ticketType === "child");
    const finalIndex =
      eligibleIndex >= 0
        ? eligibleIndex
        : ticketTypes.findIndex((ticketType) => ticketType === "wheelchair");
    return finalIndex >= 0
      ? ticketTotal - Math.round(ticketPrices[finalIndex] / 2)
      : ticketTotal;
  }

  if (!guestBulkDiscount) return ticketTotal;

  const discountCount = Math.floor(ticketTypes.length / 10);
  const normalDiscountCount = Math.min(
    discountCount,
    ticketTypes.filter((ticketType) => ticketType === "normal").length,
  );
  const childDiscountCount = Math.min(
    discountCount - normalDiscountCount,
    ticketTypes.filter((ticketType) => ticketType === "child").length,
  );
  const wheelchairDiscountCount = Math.min(
    discountCount - normalDiscountCount - childDiscountCount,
    ticketTypes.filter((ticketType) => ticketType === "wheelchair").length,
  );
  return (
    ticketTotal -
    normalDiscountCount * Math.round(ticketPriceCents / 2) -
    childDiscountCount * Math.round(Math.round(ticketPriceCents / 2) / 2) -
    wheelchairDiscountCount * Math.round(ticketPriceCents / 2)
  );
}

function canRedeemLoyaltyDiscount(loyaltyState, ticketCount) {
  return (
    loyaltyState?.loyalty_discount_status === "available" ||
    (loyaltyState?.loyalty_discount_status === "none" &&
      loyaltyState.loyalty_progress + ticketCount >= 10)
  );
}

async function ensureLoyaltyColumns(pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `ALTER TABLE users
         ADD COLUMN IF NOT EXISTS loyalty_progress SMALLINT NOT NULL DEFAULT 0,
         ADD COLUMN IF NOT EXISTS loyalty_discount_status VARCHAR(12) NOT NULL DEFAULT 'none',
         ADD COLUMN IF NOT EXISTS loyalty_discount_reservation_id INTEGER,
         ADD COLUMN IF NOT EXISTS loyalty_progress_version SMALLINT NOT NULL DEFAULT 1`,
    );
    await client.query(
      `ALTER TABLE reservations
         ADD COLUMN IF NOT EXISTS loyalty_discount_applied BOOLEAN NOT NULL DEFAULT FALSE,
         ADD COLUMN IF NOT EXISTS loyalty_discount_earned_in_reservation BOOLEAN NOT NULL DEFAULT FALSE`,
    );

    await client.query(
      `WITH paid_tickets AS (
         SELECT u.id AS user_id, COUNT(rs.seat_id)::int AS total
         FROM users u
         LEFT JOIN reservations r
           ON r.status = 'paid'
          AND (r.user_id = u.id OR (
            r.user_id IS NULL
            AND LOWER(r.customer_email) = LOWER(u.email)
          ))
         LEFT JOIN reservation_seats rs ON rs.reservation_id = r.id
         GROUP BY u.id
       )
       UPDATE users u
       SET loyalty_progress = CASE
             WHEN u.loyalty_discount_status = 'none'
               THEN LEAST(paid_tickets.total, 10)::smallint
             ELSE 10
           END,
           loyalty_discount_status = CASE
             WHEN u.loyalty_discount_status = 'none'
                  AND paid_tickets.total >= 10 THEN 'available'
             ELSE u.loyalty_discount_status
           END,
           loyalty_progress_version = 2
       FROM paid_tickets
       WHERE u.id = paid_tickets.user_id
         AND u.loyalty_progress_version < 2`,
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function releaseLoyaltyDiscount(client, reservationId) {
  await client.query(
    `UPDATE users u
     SET loyalty_discount_status = CASE
           WHEN r.loyalty_discount_earned_in_reservation THEN 'none'
           ELSE 'available'
         END,
         loyalty_discount_reservation_id = NULL
     FROM reservations r
     WHERE loyalty_discount_status = 'reserved'
       AND u.loyalty_discount_reservation_id = r.id
       AND r.id = $1`,
    [reservationId],
  );
}

async function completePaidReservation(
  client,
  reservationId,
  sessionId = null,
  paymentIntent = null,
) {
  const paidResult = await client.query(
    `UPDATE reservations
     SET status = 'paid',
         stripe_checkout_session_id = COALESCE($1, stripe_checkout_session_id),
         stripe_payment_intent_id = COALESCE($2, stripe_payment_intent_id)
     WHERE id = $3
       AND status IN ('pending_payment', 'expired')
     RETURNING id, user_id, customer_email, loyalty_discount_applied`,
    [sessionId, paymentIntent, reservationId],
  );
  if (paidResult.rows.length === 0) return false;

  const reservation = paidResult.rows[0];
  const ticketCountResult = await client.query(
    `SELECT COUNT(*)::int AS total
     FROM reservation_seats
     WHERE reservation_id = $1`,
    [reservationId],
  );
  const paidTicketCount = ticketCountResult.rows[0].total;
  await client.query(
    `INSERT INTO tickets (
       reservation_id, seat_id, ticket_type, child_discount, tenth_ticket_discount
     )
     SELECT reservation_id,
            seat_id,
            ticket_type,
            ticket_type = 'child',
            CASE
              WHEN loyalty_discount_applied THEN discount_rank = 1
              WHEN user_id IS NULL THEN discount_rank <= ticket_count / 10
              ELSE FALSE
            END
     FROM (
       SELECT rs.reservation_id,
              rs.seat_id,
              rs.ticket_type,
              r.user_id,
              r.loyalty_discount_applied,
              ROW_NUMBER() OVER (
                PARTITION BY rs.reservation_id
                ORDER BY CASE rs.ticket_type
                           WHEN 'normal' THEN 0
                           WHEN 'child' THEN 1
                           ELSE 2
                         END,
                         rs.seat_id
              ) AS discount_rank,
              COUNT(*) OVER (PARTITION BY rs.reservation_id) AS ticket_count
       FROM reservation_seats rs
       JOIN reservations r ON r.id = rs.reservation_id
       WHERE rs.reservation_id = $1
     ) selected_tickets
     ON CONFLICT (reservation_id, seat_id) DO NOTHING`,
    [reservationId],
  );

  let loyaltyUserId = reservation.user_id;
  if (!loyaltyUserId) {
    const userResult = await client.query(
      "SELECT id FROM users WHERE LOWER(email) = LOWER($1)",
      [reservation.customer_email],
    );
    loyaltyUserId = userResult.rows[0]?.id;
  }

  if (loyaltyUserId) {
    if (reservation.loyalty_discount_applied) {
      await client.query(
        `UPDATE users
         SET loyalty_progress = LEAST(
               GREATEST(loyalty_progress + $2 - 10, 0),
               10
             ),
             loyalty_discount_status = CASE
               WHEN GREATEST(loyalty_progress + $2 - 10, 0) >= 10
                 THEN 'available'
               ELSE 'none'
             END,
             loyalty_discount_reservation_id = NULL
         WHERE id = $1
           AND loyalty_discount_status IN ('reserved', 'available')
         AND loyalty_discount_reservation_id = $3`,
        [loyaltyUserId, paidTicketCount, reservationId],
      );
    } else {
      await client.query(
        `UPDATE users
         SET loyalty_progress = LEAST(loyalty_progress + $2, 10),
             loyalty_discount_status = CASE
               WHEN loyalty_progress + $2 >= 10 THEN 'available'
               ELSE 'none'
             END
         WHERE id = $1
           AND loyalty_discount_status = 'none'`,
        [loyaltyUserId, paidTicketCount],
      );
    }
  }
  return true;
}

async function expirePendingReservations() {
  try {
    await pool.query(
      `WITH expired AS (
         UPDATE reservations
         SET status = 'expired'
         WHERE status = 'pending_payment'
           AND expires_at <= (NOW() AT TIME ZONE 'Europe/Helsinki')
           AND stripe_checkout_session_id IS NULL
        RETURNING id, stripe_checkout_session_id,
                  loyalty_discount_earned_in_reservation
       )
       UPDATE users u
       SET loyalty_discount_status = CASE
             WHEN expired.loyalty_discount_earned_in_reservation THEN 'none'
             ELSE 'available'
           END,
           loyalty_discount_reservation_id = NULL
       FROM expired
       WHERE loyalty_discount_status = 'reserved'
         AND u.loyalty_discount_reservation_id = expired.id
         AND expired.stripe_checkout_session_id IS NULL`,
    );

    if (!stripe) return;

    const expiredCheckoutResult = await pool.query(
      `SELECT id, stripe_checkout_session_id
       FROM reservations
       WHERE status IN ('pending_payment', 'expired')
         AND expires_at <= (NOW() AT TIME ZONE 'Europe/Helsinki')
         AND stripe_checkout_session_id IS NOT NULL
         AND (
           status = 'pending_payment'
           OR EXISTS (
             SELECT 1
             FROM users
             WHERE loyalty_discount_status = 'reserved'
               AND loyalty_discount_reservation_id = reservations.id
           )
         )`,
    );

    for (const reservation of expiredCheckoutResult.rows) {
      try {
        const session = await stripe.checkout.sessions.retrieve(
          reservation.stripe_checkout_session_id,
        );
        if (session.payment_status !== "paid" && session.status !== "expired") {
          continue;
        }

        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          if (session.payment_status === "paid") {
            await completePaidReservation(
              client,
              reservation.id,
              session.id,
              session.payment_intent || null,
            );
          } else {
            await client.query(
              `UPDATE reservations
               SET status = 'expired'
               WHERE id = $1 AND status = 'pending_payment'`,
              [reservation.id],
            );
            await releaseLoyaltyDiscount(client, reservation.id);
          }
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      } catch (error) {
        console.error(
          `Failed to reconcile expired Stripe reservation ${reservation.id}:`,
          error,
        );
      }
    }
  } catch (error) {
    console.error("Failed to expire pending reservations:", error);
  }
}

setInterval(expirePendingReservations, 60 * 1000).unref();
expirePendingReservations();

app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  handleStripeWebhook,
);

app.use(express.json());
app.use(cookieParser());
app.use(
  cors({
    origin: [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:8080",
      "http://127.0.0.1:8080",
    ],
    credentials: true,
  }),
);

// Authentication + role-based access (see auth.js and admin.js)
const { authRouter, requireAuth, optionalAuth, requireRole } = createAuth(pool);
app.use("/api/auth", authRouter);
app.use("/api/admin", createAdminRouter(pool, requireAuth, requireRole));
app.use("/api/admin", createOwnerRouter(pool, requireAuth, requireRole));
app.use("/api/staff", createEmployeeRouter(pool, requireAuth, requireRole));
app.use("/api/profile", createProfileRouter(pool, requireAuth));

app.get("/api/healthz", (_req, res) => res.json({ status: "ok" }));
app.get("/api/readyz", (_req, res) => res.json({ status: "ready" }));
app.get("/api/health", (_req, res) =>
  res.json({ message: "AWAP API version 1.0.1" }),
);

app.get("/api/dbtest", async (_req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");
    res.json({
      message: `Database connection successful: ${result.rows[0].now}`,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database connection failed" });
  }
});

app.get("/api/dbTables", async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    res.json({
      tables: result.rows.map((row) => row.table_name),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to fetch database tables" });
  }
});

// Movies the owner has put on the front page, in the owner's chosen order
app.get("/api/movies/featured", async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        id,
        title,
        duration_minutes,
        trailer_url,
        image_url,
        description,
        age_rating
       FROM movies
       WHERE featured = TRUE
       ORDER BY featured_position ASC NULLS LAST, title ASC`,
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch featured movies:", error);
    res.status(500).json({
      error: "Failed to fetch featured movies",
    });
  }
});

//Retrieves movie information from the movies table
app.get("/api/movies", async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        id,
        title,
        duration_minutes,
        trailer_url,
        image_url,
        description,
        age_rating
       FROM movies
       ORDER BY title ASC`,
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch movies:", error);
    res.status(500).json({
      error: "Failed to fetch movies",
    });
  }
});

// Retrieves a specific movie by ID from the movies table
app.get("/api/movies/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      `SELECT
        id,
        title,
        duration_minutes,
        trailer_url,
        image_url,
        image_urls,
        description,
        age_rating,
        premiere_date,
        genres,
        director,
        main_cast
       FROM movies
       WHERE id = $1`,
      [id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "Movie not found",
      });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error("Failed to fetch movie:", error);
    res.status(500).json({
      error: "Failed to fetch movie",
    });
  }
});

// Tests the TMDB API connection by fetching popular movies
app.get("/api/tmdb/test", async (_req, res) => {
  try {
    const token = process.env.TMDB_READ_ACCESS_TOKEN;

    if (!token) {
      return res.status(500).json({
        error: "TMDB token is not configured",
      });
    }

    const response = await fetch(
      "https://api.themoviedb.org/3/movie/popular?language=en-US&page=1",
      {
        headers: {
          Authorization: `Bearer ${token}`,
          accept: "application/json",
        },
      },
    );

    if (!response.ok) {
      return res.status(502).json({
        error: `TMDB request failed with status ${response.status}`,
      });
    }

    const data = await response.json();

    res.json(
      data.results.map((movie) => ({
        tmdb_id: movie.id,
        title: movie.title,
        description: movie.overview,
        poster: movie.poster_path,
      })),
    );
  } catch (error) {
    console.error("TMDB connection failed:", error);
    res.status(500).json({
      error: "Failed to connect to TMDB",
    });
  }
});

// Retrieves movie showtimes from the database
app.get("/api/showtimes", async (req, res) => {
  try {
    const { city, movie_id: movieId } = req.query;
    const parsedMovieId = movieId ? Number(movieId) : null;

    if (
      parsedMovieId !== null &&
      (!Number.isInteger(parsedMovieId) || parsedMovieId <= 0)
    ) {
      return res
        .status(400)
        .json({ error: "Movie ID must be a positive integer" });
    }

    const result = await pool.query(
      `SELECT
        s.id,
        s.movie_id,
        m.title,
        m.image_url,
        m.duration_minutes,
        m.age_rating,
        s.start_time,
        to_char(s.start_time, 'YYYY-MM-DD"T"HH24:MI') AS start_local,
        s.first_screening,
        s.ticket_price,
        r.id AS room_id,
        (
          SELECT COUNT(*)::int
          FROM seats st
          WHERE st.room_id = s.room_id
            AND st.is_client_reserved = FALSE
            AND NOT EXISTS (
              SELECT 1
              FROM reservation_seats rs
              JOIN reservations reservation
                ON reservation.id = rs.reservation_id
              WHERE rs.seat_id = st.id
                AND reservation.showtime_id = s.id
                AND reservation.status IN ('pending_payment', 'paid')
                AND (
                  reservation.status = 'paid'
                  OR reservation.expires_at > (NOW() AT TIME ZONE 'Europe/Helsinki')
                )
            )
        ) AS available_seats,
        r.room_number,
        t.name AS theatre_name,
        t.city
       FROM showtimes s
       JOIN movies m ON s.movie_id = m.id
       JOIN rooms r ON s.room_id = r.id
       JOIN theatres t ON r.theatre_id = t.id
       WHERE ($1::text IS NULL OR LOWER(t.city) = LOWER($1::text))
         AND ($2::int IS NULL OR s.movie_id = $2::int)
       ORDER BY s.start_time ASC`,
      [city || null, parsedMovieId],
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch showtimes:", error);
    res.status(500).json({
      error: "Failed to fetch showtimes",
    });
  }
});

// Retrieves a specific showtime by ID
app.get("/api/showtimes/:id", async (req, res) => {
  try {
    const showtimeId = Number(req.params.id);

    if (!Number.isInteger(showtimeId)) {
      return res.status(400).json({ error: "Showtime ID must be an integer" });
    }

    const result = await pool.query(
      `SELECT
        s.id AS showtime_id,
        s.movie_id,
        m.title,
        m.image_url,
        m.description,
        m.duration_minutes,
        m.age_rating,
        s.start_time,
        s.ticket_price,
        r.id AS room_id,
        r.room_number,
        t.name AS theatre_name,
        t.city
       FROM showtimes s
       JOIN movies m ON s.movie_id = m.id
       JOIN rooms r ON s.room_id = r.id
       JOIN theatres t ON r.theatre_id = t.id
       WHERE s.id = $1
       ORDER BY s.start_time ASC
       LIMIT 1`,
      [showtimeId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Showtime not found" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error("Failed to fetch showtime:", error);
    res.status(500).json({ error: "Failed to fetch showtime" });
  }
});

// Retrieves seats for a specific showtime, including their reservation status
app.get("/api/showtimes/:id/seats", async (req, res) => {
  try {
    const showtimeId = Number(req.params.id);
    if (!Number.isInteger(showtimeId)) {
      return res.status(400).json({ error: "Showtime ID must be an integer" });
    }

    const result = await pool.query(
      `SELECT
        st.id,
        st.row_number,
        st.seat_number,
        st.column_position,
        st.is_wheelchair,
        st.is_client_reserved,
        EXISTS (
          SELECT 1
          FROM reservation_seats rs
          JOIN reservations r ON r.id = rs.reservation_id
          WHERE rs.seat_id = st.id
            AND r.showtime_id = $1
            AND r.status IN ('pending_payment', 'paid')
            AND (
              r.status = 'paid'
              OR r.expires_at > (NOW() AT TIME ZONE 'Europe/Helsinki')
            )
        ) AS is_reserved
       FROM showtimes s
       JOIN seats st ON st.room_id = s.room_id
       WHERE s.id = $1
       ORDER BY st.row_number, st.seat_number`,
      [showtimeId],
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch seats:", error);
    res.status(500).json({ error: "Failed to fetch seats" });
  }
});

//stripe

app.post("/api/checkout-sessions", optionalAuth, async (req, res) => {
  try {
    if (!stripe) {
      return res.status(503).json({ error: "Stripe is not configured" });
    }

    const showtimeId = Number(req.body.showtimeId);
    const seatIds = req.body.seatIds;
    const customerName = req.user?.name ?? req.body.customerName;
    const email = req.user?.email ?? req.body.email;
    const ticketCounts = req.body.ticketCounts;
    const useLoyaltyDiscount = req.body.useLoyaltyDiscount ?? false;

    if (
      !Number.isInteger(showtimeId) ||
      !Array.isArray(seatIds) ||
      seatIds.length === 0 ||
      !seatIds.every((seatId) => Number.isInteger(seatId)) ||
      typeof useLoyaltyDiscount !== "boolean" ||
      (useLoyaltyDiscount && !req.user)
    ) {
      return res.status(400).json({
        error: "Showtime or seat selection is invalid",
      });
    }

    if (!hasValidTicketCounts(ticketCounts)) {
      return res.status(400).json({
        error: "Ticket counts are invalid",
      });
    }

    if (
      typeof customerName !== "string" ||
      customerName.trim().length === 0 ||
      customerName.trim().length > 100
    ) {
      return res.status(400).json({
        error: "Provide a valid name",
      });
    }

    if (
      typeof email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return res.status(400).json({
        error: "Provide a valid email address",
      });
    }

    const uniqueSeatIds = [...new Set(seatIds)];
    if (uniqueSeatIds.length !== seatIds.length) {
      return res
        .status(400)
        .json({ error: "A seat can be selected only once" });
    }
    const client = await pool.connect();
    let showtime;
    let reservationId;
    let totalCents;
    let loyaltyState = null;

    try {
      await client.query("BEGIN");
      if (req.user) {
        const loyaltyResult = await client.query(
          `SELECT loyalty_progress, loyalty_discount_status
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [req.user.id],
        );
        loyaltyState = loyaltyResult.rows[0];
      }

      const showtimeResult = await client.query(
        `SELECT s.id AS showtime_id,
                s.ticket_price,
                s.room_id,
                s.start_time,
                s.start_time <= (NOW() AT TIME ZONE 'Europe/Helsinki') AS has_started,
                m.title
         FROM showtimes s
         JOIN movies m ON s.movie_id = m.id
         WHERE s.id = $1
         FOR UPDATE`,
        [showtimeId],
      );

      if (showtimeResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Showtime not found" });
      }

      showtime = showtimeResult.rows[0];

      if (showtime.has_started) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "This showtime has already started",
        });
      }

      const seatResult = await client.query(
        `SELECT id, is_wheelchair
         FROM seats
         WHERE room_id = $1
           AND id = ANY($2::int[])
           AND is_client_reserved = FALSE
         FOR UPDATE`,
        [showtime.room_id, uniqueSeatIds],
      );

      const vipSeatResult = await pool.query(
        `SELECT id
         FROM seats
         WHERE room_id = $1
          AND id = ANY($2::int[])
          AND seat_number = 13
          AND is_client_reserved = FALSE`,
        [showtime.room_id, uniqueSeatIds],
      );

      if (
        seatResult.rows.length !== uniqueSeatIds.length ||
        vipSeatResult.rows.length > 0
      ) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "One or more seats are invalid" });
      }

      const wheelchairSeatIds = seatResult.rows
        .filter((seat) => seat.is_wheelchair)
        .map((seat) => seat.id);
      const regularSeatCount = uniqueSeatIds.length - wheelchairSeatIds.length;
      if (!hasValidTicketCounts(ticketCounts, regularSeatCount)) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          error:
            "Ticket counts must match the number of selected regular seats",
        });
      }
      const ticketTypes = getTicketTypes(
        uniqueSeatIds,
        ticketCounts,
        wheelchairSeatIds,
      );

      const earnedLoyaltyDiscount =
        useLoyaltyDiscount && loyaltyState?.loyalty_discount_status === "none";
      if (
        useLoyaltyDiscount &&
        !canRedeemLoyaltyDiscount(loyaltyState, ticketTypes.length)
      ) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error:
            "Your loyalty discount is unavailable or this booking does not complete the required ten tickets",
        });
      }

      const takenResult = await client.query(
        `SELECT rs.seat_id
         FROM reservation_seats rs
         JOIN reservations r ON r.id = rs.reservation_id
         WHERE r.showtime_id = $1
           AND r.status IN ('pending_payment', 'paid')
           AND (
             r.status = 'paid'
             OR r.expires_at > (NOW() AT TIME ZONE 'Europe/Helsinki')
           )
           AND rs.seat_id = ANY($2::int[])
         FOR UPDATE`,
        [showtimeId, uniqueSeatIds],
      );

      if (takenResult.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "One or more seats are no longer available",
        });
      }

      const ticketPriceCents = Math.round(Number(showtime.ticket_price) * 100);
      totalCents = calculateTicketTotalCents(ticketTypes, ticketPriceCents, {
        loyaltyDiscount: useLoyaltyDiscount,
        guestBulkDiscount: !req.user,
      });

      const reservationResult = await client.query(
        `INSERT INTO reservations (
          user_id, customer_name, customer_email, showtime_id, expires_at,
          total_price, loyalty_discount_applied,
          loyalty_discount_earned_in_reservation
        ) VALUES (
          $1, $2, $3, $4,
          (NOW() AT TIME ZONE 'Europe/Helsinki') + INTERVAL '36 minutes',
          $5, $6, $7
        )
        RETURNING id`,
        [
          req.user?.id ?? null,
          customerName.trim(),
          email,
          showtimeId,
          totalCents / 100,
          useLoyaltyDiscount,
          earnedLoyaltyDiscount,
        ],
      );
      reservationId = reservationResult.rows[0].id;

      await client.query(
        `INSERT INTO reservation_seats (reservation_id, seat_id, ticket_type)
         SELECT $1, seat_id, ticket_type
         FROM UNNEST($2::int[], $3::varchar[]) AS selected(seat_id, ticket_type)`,
        [reservationId, uniqueSeatIds, ticketTypes],
      );
      if (useLoyaltyDiscount) {
        await client.query(
          `UPDATE users
           SET loyalty_discount_status = 'reserved',
               loyalty_discount_reservation_id = $2
           WHERE id = $1`,
          [req.user.id, reservationId],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    let session;
    try {
      session = await stripe.checkout.sessions.create({
        mode: "payment",
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
        customer_email: email,
        line_items: [
          {
            price_data: {
              currency: "eur",
              product_data: { name: `${showtime.title} tickets` },
              unit_amount: totalCents,
            },
            quantity: 1,
          },
        ],
        success_url: `${frontendUrl}/payment-success?reservation_id=${reservationId}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${frontendUrl}/seatingmap/${showtimeId}?payment=cancelled&error=${encodeURIComponent("Payment was cancelled. Please try again.")}`,
        metadata: {
          showtimeId: String(showtimeId),
          reservationId: String(reservationId),
          seatIds: uniqueSeatIds.join(","),
        },
      });
    } catch (error) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "UPDATE reservations SET status = 'cancelled' WHERE id = $1 AND status = 'pending_payment'",
          [reservationId],
        );
        await releaseLoyaltyDiscount(client, reservationId);
        await client.query("COMMIT");
      } catch (releaseError) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Failed to release loyalty discount:", releaseError);
      } finally {
        client.release();
      }
      throw error;
    }

    await pool.query(
      "UPDATE reservations SET stripe_checkout_session_id = $1 WHERE id = $2",
      [session.id, reservationId],
    );
    res.status(201).json({ url: session.url, reservationId });
  } catch (error) {
    console.error(
      "Failed to create Stripe checkout session:",
      error.message || error,
    );
    res.status(500).json({ error: "Failed to create payment session" });
  }
});

async function handleStripeWebhook(req, res) {
  if (!process.env.STRIPE_WEBHOOK_SECRET || !stripe) {
    return res.status(503).send("Stripe webhook is not configured");
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (error) {
    console.error("Webhook signature check failed:", error.message);
    return res.status(400).send("Invalid webhook signature");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const eventResult = await client.query(
      `INSERT INTO processed_stripe_events (event_id)
       VALUES ($1)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [event.id],
    );

    if (eventResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.json({ received: true, duplicate: true });
    }

    const session = event.data.object;
    const reservationId = Number(session.metadata?.reservationId);

    if (
      Number.isInteger(reservationId) &&
      (event.type === "checkout.session.completed" ||
        event.type === "checkout.session.async_payment_succeeded") &&
      (event.type !== "checkout.session.completed" ||
        session.payment_status === "paid")
    ) {
      const completed = await completePaidReservation(
        client,
        reservationId,
        null,
        session.payment_intent || null,
      );
      if (!completed) {
        await client.query(
          "UPDATE reservations SET status = 'expired' WHERE id = $1 AND status = 'pending_payment'",
          [reservationId],
        );
        await releaseLoyaltyDiscount(client, reservationId);
      }
    }

    if (
      Number.isInteger(reservationId) &&
      (event.type === "checkout.session.expired" ||
        event.type === "checkout.session.async_payment_failed")
    ) {
      await client.query(
        `UPDATE reservations
         SET status = CASE
           WHEN $2 = 'checkout.session.expired' THEN 'expired'
           ELSE 'cancelled'
         END
         WHERE id = $1 AND status = 'pending_payment'`,
        [reservationId, event.type],
      );
      await releaseLoyaltyDiscount(client, reservationId);
    }

    await client.query("COMMIT");
    res.json({ received: true });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Failed to process Stripe webhook:", error);
    res.status(500).json({ error: "Failed to process webhook" });
  } finally {
    client.release();
  }
}
//stripe portion ends

app.post("/api/reservations/reserve", requireAuth, async (req, res) => {
  const { showtimeId, seatIds, ticketCounts } = req.body;
  const useLoyaltyDiscount = req.body.useLoyaltyDiscount ?? false;

  if (
    !Number.isInteger(Number(showtimeId)) ||
    !Array.isArray(seatIds) ||
    seatIds.length === 0 ||
    seatIds.some((id) => !Number.isInteger(id)) ||
    !hasValidTicketCounts(ticketCounts) ||
    typeof useLoyaltyDiscount !== "boolean"
  ) {
    return res.status(400).json({ error: "Invalid request body" });
  }

  const uniqueSeatIds = [...new Set(seatIds)];
  if (uniqueSeatIds.length !== seatIds.length) {
    return res.status(400).json({ error: "A seat can be selected only once" });
  }

  if (ticketCounts.normal + ticketCounts.child > 6) {
    return res
      .status(400)
      .json({
        error:
          "Reservations of more than 6 tickets must be paid immediately. For larger reservations, please contact the cinema directly or use the corporate booking system.",
      });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const loyaltyResult = await client.query(
      `SELECT loyalty_progress, loyalty_discount_status
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [req.user.id],
    );
    const loyaltyState = loyaltyResult.rows[0];

    const showtimeResult = await client.query(
      `SELECT s.id AS showtime_id,
              s.ticket_price,
              s.room_id,
              s.start_time,
              s.start_time <= (NOW() AT TIME ZONE 'Europe/Helsinki') AS has_started,
              s.start_time - INTERVAL '2 hours' <=
                (NOW() AT TIME ZONE 'Europe/Helsinki') AS reservation_closed,
              to_char(
                s.start_time - INTERVAL '2 hours',
                'YYYY-MM-DD"T"HH24:MI'
              ) AS reservation_expires_local,
              m.title
       FROM showtimes s
       JOIN movies m ON m.id = s.movie_id
       WHERE s.id = $1
       FOR UPDATE`,
      [showtimeId],
    );

    if (showtimeResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Showtime not found" });
    }

    const showtime = showtimeResult.rows[0];

    if (showtime.has_started) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "This showtime has already started",
      });
    }

    if (showtime.reservation_closed) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "Reservations for this showtime have closed",
      });
    }

    const seatResult = await client.query(
      `SELECT id, is_wheelchair
       FROM seats
       WHERE room_id = $1
         AND id = ANY($2::int[])
         AND is_client_reserved = FALSE
       FOR UPDATE`,
      [showtime.room_id, uniqueSeatIds],
    );

    if (seatResult.rows.length !== uniqueSeatIds.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "One or more seats are invalid",
      });
    }

    const wheelchairSeatIds = seatResult.rows
      .filter((seat) => seat.is_wheelchair)
      .map((seat) => seat.id);
    const regularSeatCount = uniqueSeatIds.length - wheelchairSeatIds.length;
    if (!hasValidTicketCounts(ticketCounts, regularSeatCount)) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        error: "Ticket counts must match the number of selected regular seats",
      });
    }
    const ticketTypes = getTicketTypes(
      uniqueSeatIds,
      ticketCounts,
      wheelchairSeatIds,
    );
    if (
      useLoyaltyDiscount &&
      !canRedeemLoyaltyDiscount(loyaltyState, ticketTypes.length)
    ) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error:
          "Your loyalty discount is unavailable or this booking does not complete the required ten tickets",
      });
    }
    const earnedLoyaltyDiscount =
      useLoyaltyDiscount && loyaltyState?.loyalty_discount_status === "none";

    const takenResult = await client.query(
      `SELECT rs.seat_id
       FROM reservation_seats rs
       JOIN reservations r ON r.id = rs.reservation_id
       WHERE r.showtime_id = $1
         AND r.status IN ('pending_payment', 'paid')
         AND (
           r.status = 'paid'
           OR r.expires_at > (NOW() AT TIME ZONE 'Europe/Helsinki')
         )
         AND rs.seat_id = ANY($2::int[])
       FOR UPDATE`,
      [showtimeId, uniqueSeatIds],
    );

    if (takenResult.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "One or more seats are no longer available",
      });
    }

    const ticketPriceCents = Math.round(Number(showtime.ticket_price) * 100);
    const totalCents = calculateTicketTotalCents(
      ticketTypes,
      ticketPriceCents,
      {
        loyaltyDiscount: useLoyaltyDiscount,
      },
    );

    const reservationResult = await client.query(
      `INSERT INTO reservations (
         user_id,
         customer_name,
         customer_email,
         showtime_id,
         expires_at,
         total_price,
         status,
         loyalty_discount_applied,
         loyalty_discount_earned_in_reservation
       )
      VALUES (
        $1, $2, $3, $4,
        (SELECT start_time - INTERVAL '2 hours'
         FROM showtimes WHERE id = $4),
        $5, 'pending_payment', $6, $7
      )
       RETURNING id`,
      [
        req.user.id,
        req.user.name,
        req.user.email,
        showtimeId,
        totalCents / 100,
        useLoyaltyDiscount,
        earnedLoyaltyDiscount,
      ],
    );

    const reservationId = reservationResult.rows[0].id;

    await client.query(
      `INSERT INTO reservation_seats (reservation_id, seat_id, ticket_type)
       SELECT $1, seat_id, ticket_type
       FROM UNNEST($2::int[], $3::varchar[]) AS selected(seat_id, ticket_type)`,
      [reservationId, uniqueSeatIds, ticketTypes],
    );
    if (useLoyaltyDiscount) {
      await client.query(
        `UPDATE users
         SET loyalty_discount_status = 'reserved',
             loyalty_discount_reservation_id = $2
         WHERE id = $1`,
        [req.user.id, reservationId],
      );
    }
    await client.query("COMMIT");
    return res.status(201).json({
      reservationId,
      expiresAt: showtime.reservation_expires_local,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Failed to reserve seats:", error);
    return res.status(500).json({ error: "Failed to reserve seats" });
  } finally {
    client.release();
  }
});

app.get("/api/reservations/:id/payment-status", async (req, res) => {
  const reservationId = Number(req.params.id);
  const sessionId = req.query.session_id;

  if (!Number.isInteger(reservationId) || typeof sessionId !== "string") {
    return res.status(400).json({ error: "Invalid payment status request" });
  }
  if (!stripe) {
    return res.status(503).json({ error: "Stripe is not configured" });
  }

  try {
    const checkoutSession = await stripe.checkout.sessions.retrieve(sessionId);
    if (Number(checkoutSession.metadata?.reservationId) !== reservationId) {
      return res.status(404).json({ error: "Payment session not found" });
    }

    if (checkoutSession.payment_status === "paid") {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await completePaidReservation(
          client,
          reservationId,
          sessionId,
          checkoutSession.payment_intent || null,
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const { rows } = await pool.query(
      "SELECT status FROM reservations WHERE id = $1",
      [reservationId],
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "Reservation not found" });
    }
    res.json({
      status: rows[0].status,
      paymentStatus: checkoutSession.payment_status,
    });
  } catch (error) {
    if (error.type === "StripeInvalidRequestError") {
      return res.status(404).json({ error: "Payment session not found" });
    }
    console.error("Failed to verify reservation payment:", error);
    res.status(500).json({ error: "Failed to verify payment" });
  }
});

//create a ticket PDF
app.get("/api/reservations/:id/ticket", async (req, res) => {
  const reservationId = Number(req.params.id);
  const sessionId = req.query.session_id;

  if (!Number.isInteger(reservationId) || !sessionId) {
    return res.status(400).json({ error: "Invalid ticket request" });
  }

  if (!stripe) {
    return res.status(503).json({ error: "Stripe is not configured" });
  }

  try {
    const checkoutSession = await stripe.checkout.sessions.retrieve(sessionId);

    if (
      checkoutSession.payment_status === "paid" &&
      Number(checkoutSession.metadata?.reservationId) === reservationId
    ) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await completePaidReservation(
          client,
          reservationId,
          sessionId,
          checkoutSession.payment_intent || null,
        );

        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
  } catch (error) {
    if (error.type === "StripeInvalidRequestError") {
      return res.status(404).json({ error: "Ticket not found" });
    }
    console.error("Failed to verify Stripe checkout session:", error);
    return res.status(500).json({ error: "Failed to verify payment" });
  }

  const reservationResult = await pool.query(
    `SELECT
       r.id,
       r.status,
       r.customer_name,
       r.customer_email,
       r.stripe_checkout_session_id,
       s.start_time,
       m.title
     FROM reservations r
     JOIN showtimes s ON s.id = r.showtime_id
     JOIN movies m ON m.id = s.movie_id
     WHERE r.id = $1`,
    [reservationId],
  );

  if (
    reservationResult.rows.length === 0 ||
    reservationResult.rows[0].status !== "paid"
  ) {
    return res.status(404).json({
      error: "Ticket not ready",
      reservationStatus: reservationResult.rows[0]?.status || null,
    });
  }

  if (reservationResult.rows[0].stripe_checkout_session_id !== sessionId) {
    return res.status(404).json({
      error: "Ticket not found",
      reason: "Session mismatch",
    });
  }

  const reservation = reservationResult.rows[0];

  const seatsResult = await pool.query(
    `SELECT st.row_number, st.seat_number, st.is_wheelchair
     FROM reservation_seats rs
     JOIN seats st ON st.id = rs.seat_id
     WHERE rs.reservation_id = $1
     ORDER BY st.row_number, st.seat_number`,
    [reservationId],
  );

  const seats = seatsResult.rows
    .map((seat) =>
      seat.is_wheelchair
        ? "Wheelchair"
        : `Row ${seat.row_number}, Seat ${seat.seat_number}`,
    )
    .join(", ");

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="ticket-${reservationId}.pdf"`,
  );

  const pdf = new PDFDocument();
  pdf.pipe(res);

  pdf.fontSize(24).text("RIO Cinemas", { align: "center" });
  pdf.moveDown();
  pdf.fontSize(16).text(reservation.title);
  pdf.fontSize(12).text(`Showtime: ${reservation.start_time}`);
  pdf.text(`Seats: ${seats}`);
  pdf.text(`Reservation: #${reservationId}`);
  pdf.moveDown();
  pdf.text("Please present this ticket when entering.");

  pdf.end();
});

app.get("/api/getRoomCapacity", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT capacity FROM rooms WHERE id = ${req}`,
    );
    res.status(200).json({ result });
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

app.post("/api/company-bookings", async (req, res) => {
  const {
    company_name,
    contact_name,
    contact_email,
    city,
    preferred_date,
    guest_count,
    additional_requests,
  } = req.body ?? {};

  if (
    typeof company_name !== "string" ||
    !company_name.trim() ||
    company_name.length > 150 ||
    typeof contact_name !== "string" ||
    !contact_name.trim() ||
    contact_name.length > 100 ||
    typeof contact_email !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact_email) ||
    contact_email.length > 255 ||
    !["Oulu", "Tampere"].includes(city) ||
    typeof preferred_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(preferred_date) ||
    !Number.isInteger(Number(guest_count)) ||
    Number(guest_count) < 1 ||
    Number(guest_count) > 200 ||
    (additional_requests != null &&
      (typeof additional_requests !== "string" ||
        additional_requests.length > 5000))
  ) {
    return res.status(400).json({
      error: "Please provide valid booking details.",
    });
  }

  const date = new Date(`${preferred_date}T00:00:00Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== preferred_date
  ) {
    return res.status(400).json({
      error: "Invalid preferred date.",
    });
  }

  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Europe/Helsinki",
  });

  if (preferred_date < today) {
    return res.status(400).json({
      error: "Preferred date cannot be in the past.",
    });
  }

  try {
    const result = await pool.query(
      `INSERT INTO company_booking_requests
       (company_name, contact_name, contact_email, city,
        preferred_date, guest_count, additional_requests)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, status`,
      [
        company_name.trim(),
        contact_name.trim(),
        contact_email.trim(),
        city,
        preferred_date,
        Number(guest_count),
        additional_requests?.trim() || null,
      ],
    );

    res.status(201).json({
      message: "Booking request submitted successfully.",
      booking: result.rows[0],
    });
  } catch (error) {
    console.error("Company booking error:", error);
    res.status(500).json({
      error: "Failed to submit booking request.",
    });
  }
});

app.use((error, _req, res, next) => {
  console.error(error);
  res.status(500).json({ error: "internal server error" });
});

// Make sure the front page columns exist before taking requests
await ensureFeaturedColumns(pool);
await ensureLoyaltyColumns(pool);

app.listen(port, "0.0.0.0", () => {
  console.log(`Backend listening on port ${port}`);
});
