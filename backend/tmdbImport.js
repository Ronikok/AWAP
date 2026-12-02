// Imports popular movies from TMDB into PostgreSQL
function selectPremiereDate(releaseResults, fallbackReleaseDate) {
  const allReleases = (releaseResults || []).flatMap((region) =>
    (region.release_dates || []).map((release) => ({
      ...release,
      country: region.iso_3166_1,
    })),
  );
  const finnishReleases = allReleases.filter(
    (release) => release.country === "FI",
  );

  const earliestDate = (releases) =>
    releases
      .filter(
        (release) =>
          typeof release.release_date === "string" &&
          /^\d{4}-\d{2}-\d{2}/.test(release.release_date),
      )
      .sort((a, b) => a.release_date.localeCompare(b.release_date))[0]
      ?.release_date.slice(0, 10) || null;

  return (
    earliestDate(finnishReleases.filter((release) => release.type === 1)) ||
    earliestDate(finnishReleases.filter((release) => release.type === 3)) ||
    earliestDate(finnishReleases) ||
    earliestDate(allReleases.filter((release) => release.type === 1)) ||
    earliestDate(allReleases.filter((release) => release.type === 3)) ||
    earliestDate(allReleases) ||
    (typeof fallbackReleaseDate === "string" &&
    /^\d{4}-\d{2}-\d{2}/.test(fallbackReleaseDate)
      ? fallbackReleaseDate.slice(0, 10)
      : null)
  );
}

async function getFinnishReleaseInfo(movieId, token, fallbackReleaseDate) {
  const response = await fetch(
    `https://api.themoviedb.org/3/movie/${movieId}/release_dates`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        accept: "application/json",
      },
    },
  );

  if (!response.ok) {
    throw new Error(
      `Failed to fetch release dates for movie ${movieId}: ${response.status}`,
    );
  }

  const data = await response.json();
  const finnishRelease = data.results.find(
    (release) => release.iso_3166_1 === "FI",
  );

  const finnishReleaseDates = finnishRelease?.release_dates || [];
  const certification = finnishReleaseDates.find(
    (releaseDate) =>
      typeof releaseDate.certification === "string" &&
      releaseDate.certification.trim(),
  )?.certification;
  const premiereDate = selectPremiereDate(data.results, fallbackReleaseDate);

  return {
    ageRating: certification?.trim() || null,
    premiereDate: premiereDate ? premiereDate.slice(0, 10) : null,
  };
}

async function fetchTrailerUrl(movieId, token, originalLanguage) {
  const videoLanguages = [
    "en",
    ...(typeof originalLanguage === "string" ? [originalLanguage] : []),
    "null",
  ];
  const params = new URLSearchParams({
    language: "en-US",
    include_video_language: [...new Set(videoLanguages)].join(","),
  });
  const response = await fetch(
    `https://api.themoviedb.org/3/movie/${movieId}/videos?${params}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        accept: "application/json",
      },
    },
  );

  if (!response.ok) {
    throw new Error(
      `Failed to fetch trailer for movie ${movieId}: ${response.status}`,
    );
  }

  const data = await response.json();
  const getVideoUrl = (video) => {
    if (
      !["Trailer", "Teaser"].includes(video.type) ||
      typeof video.key !== "string" ||
      !video.key.trim()
    ) {
      return null;
    }

    const key = encodeURIComponent(video.key.trim());
    switch (video.site) {
      case "YouTube":
        return `https://www.youtube.com/watch?v=${key}`;
      case "Vimeo":
        return `https://vimeo.com/${key}`;
      case "Dailymotion":
        return `https://www.dailymotion.com/video/${key}`;
      default:
        return null;
    }
  };

  const videos = data.results
    .map((video) => ({ video, url: getVideoUrl(video) }))
    .filter((video) => video.url)
    .sort(
      (a, b) =>
        Number(b.video.site === "YouTube") -
          Number(a.video.site === "YouTube") ||
        Number(b.video.type === "Trailer") -
          Number(a.video.type === "Trailer") ||
        Number(b.video.official) - Number(a.video.official),
    );

  return videos[0]?.url ?? null;
}

