
import { useEffect, useState } from "react";
import { NavLink } from "react-router";
import { useAuth } from "../context/AuthContext.jsx";
import "./navbar.css";

export default function Navbar() {
  const { user, logout } = useAuth();

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [movies, setMovies] = useState([]);
  const [moviesError, setMoviesError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadMovies() {
      try {
        const response = await fetch("/api/movies", {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("Failed to load movies");
        }

        const data = await response.json();

        setMovies(data);
        setMoviesError(false);
      } catch (error) {
        if (error.name !== "AbortError") {
          setMoviesError(true);
        }
      }
    }

    loadMovies();

    return () => controller.abort();
  }, []);

  const pages = [
    {
      title: "Home",
      path: "/",
      keywords: "home homepage frontpage movies cinema",
    },
    {
      title: "Oulu",
      path: "/oulu",
      keywords: "oulu cinema theater showtimes screenings",
    },
    {
      title: "Tampere",
      path: "/tampere",
      keywords: "tampere cinema theater showtimes screenings",
    },
    {
      title: "Corporate Bookings",
      path: "/",
      keywords:
        "company corporate bookings private screening business events",
    },
    ...(user
      ? [
          {
            title: "Profile",
            path: "/profile",
            keywords: "profile account personal information settings",
          },
        ]
      : [
          {
            title: "Login",
            path: "/login",
            keywords: "login sign in account",
          },
          {
            title: "Register",
            path: "/register",
            keywords: "register sign up create account new account",
          },
        ]),
    ...(user?.role === "owner"
      ? [
          {
            title: "Dashboard",
            path: "/owner",
            keywords: "dashboard admin owner management",
          },
          {
            title: "Corporate Booking Management",
            path: "/owner/corporate-bookings",
            keywords:
              "admin company requests corporate booking management",
          },
        ]
      : []),
    ...(user?.role === "employee"
      ? [
          {
            title: "Dashboard",
            path: "/employee",
            keywords: "dashboard employee staff management",
          },
        ]
      : []),
  ];

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchingPages = normalizedQuery
    ? pages.filter((page) =>
        `${page.title} ${page.keywords}`
          .toLowerCase()
          .includes(normalizedQuery)
      )
    : [];

  const matchingMovies = normalizedQuery
    ? movies
        .filter((movie) => {
          const searchableText = [
            movie.title,
            movie.description,
            JSON.stringify(movie.genres || []),
          ]
            .join(" ")
            .toLowerCase();

          return searchableText.includes(normalizedQuery);
        })
        .sort((a, b) => {
          function relevance(movie) {
            const title = movie.title.toLowerCase();

            if (title === normalizedQuery) return 0;
            if (title.startsWith(normalizedQuery)) return 1;
            if (title.includes(normalizedQuery)) return 2;

            return 3;
          }

          return relevance(a) - relevance(b);
        })
        .slice(0, 8)
    : [];

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
  }

  return (
    <header className="rio-header">
      <div className="rio-logo">
        Rio
        <span>Cinema</span>
      </div>

      <nav className="rio-nav">
        <NavLink to="/" end>
          Home
        </NavLink>

        <NavLink to="/oulu">
          Oulu
        </NavLink>

        <NavLink to="/tampere">
          Tampere
        </NavLink>

        {user?.role === "owner" && (
          <NavLink to="/owner">
            Dashboard
          </NavLink>
        )}

        {user?.role === "employee" && (
          <NavLink to="/employee">
            Dashboard
          </NavLink>
        )}
      </nav>

      <div className="rio-nav-icons">
        <button
          type="button"
          className="rio-search-button"
          aria-label={searchOpen ? "Close search" : "Open search"}
          aria-expanded={searchOpen}
          onClick={() => setSearchOpen(!searchOpen)}
        >
          {searchOpen ? "✕" : "⌕"}
        </button>

        {searchOpen && (
          <div className="rio-search-panel">
            <input
              type="search"
              placeholder="Search movies and pages..."
              aria-label="Search movies and pages"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

            {normalizedQuery && matchingPages.length > 0 && (
              <div className="rio-search-results">
                <p>Pages</p>

                {matchingPages.map((page) => (
                  <NavLink
                    key={page.title}
                    to={page.path}
                    onClick={closeSearch}
                  >
                    {page.title}
                  </NavLink>
                ))}
              </div>
            )}

            {normalizedQuery && (
              <div className="rio-search-results">
                {matchingMovies.length > 0 && <p>Movies</p>}

                {moviesError ? (
                  <p>Could not load movies.</p>
                ) : (
                  matchingMovies.map((movie) => (
                    <NavLink
                      key={movie.id}
                      to={`/movies/${movie.id}`}
                      className="rio-search-movie"
                      onClick={closeSearch}
                    >
                      {movie.image_url && (
                        <img
                          src={movie.image_url}
                          alt=""
                          className="rio-search-poster"
                          loading="lazy"
                        />
                      )}

                      <span>{movie.title}</span>
                    </NavLink>
                  ))
                )}
              </div>
            )}

            {normalizedQuery &&
              !moviesError &&
              matchingPages.length === 0 &&
              matchingMovies.length === 0 && (
                <p className="rio-search-empty">
                  No results found.
                </p>
              )}
          </div>
        )}

        {user ? (
          <>
            <NavLink
              to="/profile"
              className="rio-user-name"
            >
              {user.name}
            </NavLink>

            <button
              type="button"
              className="rio-logout"
              onClick={logout}
            >
              Log Out
            </button>
          </>
        ) : (
          <NavLink
            to="/login"
            aria-label="Login"
            className="rio-account-link"
          >
            ◉
          </NavLink>
        )}
      </div>
    </header>
  );
}
