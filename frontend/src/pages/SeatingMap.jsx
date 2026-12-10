import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  startCheckout,
  fetchMyLoyalty,
  fetchShowtimeById,
  fetchShowtimeSeats,
} from "../api";
import ConfirmSeatsModal from "../components/ConfirmSeatsModal";
import { useAuth } from "../context/AuthContext";
import { reserveSeats } from "../api";
import "../assets/seatingMap.css";

function getSeatAdvice(seats, selectedSeatIds) {
  const selected = seats.filter((seat) => selectedSeatIds.includes(seat.id));
  if (!selected.length) return { warning: false, suggestion: null };

  const isWheelchairSeat = (seat) =>
    seat.is_wheelchair === true ||
    seat.is_wheelchair === "true" ||
    Number(seat.row_number) === 0;

  const byPosition = new Map(
    seats.map((seat) => [
      `${Number(seat.row_number)}:${Number(seat.column_position)}`,
      seat,
    ]),
  );

  function leavesIsolatedSeat(proposedIds) {
    const proposed = new Set(proposedIds);

    return seats.some((seat) => {
      if (
        isWheelchairSeat(seat) ||
        seat.is_client_reserved ||
        seat.is_reserved ||
        proposed.has(seat.id)
      ) {
        return false;
      }

      const row = Number(seat.row_number);
      const column = Number(seat.column_position);
      const left = byPosition.get(`${row}:${column - 1}`);
      const right = byPosition.get(`${row}:${column + 1}`);

      const isBlocked = (neighbor) =>
        neighbor &&
        (neighbor.is_client_reserved ||
          neighbor.is_reserved ||
          proposed.has(neighbor.id));

      return (
        isBlocked(left) &&
        isBlocked(right) &&
        (proposed.has(left.id) || proposed.has(right.id))
      );
    });
  }

  const warning = leavesIsolatedSeat(selectedSeatIds);
  if (!warning) return { warning: false, suggestion: null };

  // Offer a replacement only for a same-row selection of regular seats.
  if (
    selected.some(
      (seat) =>
        Number(seat.row_number) !== Number(selected[0].row_number) ||
        isWheelchairSeat(seat),
    )
  ) {
    return { warning: true, suggestion: null };
  }

  const row = Number(selected[0].row_number);
  const rowSeats = seats
    .filter(
      (seat) => Number(seat.row_number) === row && !isWheelchairSeat(seat),
    )
    .sort((a, b) => Number(a.column_position) - Number(b.column_position));
  const selectedColumns = selected
    .map((seat) => Number(seat.column_position))
    .sort((a, b) => a - b);

  let suggestion = null;
  let bestDistance = Infinity;

  for (let start = 0; start <= rowSeats.length - selected.length; start += 1) {
    const group = rowSeats.slice(start, start + selected.length);
    const isContiguous = group.every(
      (seat, index) =>
        index === 0 ||
        Number(seat.column_position) ===
          Number(group[index - 1].column_position) + 1,
    );
    const isAvailable = group.every(
      (seat) => !seat.is_client_reserved && !seat.is_reserved,
    );
    const groupIds = group.map((seat) => seat.id);

    if (!isContiguous || !isAvailable || leavesIsolatedSeat(groupIds)) {
      continue;
    }

    const distance = group.reduce(
      (total, seat, index) =>
        total + Math.abs(Number(seat.column_position) - selectedColumns[index]),
      0,
    );

    if (distance < bestDistance) {
      suggestion = groupIds;
      bestDistance = distance;
    }
  }

  return { warning: true, suggestion };
}

