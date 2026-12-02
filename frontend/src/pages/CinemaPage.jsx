import { useEffect, useState } from "react";
import { Link } from "react-router";
import "./CinemaPage.css";

export default function CinemaPage({ city }) {
  const [showtimes, setShowtimes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadShowtimes() {
      setLoading(true);
      setError("");

      try {
        const response = await fetch(
          `/api/showtimes?city=${encodeURIComponent(city)}`,
        );

        if (!response.ok) {
          throw new Error("Failed to load showtimes");
        }

        const data = await response.json();

        setShowtimes(
          data.filter(
            (showtime) => new Date(showtime.start_local) > new Date(),
          ),
        );
      } catch (err) {
        console.error(err);
        setError("Näytösten lataaminen epäonnistui.");
      } finally {
        setLoading(false);
      }
    }

    loadShowtimes();
  }, [city]);

  const dates = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + index);
    return date;
  });

  const [selectedDate, setSelectedDate] = useState("all");
  const visibleShowtimes =
    selectedDate === "all"
      ? showtimes
      : showtimes.filter(
          (showtime) =>
            new Date(showtime.start_local).toDateString() === selectedDate,
        );

  return (
    <main className="cinema-page">
      <h1>Ohjelmisto – Cinema RIO {city}</h1>
      <h2>Tulevat näytökset</h2>

      <button
        type="button"
        className={`btn cinema-all-screenings ${
          selectedDate === "all" ? "btn-danger" : "btn-outline-light"
        }`}
        aria-pressed={selectedDate === "all"}
        onClick={() => setSelectedDate("all")}
      >
        Kaikki näytökset
      </button>

      <div className="cinema-dates">
        {dates.map((date) => (
          <button
            key={date.toDateString()}
            type="button"
            className={
              selectedDate === date.toDateString()
                ? "cinema-date active"
                : "cinema-date"
            }
            onClick={() => setSelectedDate(date.toDateString())}
          >
            {date.toLocaleDateString("fi-FI", {
              weekday: "short",
              day: "numeric",
              month: "numeric",
            })}
          </button>
        ))}
      </div>

      {loading && <p>Ladataan näytöksiä...</p>}
      {error && <p>{error}</p>}

      {!loading && !error && visibleShowtimes.length === 0 && (
        <p className="cinema-empty">
          {selectedDate === "all"
            ? "Ei tulevia näytöksiä."
            : "Ei näytöksiä valittuna päivänä."}
        </p>
      )}

      <div className="row row-cols-1 g-4 cinema-showtimes">
        {visibleShowtimes.map((showtime) => {
          const start = new Date(showtime.start_local);

          return (
            <div className="col" key={showtime.id}>
              <div className="card h-100 cinema-showtime-card">
                {showtime.image_url ? (
                  <Link
                    to={`/movies/${showtime.movie_id}`}
                    className="cinema-showtime-poster-link"
                    aria-label={`View ${showtime.title} details`}
                  >
                    <img
                      src={showtime.image_url}
                      alt={showtime.title}
                      className="cinema-showtime-image"
                    />
                  </Link>
                ) : (
                  <Link
                    to={`/movies/${showtime.movie_id}`}
                    className="cinema-showtime-image cinema-showtime-image-placeholder text-decoration-none"
                    aria-label={`View ${showtime.title} details`}
                  >
                    Kuvaa ei saatavilla
                  </Link>
                )}
                <div className="card-body cinema-showtime-body">
                  <div className="cinema-showtime-heading">
                    <h3 className="cinema-showtime-title">
                      <Link
                        to={`/movies/${showtime.movie_id}`}
                        className="cinema-showtime-title-link"
                      >
                        {showtime.title}
                      </Link>
                    </h3>
                    {showtime.age_rating && (
                      <span className="cinema-showtime-rating">
                        Ikäraja {showtime.age_rating}
                      </span>
                    )}
                  </div>

                  <div className="cinema-showtime-highlights">
                    <div className="cinema-showtime-time-block">
                      <time
                        dateTime={showtime.start_local}
                        className="cinema-showtime-time"
                      >
                        {start.toLocaleTimeString("fi-FI", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                      <span className="cinema-showtime-date-separator">·</span>
                      <span className="cinema-showtime-date">
                        {start.toLocaleDateString("en", {
                          weekday: "long",
                          day: "numeric",
                          month: "long",
                        })}
                      </span>
                    </div>
                    <div className="cinema-showtime-price-block">
                      <span className="cinema-showtime-price">
                        {Number(showtime.ticket_price).toLocaleString("fi-FI", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                        <span className="cinema-showtime-currency">€</span>
                      </span>
                      <span className="cinema-showtime-price-caption">
                        per ticket
                      </span>
                    </div>
                  </div>

                  <div className="cinema-showtime-footer">
                    <div className="cinema-showtime-meta">
                      <span>Sali {showtime.room_number}</span>
                      <span>{showtime.available_seats} seats available</span>
                      {showtime.duration_minutes && (
                        <span>{showtime.duration_minutes} min</span>
                      )}
                      {showtime.theatre_name && (
                        <span>{showtime.theatre_name}</span>
                      )}
                    </div>
                    <Link
                      to={`/seatingmap/${showtime.id}`}
                      className="btn btn-danger cinema-showtime-button"
                    >
                      Get tickets
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}
