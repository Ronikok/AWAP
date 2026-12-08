import { useState, useEffect } from "react";
import { Link, useParams } from "react-router";
import { fetchMovieById, fetchMovieShowtimes } from "../api";
import MediaCarousel from "../components/MediaCarousel.jsx";
import "../assets/moviePage.css";

function getTrailerEmbedUrl(trailerUrl) {
  if (typeof trailerUrl !== "string") return null;

  const trailerValue = trailerUrl.trim();
  if (/^[A-Za-z0-9_-]{6,}$/.test(trailerValue)) {
    return `https://www.youtube.com/embed/${encodeURIComponent(trailerValue)}`;
  }

  try {
    const url = new URL(trailerValue);
    const host = url.hostname.toLowerCase();
    if (host === "youtu.be") {
      const key = url.pathname.slice(1);
      return key
        ? `https://www.youtube.com/embed/${encodeURIComponent(key)}`
        : null;
    }
    if (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    ) {
      const key =
        url.searchParams.get("v") ||
        (url.pathname.startsWith("/embed/")
          ? url.pathname.split("/").pop()
          : null);
      return key
        ? `https://www.youtube.com/embed/${encodeURIComponent(key)}`
        : null;
    }
    if (host === "vimeo.com" || host === "www.vimeo.com") {
      const key = url.pathname.split("/").filter(Boolean).pop();
      return key && /^\d+$/.test(key)
        ? `https://player.vimeo.com/video/${key}`
        : null;
    }
    if (host === "dailymotion.com" || host === "www.dailymotion.com") {
      const match = url.pathname.match(/^\/video\/([A-Za-z0-9]+)/);
      return match
        ? `https://www.dailymotion.com/embed/video/${match[1]}`
        : null;
    }
  } catch {
    return null;
  }

  return null;
}

function formatRuntime(durationMinutes) {
  const minutes = Number(durationMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours && remainingMinutes) return `${hours} h ${remainingMinutes} min`;
  if (hours) return `${hours} h`;
  return `${remainingMinutes} min`;
}

