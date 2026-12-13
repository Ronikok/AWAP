import { Router } from "express";
import { registerShowtimeRoutes } from "./showtimes.js";

// Owner-only content management: which movies are on the front page and
// the showtimes. Mounted at /api/admin (next to admin.js).
//
// Showtimes are stored as TIMESTAMP (no time zone), i.e. "wall clock" time at
// the theatre. To avoid the server/browser time zone shifting them, the API
// sends and receives them as plain strings: "YYYY-MM-DDTHH:MM".

const MAX_FEATURED = 20;

// Adds the front page columns to an existing database the first time the
// backend starts after this feature is deployed (init.sql only runs on a fresh
// database, so Rahti would otherwise need a manual ALTER TABLE). Safe to run on
// every start: it does nothing once the columns exist.
// Existing movies start out featured, so the homepage looks the same until the
// owner changes it.
export async function ensureFeaturedColumns(pool) {
  const client = await pool.connect();
  try {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'movies' AND column_name = 'featured'`,
    );
    if (rows.length > 0) return;

    await client.query("BEGIN");
    await client.query(
      `ALTER TABLE movies
         ADD COLUMN featured BOOLEAN NOT NULL DEFAULT FALSE,
         ADD COLUMN featured_position INTEGER`,
    );
    await client.query(
      `UPDATE movies m
       SET featured = TRUE, featured_position = o.pos
       FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY title) AS pos FROM movies) o
       WHERE m.id = o.id`,
    );
    await client.query("COMMIT");
    console.log("Added featured columns to movies");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Failed to add featured columns to movies:", error);
  } finally {
    client.release();
  }
}

export function createOwnerRouter(pool, requireAuth, requireRole) {
  const router = Router();

  router.use(requireAuth, requireRole("owner"));


  // ---------- Corporate booking requests ----------

  router.get("/company-bookings", async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT
           id,
           company_name,
           contact_name,
           contact_email,
           city,
           preferred_date,
           guest_count,
           additional_requests,
           status,
           created_at
         FROM company_booking_requests
         ORDER BY created_at DESC, id DESC`
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Failed to fetch corporate bookings:", error);
      res.status(500).json({
        error: "Failed to fetch corporate booking requests.",
      });
    }
  });


  // Update a corporate booking request's status
  router.patch("/company-bookings/:id/status", async (req, res) => {
    const id = Number(req.params.id);
    const { status } = req.body ?? {};

    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        error: "Invalid booking request ID.",
      });
    }

    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({
        error: "Status must be approved or rejected.",
      });
    }

    try {
      const result = await pool.query(
        `UPDATE company_booking_requests
         SET status = $1
         WHERE id = $2
         RETURNING id, status`,
        [status, id]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: "Booking request not found.",
        });
      }

      res.json(result.rows[0]);
    } catch (error) {
      console.error("Failed to update corporate booking:", error);
      res.status(500).json({
        error: "Failed to update booking request.",
      });
    }
  });


  // Delete a corporate booking request
  router.delete("/company-bookings/:id", async (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        error: "Invalid booking request ID.",
      });
    }

    try {
      const result = await pool.query(
        `DELETE FROM company_booking_requests
         WHERE id = $1
         RETURNING id`,
        [id]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: "Booking request not found.",
        });
      }

      res.json({
        message: "Booking request deleted successfully.",
        id: result.rows[0].id,
      });
    } catch (error) {
      console.error("Failed to delete corporate booking:", error);
      res.status(500).json({
        error: "Failed to delete booking request.",
      });
    }
  });

  // ---------- Front page movies ----------

  // Every movie, with whether it's on the front page and where
  router.get("/movies", async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, image_url, duration_minutes, featured, featured_position
       FROM movies
       ORDER BY title ASC`,
    );
    res.json(rows);
  });

  // Replaces the front page line-up. Body: { movieIds: [3, 1, 7] }
  // The order of the array is the order shown in the carousel.
  router.put("/featured", async (req, res) => {
    const ids = req.body?.movieIds;
    if (
      !Array.isArray(ids) ||
      !ids.every((id) => Number.isInteger(id)) ||
      new Set(ids).size !== ids.length
    ) {
      return res
        .status(400)
        .json({ error: "movieIds must be a list of unique movie IDs" });
    }
    if (ids.length > MAX_FEATURED) {
      return res
        .status(400)
        .json({ error: `At most ${MAX_FEATURED} movies can be on the front page` });
    }

    const found = await pool.query(
      "SELECT COUNT(*)::int AS n FROM movies WHERE id = ANY($1::int[])",
      [ids],
    );
    if (found.rows[0].n !== ids.length) {
      return res.status(400).json({ error: "Some movies do not exist" });
    }

    // One statement, so the line-up is never half-updated
    await pool.query(
      `UPDATE movies
       SET featured = (id = ANY($1::int[])),
           featured_position = array_position($1::int[], id)`,
      [ids],
    );
    res.json({ ok: true, movieIds: ids });
  });

  // Permanently delete a movie from the catalogue.
// Movies with showtimes cannot be deleted.
router.delete("/movies/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Invalid movie ID." });
  }

  try {
    const showtimes = await pool.query(
      "SELECT COUNT(*)::int AS count FROM showtimes WHERE movie_id = $1",
      [id]
    );

    if (showtimes.rows[0].count > 0) {
      return res.status(409).json({
        error: "Cannot delete this movie because it has scheduled showtimes.",
      });
    }

    const result = await pool.query(
      "DELETE FROM movies WHERE id = $1 RETURNING id",
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Movie not found." });
    }

    res.json({ message: "Movie permanently deleted." });
  } catch (error) {
    console.error("Failed to delete movie:", error);

    res.status(error.code === "23503" ? 409 : 500).json({
      error:
        error.code === "23503"
          ? "Cannot delete this movie because related records exist."
          : "Failed to delete movie.",
    });
  }
});

  // ---------- Showtimes (shared with the employee panel) ----------
  registerShowtimeRoutes(router, pool);

  return router;
}
