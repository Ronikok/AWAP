import { useEffect, useRef, useState } from "react";
import "../assets/moviePage.css";
1505;

function getImageDimensions(image, maxWidth, maxHeight) {
  if (!image.naturalWidth || !image.naturalHeight) return null;
  const scale = Math.min(
    maxWidth / image.naturalWidth,
    maxHeight / image.naturalHeight,
    1,
  );
  return {
    width: image.naturalWidth * scale,
    height: image.naturalHeight * scale,
  };
}

export default function MediaCarousel({ mediaItems = [] }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [thumbnailStart, setThumbnailStart] = useState(0);
  const [dimensions, setDimensions] = useState({
    width: 820,
    height: (820 * 9) / 16,
  });
  const activeItem = mediaItems[activeIndex];
  const maxWidth = Math.min(
    820,
    typeof window === "undefined" ? 820 : window.innerWidth - 40,
  );
  const maxHeight = Math.min(
    (typeof window === "undefined" ? 800 : window.innerHeight) * 0.6,
    520,
  );
  const activeImageRef = useRef(null);
  const visibleThumbnailCount = 3;
  const maxThumbnailStart = Math.max(
    0,
    mediaItems.length - visibleThumbnailCount,
  );

  const showSlide = (index) => {
    const nextIndex = (index + mediaItems.length) % mediaItems.length;
    setActiveIndex(nextIndex);
    setThumbnailStart((current) => {
      if (nextIndex < current) return nextIndex;
      if (nextIndex >= current + visibleThumbnailCount) {
        return Math.min(
          nextIndex - visibleThumbnailCount + 1,
          maxThumbnailStart,
        );
      }
      return current;
    });
    if (mediaItems[nextIndex].type === "video") {
      setDimensions({
        width: maxWidth,
        height: (maxWidth * 9) / 16,
      });
    }
  };

  const moveThumbnails = (offset) => {
    setThumbnailStart((current) =>
      Math.max(0, Math.min(current + offset, maxThumbnailStart)),
    );
  };

  const setImageDimensions = (event) => {
    const imageDimensions = getImageDimensions(
      event.currentTarget,
      maxWidth,
      maxHeight,
    );
    if (imageDimensions) setDimensions(imageDimensions);
  };

  useEffect(() => {
    if (activeItem?.type === "image" && activeImageRef.current?.complete) {
      const imageDimensions = getImageDimensions(
        activeImageRef.current,
        maxWidth,
        maxHeight,
      );
      if (imageDimensions) setDimensions(imageDimensions);
    }
  }, [activeIndex, activeItem?.type, maxHeight, maxWidth]);

  if (mediaItems.length === 0) return null;

  return (
    <section
      className="movie-media-carousel mx-auto my-4"
      aria-label="Movie media"
    >
      <div
        className="movie-media-stage mx-auto"
        style={{
          width: `${dimensions.width}px`,
          height: `${dimensions.height}px`,
        }}
      >
        <div className="carousel slide h-100">
          <div className="carousel-inner rounded shadow-sm bg-black h-100">
            {mediaItems.map((item, index) => (
              <div
                className={`carousel-item movie-media-slide${
                  index === activeIndex ? " active" : ""
                }`}
                key={`${item.type}-${item.src}`}
                aria-hidden={index !== activeIndex}
              >
                {item.type === "video" ? (
                  <div className="movie-media-video">
                    <iframe
                      src={item.src}
                      title={item.title}
                      className="movie-media-video-frame d-block w-100 h-100 border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      referrerPolicy="strict-origin-when-cross-origin"
                      allowFullScreen
                    />
                  </div>
                ) : (
                  <div className="movie-media-image d-flex align-items-center justify-content-center">
                    <img
                      src={item.src}
                      alt={item.title}
                      ref={index === activeIndex ? activeImageRef : undefined}
                      onLoad={
                        index === activeIndex ? setImageDimensions : undefined
                      }
                      style={{
                        width: `${dimensions.width}px`,
                        height: `${dimensions.height}px`,
                      }}
                      className="d-block mw-100 mh-100 object-fit-contain"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>

          {mediaItems.length > 1 && (
            <>
              <button
                className="carousel-control-prev"
                type="button"
                onClick={() => showSlide(activeIndex - 1)}
                aria-label="Previous media"
              >
                <span
                  className="carousel-control-prev-icon"
                  aria-hidden="true"
                />
              </button>
              <button
                className="carousel-control-next"
                type="button"
                onClick={() => showSlide(activeIndex + 1)}
                aria-label="Next media"
              >
                <span
                  className="carousel-control-next-icon"
                  aria-hidden="true"
                />
              </button>
            </>
          )}
        </div>
      </div>

      {mediaItems.length > 1 && (
        <div className="movie-media-thumbnails mt-3">
          <button
            className="btn btn-sm btn-dark movie-media-thumbnail-control"
            type="button"
            onClick={() => moveThumbnails(-1)}
            disabled={thumbnailStart === 0}
            aria-label="Previous thumbnails"
          >
            ‹
          </button>
          <div className="movie-media-thumbnail-viewport">
            <div
              className="movie-media-thumbnail-track d-flex gap-2"
              style={{
                transform: `translateX(-${thumbnailStart * 108}px)`,
              }}
              role="group"
              aria-label="Choose movie media"
            >
              {mediaItems.map((item, index) => (
                <button
                  className={`btn p-1 border movie-media-thumbnail ${
                    index === activeIndex
                      ? "border-warning"
                      : "border-secondary"
                  }`}
                  type="button"
                  onClick={() => showSlide(index)}
                  aria-label={`Show ${item.title}`}
                  aria-pressed={index === activeIndex}
                  key={`${item.type}-${item.src}-thumbnail`}
                >
                  {item.thumbnail || item.type === "image" ? (
                    <img
                      src={item.thumbnail || item.src}
                      alt=""
                      className="movie-media-thumbnail-image d-block w-100 h-100 object-fit-cover"
                    />
                  ) : (
                    <span className="movie-media-thumbnail-video d-flex align-items-center justify-content-center">
                      Trailer
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
          <button
            className="btn btn-sm btn-dark movie-media-thumbnail-control"
            type="button"
            onClick={() => moveThumbnails(1)}
            disabled={thumbnailStart === maxThumbnailStart}
            aria-label="Next thumbnails"
          >
            ›
          </button>
        </div>
      )}
      <span className="visually-hidden" aria-live="polite">
        {activeItem.title}
      </span>
    </section>
  );
}