function formatPremiereDate(date) {
  if (!date) return null;
  const dateOnly = String(date).match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (!dateOnly) return null;

  const parsedDate = new Date(`${dateOnly}T00:00:00`);
  return Number.isNaN(parsedDate.getTime())
    ? null
    : parsedDate.toLocaleDateString("en-EN", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
}

export default function MoviePage() {
  const { id } = useParams();
  const [movieDetails, setMovieDetails] = useState(null);
  const [movieError, setMovieError] = useState(null);
  const [showtimes, setShowtimes] = useState([]);
  const [showtimesLoading, setShowtimesLoading] = useState(true);
  const [showtimesError, setShowtimesError] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadMoviePage() {
      setMovieError(null);
      setShowtimesError(null);
      setShowtimesLoading(true);
      const [movieResult, showtimesResult] = await Promise.allSettled([
        fetchMovieById(id),
        fetchMovieShowtimes(id),
      ]);
      if (!active) return;

      if (movieResult.status === "fulfilled") {
        setMovieDetails(movieResult.value);
      } else {
        console.error("Failed to load movie details:", movieResult.reason);
        setMovieError(movieResult.reason.message);
      }

      if (showtimesResult.status === "fulfilled") {
        setShowtimes(
          showtimesResult.value.filter(
            (showtime) => new Date(showtime.start_local) > new Date(),
          ),
        );
      } else {
        console.error(
          "Failed to load movie screenings:",
          showtimesResult.reason,
        );
        setShowtimesError(showtimesResult.reason.message);
      }
      setShowtimesLoading(false);
    }

    loadMoviePage();

    return () => {
      active = false;
    };
  }, [id]);

  const trailerEmbedUrl = getTrailerEmbedUrl(movieDetails?.trailer_url);
  const runtime = formatRuntime(movieDetails?.duration_minutes);
  const premiereDate = formatPremiereDate(movieDetails?.premiere_date);
  const mediaItems = [
    ...(trailerEmbedUrl
      ? [
          {
            type: "video",
            src: trailerEmbedUrl,
            title: `${movieDetails?.title || "Movie"} trailer`,
            thumbnail: movieDetails?.image_url,
          },
        ]
      : []),
    ...(movieDetails?.image_url
      ? [
          {
            type: "image",
            src: movieDetails.image_url,
            title: `${movieDetails.title || "Movie"} poster`,
          },
        ]
      : []),
    ...(Array.isArray(movieDetails?.image_urls) ? movieDetails.image_urls : [])
      .filter(
        (imageUrl) =>
          typeof imageUrl === "string" &&
          imageUrl &&
          imageUrl !== movieDetails?.image_url,
      )
      .map((imageUrl, index) => ({
        type: "image",
        src: imageUrl,
        title: `${movieDetails?.title || "Movie"} image ${index + 1}`,
      })),
  ];

  return (
    <main className="movie-page">
      {movieError && <p className="movie-page-error">{movieError}</p>}

      <section className="movie-page-hero d-flex flex-column align-items-center gap-4">
        <div className="movie-page-heading w-100 text-center">
          <p className="movie-page-eyebrow">Cinema RIO · Movie guide</p>
          <h1>{movieDetails?.title || "Loading movie…"}</h1>
          <div className="movie-page-facts d-flex justify-content-center flex-wrap gap-2 mt-3">
            {runtime && <span>{runtime}</span>}
            {movieDetails?.age_rating && (
              <span className="movie-page-rating">
                Age rating {movieDetails.age_rating}
              </span>
            )}
          </div>
        </div>
        <MediaCarousel key={id} mediaItems={mediaItems} />
        {movieDetails?.trailer_url && !trailerEmbedUrl && (
          <a
            className="movie-page-trailer-link"
            href={movieDetails.trailer_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Watch trailer
          </a>
        )}
      </section>

      <section className="movie-page-info" aria-labelledby="movie-info-title">
        <div className="movie-page-section-heading">
          <h2 id="movie-info-title">About the movie</h2>
        </div>
        <div className="movie-page-description">
          {movieDetails?.description ? (
            <p className="mb-0">{movieDetails.description}</p>
          ) : (
            <p className="movie-page-muted mb-0">
              No description is available for this movie.
            </p>
          )}
          <div className="movie-page-info-facts">
            {runtime && (
              <div className="d-grid gap-1">
                <span>Runtime</span>
                <strong>{runtime}</strong>
              </div>
            )}
            {movieDetails?.age_rating && (
              <div className="d-grid gap-1">
                <span>Age rating</span>
                <strong>{movieDetails.age_rating}</strong>
              </div>
            )}
            <div className="d-grid gap-1">
              <span>Finnish premiere</span>
              {premiereDate ? (
                <strong>{premiereDate}</strong>
              ) : (
                movieDetails && <strong>Not listed</strong>
              )}
            </div>
            {movieDetails?.genres?.length > 0 && (
              <div className="d-grid gap-1">
                <span>Genre</span>
                <strong>{movieDetails.genres.join(", ")}</strong>
              </div>
            )}
            {movieDetails?.director && (
              <div className="d-grid gap-1">
                <span>Directed by</span>
                <strong>{movieDetails.director}</strong>
              </div>
            )}
            {movieDetails?.main_cast?.length > 0 && (
              <div className="movie-page-cast d-grid gap-1">
                <span>Main cast</span>
                <strong>{movieDetails.main_cast.join(" · ")}</strong>
              </div>
            )}
          </div>
        </div>
      </section>

      <section
        className="movie-page-screenings"
        aria-labelledby="movie-screenings-title"
      >
        <div className="movie-page-section-heading">
          <p className="movie-page-eyebrow">Plan your visit</p>
          <h2 id="movie-screenings-title">Upcoming screenings</h2>
        </div>

        {showtimesLoading && (
          <p className="movie-page-muted" role="status">
            Loading upcoming screenings…
          </p>
        )}
        {showtimesError && (
          <p className="movie-page-error">
            Could not load screenings: {showtimesError}
          </p>
        )}
        {!showtimesLoading && !showtimesError && showtimes.length === 0 && (
          <p className="movie-page-empty">
            There are no upcoming screenings scheduled right now.
          </p>
        )}
        <div className="movie-page-screening-list d-grid gap-3">
          {showtimes.map((showtime) => {
            const start = new Date(showtime.start_local);
            return (
              <article
                className="movie-page-screening d-grid align-items-center gap-4"
                key={showtime.id}
              >
                <div className="movie-page-screening-date">
                  <span>
                    {start.toLocaleDateString("en", { weekday: "short" })}
                  </span>
                  <strong>
                    {start.toLocaleDateString("en", { day: "numeric" })}
                  </strong>
                  <span>
                    {start.toLocaleDateString("en", { month: "short" })}
                  </span>
                </div>
                <div className="movie-page-screening-details d-grid gap-1">
                  <strong>
                    {start.toLocaleTimeString("fi-FI", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </strong>
                  <span>
                    {showtime.theatre_name}
                    {showtime.city ? ` · ${showtime.city}` : ""}
                  </span>
                  <span>
                    Room {showtime.room_number} · {showtime.available_seats}{" "}
                    seats available
                  </span>
                  {showtime.first_screening && (
                    <span className="movie-page-opening-night">
                      Opening night
                    </span>
                  )}
                </div>
                <div className="movie-page-screening-action d-flex align-items-center gap-3">
                  <strong>
                    {Number(showtime.ticket_price).toLocaleString("fi-FI", {
                      style: "currency",
                      currency: "EUR",
                    })}
                  </strong>
                  <Link
                    className="btn movie-page-book-button"
                    to={`/seatingmap/${showtime.id}`}
                  >
                    Select seats
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