export default function SeatingMap() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [showtimeMovie, setShowtimeMovie] = useState(null);
  const [seats, setSeats] = useState([]);
  const [showtimeError, setShowtimeError] = useState("");
  const [paymentError, setPaymentError] = useState(() =>
    searchParams.get("payment") === "cancelled"
      ? searchParams.get("error") || "Payment was cancelled. Please try again."
      : "",
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [email, setEmail] = useState("");
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showReservationSuccess, setShowReservationSuccess] = useState(false);
  const { user, loading } = useAuth();
  const [prefilledInfo, setPrefilledInfo] = useState(false);
  const [loyaltyResponse, setLoyaltyResponse] = useState(null);
  const [loyaltyFailure, setLoyaltyFailure] = useState(null);
  const loyalty =
    user && loyaltyResponse?.userId === user.id ? loyaltyResponse.data : null;
  const loyaltyError =
    user && loyaltyFailure?.userId === user.id ? loyaltyFailure.message : "";

  useEffect(() => {
    let active = true;
    if (loading || !user)
      return () => {
        active = false;
      };

    fetchMyLoyalty()
      .then(
        (data) =>
          active && setLoyaltyResponse({ userId: user.id, data: data.loyalty }),
      )
      .catch((error) => {
        if (active)
          setLoyaltyFailure({ userId: user.id, message: error.message });
      });

    return () => {
      active = false;
    };
  }, [loading, user]);

  useEffect(() => {
    if (searchParams.get("payment") === "cancelled") {
      searchParams.delete("payment");
      searchParams.delete("error");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    let active = true;

    Promise.all([fetchShowtimeById(id), fetchShowtimeSeats(id)])
      .then(([showtime, showtimeSeats]) => {
        if (active) {
          setShowtimeMovie({ ...showtime, poster: showtime.image_url });
          setSeats(showtimeSeats);
        }
      })
      .catch((error) => {
        console.error("Failed to load showtime:", error);
        if (active) setShowtimeError(error.message);
      });

    return () => {
      active = false;
    };
  }, [id]);

  function formatShowtime(startTime) {
    if (!startTime) return "Showtime not selected";

    const [date, time] = startTime.replace("T", " ").split(" ");
    const [year, month, day] = date.split("-");

    return `${day}.${month}.${year} ${time?.slice(0, 5) || ""}`;
  }

  function formatEndTime() {
    if (!showtimeMovie?.start_time) return "End time unavailable";

    const durationMinutes = Number(showtimeMovie.duration_minutes);
    if (!Number.isFinite(durationMinutes) || durationMinutes < 0) {
      return "End time unavailable";
    }

    const start = new Date(
      showtimeMovie.start_time.replace(" ", "T").replace(/Z$/, ""),
    );
    if (Number.isNaN(start.getTime())) return "End time unavailable";

    const end = new Date(start.getTime() + durationMinutes * 60_000);
    const day = String(end.getDate()).padStart(2, "0");
    const month = String(end.getMonth() + 1).padStart(2, "0");
    const year = end.getFullYear();
    const hours = String(end.getHours()).padStart(2, "0");
    const minutes = String(end.getMinutes()).padStart(2, "0");

    return `${day}.${month}.${year} ${hours}:${minutes}`;
  }

  function toggleSeat(seatId) {
    setSelectedSeats((current) =>
      current.includes(seatId)
        ? current.filter((id) => id !== seatId)
        : [...current, seatId],
    );
  }

  function calculatePrice(seatsToCalculate) {
    const ticketPriceCents = Math.round(
      Number(showtimeMovie?.ticket_price || 0) * 100,
    );
    const discountedSeats = user ? 0 : Math.floor(seatsToCalculate.length / 10);
    return (
      seatsToCalculate.length * ticketPriceCents -
      discountedSeats * Math.round(ticketPriceCents / 2)
    );
  }

  function formatPrice(priceInCents) {
    return (priceInCents / 100).toFixed(2);
  }

  async function handlePayment(ticketCounts, useLoyaltyDiscount) {
    setPaymentError("");
    setIsProcessing(true);

    try {
      const { url } = await startCheckout({
        showtimeId: id,
        seatIds: selectedSeats,
        customerName,
        email,
        ticketCounts,
        useLoyaltyDiscount,
      });
      window.location.assign(url);
    } catch (error) {
      setPaymentError(error.message);
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleReserve(ticketCounts, useLoyaltyDiscount) {
    setPaymentError("");
    setIsProcessing(true);

    try {
      await reserveSeats({
        showtimeId: id,
        seatIds: selectedSeats,
        ticketCounts,
        useLoyaltyDiscount,
      });
      setSelectedSeats([]);
      setShowConfirmation(false);
      setShowReservationSuccess(true);
      fetchShowtimeSeats(id)
        .then(setSeats)
        .catch((error) =>
          console.error("Failed to refresh seats after reservation:", error),
        );
    } catch (error) {
      setPaymentError(error.message);
    } finally {
      setIsProcessing(false);
    }
  }

  function createSeatingMap() {
    const rowNumbers = [...new Set(seats.map((seat) => seat.row_number))].sort(
      (a, b) => a - b,
    );

    return rowNumbers.map((rowNumber, rowIndex) => (
      <div
        key={rowNumber}
        className={`seatingRow ${rowNumber === 0 ? "wheelchairRow" : ""}`}
      >
        <span className="rowLabel">
          {rowNumber === 0 ? " " : `R${rowNumber}`}
        </span>

        {seats
          .filter((seat) => seat.row_number === rowNumber)
          .sort((a, b) =>
            rowIndex % 2 === 0
              ? a.column_position - b.column_position
              : b.column_position - a.column_position,
          )
          .map((seat) => {
            const isVip = seat.seat_number === 13;
            const isWheelchair =
              seat.is_wheelchair === true ||
              seat.is_wheelchair === "true" ||
              Number(seat.row_number) === 0;
            const isSelected = selectedSeats.includes(seat.id);
            const isUnavailable = seat.is_client_reserved || seat.is_reserved;

            return (
              <button
                key={seat.id}
                type="button"
                className={`seatButton ${isWheelchair ? "wheelchairSeatButton" : ""} ${isSelected ? "is-selected" : ""}`}
                aria-label={
                  isWheelchair
                    ? `Wheelchair space ${seat.seat_number}`
                    : `Row ${seat.row_number}, seat ${seat.seat_number}`
                }
                aria-pressed={isSelected}
                disabled={isUnavailable || isVip}
                onClick={() => toggleSeat(seat.id)}
              >
                {isWheelchair ? "" : isVip ? "VIP" : seat.seat_number}
              </button>
            );
          })}
      </div>
    ));
  }

  function openConfirmationModal() {
    if (!loading && user) {
      setCustomerName(user.name);
      setEmail(user.email);
      setPrefilledInfo(true);
    } else if (prefilledInfo) {
      setCustomerName("");
      setEmail("");
      setPrefilledInfo(false);
    }
    setShowConfirmation(true);
  }

  const seatAdvice = getSeatAdvice(seats, selectedSeats);

  return (
    <main className="seatingPage">
      {!showtimeMovie && !showtimeError && (
        <p className="seatingStatus">Loading showtime...</p>
      )}
      {showtimeError && (
        <p className="seatingStatus text-danger">{showtimeError}</p>
      )}
      {showtimeMovie && (
        <section className="seatingLayout">
          <div className="seatingPanel p-3 p-md-4 overflow-hidden">
            <div className="screen" aria-label="Cinema screen">
              <span>SCREEN</span>
            </div>
            <div className="seatingScroller">
              <div className="aisle aisleLeft" aria-label="Entrance exit aisle">
                <span className="aisleSign">Entrance / Exit Aisle</span>
              </div>
              <div id="seatingwrapper" className="seatingGrid">
                {seats.length > 0 ? (
                  createSeatingMap()
                ) : (
                  <p className="noSeatsSelected">No seats available</p>
                )}
              </div>
              <div
                className="aisle aisleRight"
                aria-label="Entrance exit aisle"
              >
                <span className="aisleSign">Entrance / Exit Aisle</span>
              </div>
            </div>
            <div
              className="d-flex flex-wrap justify-content-center gap-3 mt-3 small text-secondary"
              aria-label="Seat legend"
            >
              <span className="d-flex align-items-center gap-2">
                <i className="legendSeat"></i>Available
              </span>
              <span className="d-flex align-items-center gap-2">
                <i className="legendSeat legendWheelchair"></i>Wheelchair
              </span>
              <span className="d-flex align-items-center gap-2">
                <i className="legendSeat legendSelected"></i>Selected
              </span>
              <span className="d-flex align-items-center gap-2">
                <i className="legendSeat legendUnavailable"></i>Unavailable
              </span>
            </div>
          </div>

          <aside className="bookingPanel p-3">
            {showtimeMovie.poster ? (
              <div className="posterWrapper">
                <img src={showtimeMovie.poster} alt={showtimeMovie.title} />
              </div>
            ) : (
              <div className="posterPlaceholder">{showtimeMovie.title}</div>
            )}
            <h1 className="h4 text-center mb-2">{showtimeMovie.title}</h1>
            {showtimeMovie.description && (
              <p className="text-secondary small text-center mb-3">
                {showtimeMovie.description}
              </p>
            )}
            <dl className="mb-0 border-top border-secondary">
              {showtimeMovie.duration_minutes && (
                <div className="d-flex justify-content-between gap-2 py-1 border-bottom border-secondary">
                  <dt className="text-secondary fw-normal">Duration</dt>
                  <dd className="mb-0">{showtimeMovie.duration_minutes} min</dd>
                </div>
              )}
              {showtimeMovie.age_rating && (
                <div className="d-flex justify-content-between gap-2 py-1 border-bottom border-secondary">
                  <dt className="text-secondary fw-normal">Age rating</dt>
                  <dd className="mb-0">{showtimeMovie.age_rating}</dd>
                </div>
              )}
              {showtimeMovie.start_time && (
                <div className="d-flex justify-content-between gap-2 py-1 border-bottom border-secondary">
                  <dt className="text-secondary fw-normal">Showtime</dt>
                  <dd className="mb-0 text-end">
                    {formatShowtime(showtimeMovie.start_time)}
                  </dd>
                </div>
              )}
              {showtimeMovie.ticket_price != null && (
                <div className="d-flex justify-content-between gap-2 py-1 border-bottom border-secondary">
                  <dt className="text-secondary fw-normal">Ticket</dt>
                  <dd className="mb-0">{showtimeMovie.ticket_price} €</dd>
                </div>
              )}
            </dl>

            <section className="mt-3">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <h2 className="h6 mb-0">Selected seats</h2>
                <span
                  className="badge rounded-pill"
                  style={{ background: "var(--theme-red)" }}
                >
                  {selectedSeats.length}
                </span>
              </div>
              {selectedSeats.length > 0 ? (
                <div
                  className="d-flex flex-wrap gap-2 overflow-y-auto"
                  style={{ maxHeight: "92px" }}
                >
                  {[...selectedSeats]
                    .sort((a, b) => a - b)
                    .map((id) => {
                      const seat = seats.find((item) => item.id === id);
                      if (!seat) return null;
                      return (
                        <span
                          key={id}
                          className="badge rounded-pill border border-secondary fw-normal"
                        >
                          R{seat.row_number} · S{seat.seat_number}
                        </span>
                      );
                    })}
                </div>
              ) : (
                <p className="small text-secondary mb-0">
                  Choose seats from the map
                </p>
              )}
            </section>

            {seatAdvice.warning && (
              <div
                className="alert alert-warning mt-3 mb-0 p-3"
                role="status"
              >
                <strong className="d-block mb-1">Seat suggestion</strong>
                <p className="mb-2">
                  This selection may leave a single empty seat between occupied
                  seats.
                </p>

                {seatAdvice.suggestion ? (
                  <>
                    <p className="mb-2 fw-semibold">
                      Row{" "}
                      {
                        seats.find(
                          (seat) => seat.id === seatAdvice.suggestion[0],
                        )?.row_number
                      }
                      {" · Seats "}
                      {seats
                        .filter((seat) =>
                          seatAdvice.suggestion.includes(seat.id),
                        )
                        .map((seat) => seat.seat_number)
                        .sort((a, b) => a - b)
                        .join(", ")}
                    </p>
                    <button
                      type="button"
                      className="btn btn-dark w-100"
                      onClick={() => setSelectedSeats(seatAdvice.suggestion)}
                    >
                      Use suggested seats
                    </button>
                  </>
                ) : (
                  <p className="mb-0">
                    Please choose a nearby group to avoid leaving a single seat
                    empty.
                  </p>
                )}
              </div>
            )}

            <div className="d-flex justify-content-between align-items-baseline mt-3 pt-3 border-top border-secondary">
              <span>Total</span>
              <strong className="fs-4" style={{ color: "var(--theme-gold)" }}>
                {formatPrice(calculatePrice(selectedSeats))} €
              </strong>
            </div>
            <button
              type="button"
              className="btn w-100 mt-3 text-white confirmSeatsButton"
              disabled={selectedSeats.length === 0 || isProcessing}
              onClick={() => openConfirmationModal()}
            >
              {isProcessing ? "Processing..." : "Continue"}
            </button>
            {paymentError && <p className="text-danger mt-3">{paymentError}</p>}
            {loyaltyError && (
              <p className="text-danger mt-3" role="alert">
                Could not load loyalty discount: {loyaltyError}
              </p>
            )}
          </aside>
        </section>
      )}

      {showConfirmation && (
        <ConfirmSeatsModal
          showtime={{
            movieTitle: showtimeMovie?.title,
            startTime: showtimeMovie?.start_time,
            durationMinutes: showtimeMovie?.duration_minutes,
            ticketPrice: showtimeMovie?.ticket_price,
            theatreName: showtimeMovie?.theatre_name,
            city: showtimeMovie?.city,
            ageRating: showtimeMovie?.age_rating,
          }}
          formatShowtime={formatShowtime}
          formatEndTime={formatEndTime}
          seats={seats}
          selectedSeats={selectedSeats}
          customerName={customerName}
          email={email}
          onCustomerNameChange={(event) => setCustomerName(event.target.value)}
          onEmailChange={(event) => setEmail(event.target.value)}
          onConfirm={handlePayment}
          isProcessing={isProcessing}
          paymentError={paymentError}
          onClose={() => setShowConfirmation(false)}
          onReserve={handleReserve}
          loyalty={loyalty}
        />
      )}
      {showReservationSuccess && (
        <>
          <div className="modal-backdrop fade show"></div>
          <div
            className="modal show d-block confirmSeatsModal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reservation-success-title"
            tabIndex="-1"
          >
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content">
                <div className="modal-header">
                  <h2
                    className="modal-title fs-5"
                    id="reservation-success-title"
                  >
                    Reservation confirmed
                  </h2>
                  <button
                    type="button"
                    className="btn-close btn-close-white"
                    aria-label="Close"
                    onClick={() => setShowReservationSuccess(false)}
                  ></button>
                </div>
                <div className="modal-body">
                  <p className="mb-0">
                    Your reservation was successful. You can view its details on
                    your profile.
                  </p>
                </div>
                <div className="modal-footer">
                  <Link to="/" className="btn confirmSeatsModal__backButton">
                    Front page
                  </Link>
                  <Link
                    to="/profile"
                    className="btn confirmSeatsModal__reserveButton"
                  >
                    View profile
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