export function selectMovieImages(images, primaryPosterPath) {
  const rankImages = (candidates, type) =>
    candidates
      .filter((image) => {
        const width = Number(image.width);
        const height = Number(image.height);
        const ratio = Number(image.aspect_ratio) || width / height;
        const isEnglishOrLanguageNeutral =
          image.iso_639_1 == null || image.iso_639_1 === "en";

        if (
          !image.file_path ||
          image.file_path === primaryPosterPath ||
          !isEnglishOrLanguageNeutral ||
          !Number.isFinite(width) ||
          !Number.isFinite(height)
        ) {
          return false;
        }

        return type === "backdrop"
          ? width >= 640 && height >= 360 && ratio >= 1.4 && ratio <= 2.2
          : width >= 200 && height >= 300 && ratio >= 0.55 && ratio <= 0.85;
      })
      .sort((a, b) => {
        const score = (image) => {
          const votes = Math.max(0, Number(image.vote_count) || 0);
          const rating = Number(image.vote_average) || 0;
          const bayesianRating =
            (votes / (votes + 10)) * rating + (10 / (votes + 10)) * 6;
          const pixels = Number(image.width) * Number(image.height);
          return bayesianRating * 100 + Math.log1p(pixels);
        };
        return score(b) - score(a);
      });

  const backdrops = rankImages(images.backdrops || [], "backdrop")
    .slice(0, 5)
    .map(
      (image) => `https://image.tmdb.org/t/p/w1280${image.file_path}`,
    );
  const posters = rankImages(images.posters || [], "poster")
    .slice(0, 3)
    .map((image) => `https://image.tmdb.org/t/p/w500${image.file_path}`);

  return [...new Set([...backdrops, ...posters])];
}

async function fetchMovieImageUrls(movieId, token, primaryPosterPath) {
  const response = await fetch(
    `https://api.themoviedb.org/3/movie/${movieId}/images?include_image_language=en%2Cnull`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        accept: "application/json",
      },
    },
  );

  if (!response.ok) {
    throw new Error(
      `Failed to fetch images for movie ${movieId}: ${response.status}`,
    );
  }

  return selectMovieImages(await response.json(), primaryPosterPath);
}

export async function importMoviesFromTMDB(pool) {
  const token = process.env.TMDB_READ_ACCESS_TOKEN;

  if (!token) {
    throw new Error("TMDB token is not configured");
  }

  const existingMovies = await pool.query(
    "SELECT tmdb_id FROM movies WHERE tmdb_id IS NOT NULL",
  );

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
    throw new Error(`TMDB request failed: ${response.status}`);
  }

  const data = await response.json();
  const moviesById = new Map(data.results.map((movie) => [movie.id, movie]));
  for (const movie of existingMovies.rows) {
    if (!moviesById.has(movie.tmdb_id)) {
      moviesById.set(movie.tmdb_id, { id: movie.tmdb_id });
    }
  }

  let imported = 0;

  for (const movie of moviesById.values()) {
    const detailsResponse = await fetch(
      `https://api.themoviedb.org/3/movie/${movie.id}?language=en-US&append_to_response=credits`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          accept: "application/json",
        },
      },
    );

    if (!detailsResponse.ok) {
      throw new Error(`Failed to fetch movie ${movie.id}`);
    }

    const details = await detailsResponse.json();
    const { ageRating, premiereDate } = await getFinnishReleaseInfo(
      movie.id,
      token,
      details.release_date,
    );
    const trailerUrl = await fetchTrailerUrl(
      movie.id,
      token,
      details.original_language,
    );
    const genres = (details.genres || [])
      .map((genre) => genre.name)
      .filter(Boolean);
    const director =
      details.credits?.crew?.find((person) => person.job === "Director")
        ?.name || null;
    const mainCast = (details.credits?.cast || [])
      .slice(0, 6)
      .map((person) => person.name)
      .filter(Boolean);
    const posterPath = details.poster_path || movie.poster_path;
    const imageUrls = await fetchMovieImageUrls(
      movie.id,
      token,
      posterPath,
    );

    await pool.query(
      `INSERT INTO movies (
        tmdb_id,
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
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11, $12::jsonb)
      ON CONFLICT (tmdb_id)
      DO UPDATE SET
        title = EXCLUDED.title,
        duration_minutes = EXCLUDED.duration_minutes,
        trailer_url = COALESCE(EXCLUDED.trailer_url, movies.trailer_url),
        image_url = EXCLUDED.image_url,
        image_urls = EXCLUDED.image_urls,
        description = EXCLUDED.description,
        age_rating = COALESCE(EXCLUDED.age_rating, movies.age_rating),
        premiere_date = COALESCE(EXCLUDED.premiere_date, movies.premiere_date),
        genres = EXCLUDED.genres,
        director = EXCLUDED.director,
        main_cast = EXCLUDED.main_cast`,
      [
        movie.id,
        details.title || movie.title,
        details.runtime || 60,
        trailerUrl,
        posterPath
          ? `https://image.tmdb.org/t/p/w500${posterPath}`
          : null,
        JSON.stringify(imageUrls),
        details.overview || movie.overview || "",
        ageRating,
        premiereDate,
        JSON.stringify(genres),
        director,
        JSON.stringify(mainCast),
      ],
    );

    imported++;
  }

  return { imported };
}
