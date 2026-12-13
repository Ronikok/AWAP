import { useEffect, useMemo, useState } from "react";
import {
  fetchOwnerMovies,
  saveFeaturedMovies,
  deleteOwnerMovie,
} from "../../api";

// Lets the owner pick which movies are in the front page carousel and in
// what order. Nothing changes on the public site until "Save homepage" is pressed.
export default function FeaturedMoviesEditor() {
  const [movies, setMovies] = useState([]);
  const [featuredIds, setFeaturedIds] = useState([]); // ordered, as shown in carousel
  const [savedIds, setSavedIds] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetchOwnerMovies()
      .then((data) => {
        const ordered = data
          .filter((m) => m.featured)
          .sort((a, b) => a.featured_position - b.featured_position)
          .map((m) => m.id);
        setMovies(data);
        setFeaturedIds(ordered);
        setSavedIds(ordered);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const moviesById = useMemo(
    () => new Map(movies.map((m) => [m.id, m])),
    [movies],
  );

  const dirty = featuredIds.join(",") !== savedIds.join(",");

  const available = movies.filter(
    (m) =>
      !featuredIds.includes(m.id) &&
      m.title.toLowerCase().includes(search.trim().toLowerCase()),
  );

  function change(next) {
    setFeaturedIds(next);
    setMessage("");
  }

  function add(id) {
    change([...featuredIds, id]);
  }

  function remove(id) {
    change(featuredIds.filter((x) => x !== id));
  }

  function move(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= featuredIds.length) return;
    const next = [...featuredIds];
    [next[index], next[target]] = [next[target], next[index]];
    change(next);
  }

    const [deletingId, setDeletingId] = useState(null);

  async function handleDelete(movie) {
    if (dirty || deletingId !== null) {
      if (dirty) {
        setError("Save your homepage changes before deleting a movie.");
      }
      return;
    }

    const confirmed = window.confirm(
      `Permanently delete "${movie.title}" from Rio Cinema?\n\n` +
      "This removes the movie from the catalogue and search. " +
      "This action cannot be undone."
    );

    if (!confirmed) return;

    setDeletingId(movie.id);
    setError("");
    setMessage("");

    try {
      await deleteOwnerMovie(movie.id);
      setMovies((current) => current.filter((m) => m.id !== movie.id));
      setMessage(`"${movie.title}" was permanently deleted.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingId(null);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await saveFeaturedMovies(featuredIds);
      setSavedIds(featuredIds);
      setMessage("Homepage updated.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p>Loading movies...</p>;

  return (
  <section>
    {error && (
      <p className="owner-error" role="alert">
        {error}
      </p>
    )}

    <p className="owner-hint">
        Choose the movies shown in the homepage carousel. The order is the
        same as on the homepage.
      </p>

      <div className="owner-columns">
        <div className="owner-panel">
          <h2>On homepage ({featuredIds.length})</h2>

          {featuredIds.length === 0 && (
            <p className="owner-empty">
              No movies selected. The homepage carousel is empty.
            </p>
          )}

          <ol className="owner-list">
            {featuredIds.map((id, index) => {
              const movie = moviesById.get(id);
              if (!movie) return null;
              return (
                <li key={id} className="owner-row">
                  <MovieThumb movie={movie} />
                  <span className="owner-row-title">{movie.title}</span>
                  <div className="owner-row-actions">
                    <button
                      type="button"
                      onClick={() => move(index, -1)}
                      disabled={index === 0}
                      aria-label={`Move ${movie.title} up`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => move(index, 1)}
                      disabled={index === featuredIds.length - 1}
                      aria-label={`Move ${movie.title} down`}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="owner-danger"
                      onClick={() => remove(id)}
                      aria-label={`Remove ${movie.title} from homepage`}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="owner-panel">
          <h2>Other movies</h2>
          <input
            type="search"
            className="owner-search"
            placeholder="Search for a movie..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search for a movie"
          />

          {available.length === 0 && (
            <p className="owner-empty">No movies to add.</p>
          )}

          <ul className="owner-list">
            {available.map((movie) => (
              <li key={movie.id} className="owner-row">
                <MovieThumb movie={movie} />
                <span className="owner-row-title">{movie.title}</span>
                <div className="owner-row-actions">
                  <button type="button" onClick={() => add(movie.id)}>
                    Add
                  </button>

                  <button
                    type="button"
                    className="owner-danger"
                    disabled={deletingId !== null}
                    onClick={() => handleDelete(movie)}
                  >
                    {deletingId === movie.id ? "Deleting..." : "Delete"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="owner-savebar">
        <button
          type="button"
          className="owner-primary"
          onClick={handleSave}
          disabled={!dirty || saving}
        >
          {saving ? "Saving..." : "Save homepage"}
        </button>
        {dirty && !saving && (
          <span className="owner-unsaved">Unsaved changes</span>
        )}
        {message && <span className="owner-success">{message}</span>}
        {error && <span className="owner-error">{error}</span>}
      </div>
    </section>
  );
}

function MovieThumb({ movie }) {
  return movie.image_url ? (
    <img className="owner-thumb" src={movie.image_url} alt="" />
  ) : (
    <div className="owner-thumb owner-thumb-empty" aria-hidden="true" />
  );
}
