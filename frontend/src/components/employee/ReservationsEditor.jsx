import { useEffect, useMemo, useState } from "react";
import {
  cancelReservation,
  changeReservationSeats,
  fetchShowtimeReservations,
  fetchShowtimeSeats,
  fetchStaffRooms,
  fetchStaffShowtimes,
} from "../../api";

const STATUS_LABELS = {
  paid: "Maksettu",
  pending_payment: "Odottaa maksua",
};

// "YYYY-MM-DDTHH:MM" in Helsinki time. Showtimes are stored as theatre
// wall-clock time, so this is what they should be compared against.
function nowInHelsinki() {
  return new Date()
    .toLocaleString("sv-SE", { timeZone: "Europe/Helsinki" })
    .replace(" ", "T")
    .slice(0, 16);
}

function formatDay(day) {
  return new Date(`${day}T00:00`).toLocaleDateString("fi-FI", {
    weekday: "short",
    day: "numeric",
    month: "numeric",
  });
}

function seatLabel(seat) {
  return seat.is_wheelchair
    ? "Pyörätuolipaikka"
    : `R${seat.row_number} P${seat.seat_number}`;
}

function formatPrice(price) {
  return `${Number(price).toFixed(2).replace(".", ",")} €`;
}

// Staff view of the seat reservations for one screening: see who has which
// seats, move a reservation to other seats, or cancel it.
export default function ReservationsEditor() {
  const [showtimes, setShowtimes] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [cityFilter, setCityFilter] = useState("");
  const [showtimeId, setShowtimeId] = useState("");

  const [reservations, setReservations] = useState([]);
  const [seats, setSeats] = useState([]);

  const [editing, setEditing] = useState(null); // the reservation being moved
  const [selected, setSelected] = useState([]); // seat ids chosen for it

  const [loadingList, setLoadingList] = useState(true);
  const [loadingReservations, setLoadingReservations] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    Promise.all([fetchStaffShowtimes(), fetchStaffRooms()])
      .then(([st, rm]) => {
        setShowtimes(st);
        setRooms(rm);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoadingList(false));
  }, []);

  const cities = [...new Set(rooms.map((r) => r.city))];

  // Only screenings that haven't started can have their seats changed
  const choices = useMemo(() => {
    const now = nowInHelsinki();
    return showtimes.filter(
      (s) => s.start_local > now && (!cityFilter || s.city === cityFilter),
    );
  }, [showtimes, cityFilter]);

  const current = showtimes.find((s) => String(s.id) === String(showtimeId));

  async function loadReservations(id) {
    setLoadingReservations(true);
    try {
      const [res, seatList] = await Promise.all([
        fetchShowtimeReservations(id),
        fetchShowtimeSeats(id),
      ]);
      setReservations(res);
      setSeats(seatList);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingReservations(false);
    }
  }

  function handleShowtimeChange(id) {
    setShowtimeId(id);
    setReservations([]);
    setSeats([]);
    setEditing(null);
    setSelected([]);
    setError("");
    setMessage("");
    if (id) loadReservations(id);
  }

  function handleCityChange(city) {
    setCityFilter(city);
    handleShowtimeChange("");
  }

  function startEdit(reservation) {
    setEditing(reservation);
    setSelected(reservation.seats.map((s) => s.seat_id));
    setError("");
    setMessage("");
  }

  function cancelEdit() {
    setEditing(null);
    setSelected([]);
    setError("");
  }

  const seatById = useMemo(
    () => new Map(seats.map((s) => [s.id, s])),
    [seats],
  );

  const ownSeatIds = useMemo(
    () => new Set(editing ? editing.seats.map((s) => s.seat_id) : []),
    [editing],
  );

  function toggleSeat(seat) {
    if (!editing) return;
    setSelected((prev) => {
      if (prev.includes(seat.id)) return prev.filter((id) => id !== seat.id);
      if (prev.length < editing.seats.length) return [...prev, seat.id];
      // Moving a single seat: clicking another seat just swaps it
      if (editing.seats.length === 1) return [seat.id];
      return prev;
    });
  }

  const wantedWheelchair = editing
    ? editing.seats.filter((s) => s.is_wheelchair).length
    : 0;
  const selectedWheelchair = selected.filter(
    (id) => seatById.get(id)?.is_wheelchair,
  ).length;
  const unchanged =
    editing &&
    selected.length === editing.seats.length &&
    selected.every((id) => ownSeatIds.has(id));

  let problem = "";
  if (editing) {
    if (selected.length !== editing.seats.length) {
      problem = `Valitse ${editing.seats.length} paikkaa (valittu ${selected.length}).`;
    } else if (selectedWheelchair !== wantedWheelchair) {
      problem = `Varauksessa on ${wantedWheelchair} pyörätuolipaikkaa, ja uusissa paikoissa pitää olla yhtä monta.`;
    }
  }

  async function handleSave() {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await changeReservationSeats(editing.id, selected);
      await loadReservations(showtimeId);
      setEditing(null);
      setSelected([]);
      setMessage("Paikat vaihdettu.");
    } catch (err) {
      setError(err.message);
      // Someone else may have taken a seat meanwhile: show fresh availability
      loadReservations(showtimeId);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel(reservation) {
    const refundNote =
      reservation.status === "paid"
        ? "\n\nVaraus on maksettu. Palautusta ei tehdä automaattisesti: tee hyvitys Stripen hallintapaneelissa."
        : "";
    if (
      !window.confirm(
        `Peruutetaanko varaus: ${reservation.customer_name}, ${reservation.seats.length} paikkaa?${refundNote}`,
      )
    ) {
      return;
    }

    setError("");
    setMessage("");
    setBusy(true);
    try {
      await cancelReservation(reservation.id);
      if (editing?.id === reservation.id) cancelEdit();
      await loadReservations(showtimeId);
      setMessage("Varaus peruutettu.");
    } catch (err) {
      setError(err.message);
      loadReservations(showtimeId);
    } finally {
      setBusy(false);
    }
  }

  function renderSeatMap() {
    const rowNumbers = [...new Set(seats.map((s) => s.row_number))].sort(
      (a, b) => a - b,
    );

    return rowNumbers.map((rowNumber, rowIndex) => (
      <div key={rowNumber} className="emp-seat-row">
        <span className="emp-row-label">
          {rowNumber === 0 ? "" : `R${rowNumber}`}
        </span>
        {seats
          .filter((s) => s.row_number === rowNumber)
          .sort((a, b) =>
            // Same left/right order as the customer seat map
            rowIndex % 2 === 0
              ? a.column_position - b.column_position
              : b.column_position - a.column_position,
          )
          .map((seat) => {
            const isVip = seat.seat_number === 13;
            const isOwn = ownSeatIds.has(seat.id);
            const isSelected = selected.includes(seat.id);
            // Seats taken by this reservation itself are free to pick again
            const isTaken =
              seat.is_client_reserved || (seat.is_reserved && !isOwn);

            const classes = ["emp-seat"];
            if (seat.is_wheelchair) classes.push("emp-seat-wheelchair");
            if (isOwn) classes.push("emp-seat-own");
            if (isSelected) classes.push("emp-seat-selected");

            return (
              <button
                key={seat.id}
                type="button"
                className={classes.join(" ")}
                disabled={isTaken || isVip || busy}
                aria-pressed={isSelected}
                aria-label={
                  seat.is_wheelchair
                    ? `Pyörätuolipaikka ${seat.seat_number}`
                    : `Rivi ${seat.row_number}, paikka ${seat.seat_number}`
                }
                onClick={() => toggleSeat(seat)}
              >
                {seat.is_wheelchair ? "" : isVip ? "VIP" : seat.seat_number}
              </button>
            );
          })}
      </div>
    ));
  }

  if (loadingList) return <p>Ladataan näytöksiä...</p>;

  return (
    <section>
      <div className="owner-form emp-picker">
        <h2>Valitse näytös</h2>

        <label htmlFor="emp-city">Paikkakunta</label>
        <select
          id="emp-city"
          value={cityFilter}
          onChange={(e) => handleCityChange(e.target.value)}
        >
          <option value="">Kaikki paikkakunnat</option>
          {cities.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <label htmlFor="emp-showtime">Näytös</label>
        <select
          id="emp-showtime"
          value={showtimeId}
          onChange={(e) => handleShowtimeChange(e.target.value)}
        >
          <option value="">Valitse näytös</option>
          {choices.map((s) => {
            const room = rooms.find((r) => r.id === s.room_id);
            return (
              <option key={s.id} value={s.id}>
                {formatDay(s.start_local.slice(0, 10))} {s.start_local.slice(11)}
                {" – "}
                {s.title} ({s.city}, sali {room?.room_number ?? s.room_id})
              </option>
            );
          })}
        </select>

        {choices.length === 0 && (
          <p className="owner-empty">Ei tulevia näytöksiä.</p>
        )}
      </div>

      {(message || error) && (
        <p className={error ? "owner-error" : "owner-success"} role="status">
          {error || message}
        </p>
      )}

      {current && (
        <>
          <div className="owner-list-header">
            <h2>
              Varaukset: {current.title}, {current.start_local.slice(11)}
            </h2>
          </div>

          {loadingReservations && <p>Ladataan varauksia...</p>}

          {!loadingReservations && reservations.length === 0 && (
            <p className="owner-empty">Tällä näytöksellä ei ole varauksia.</p>
          )}

          <ul className="owner-list">
            {reservations.map((r) => (
              <li
                key={r.id}
                className={
                  editing?.id === r.id
                    ? "owner-row owner-row-editing"
                    : "owner-row"
                }
              >
                <span className="owner-row-title">
                  {r.customer_name}
                  <small>
                    {r.customer_email} · {formatPrice(r.total_price)}
                  </small>
                  <small>{r.seats.map(seatLabel).join(", ")}</small>
                </span>
                <span
                  className={`emp-status emp-status-${r.status}`}
                  title={`Varaus #${r.id}`}
                >
                  {STATUS_LABELS[r.status] ?? r.status}
                </span>
                <div className="owner-row-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => startEdit(r)}
                  >
                    Vaihda paikat
                  </button>
                  <button
                    type="button"
                    className="owner-danger"
                    disabled={busy}
                    onClick={() => handleCancel(r)}
                  >
                    Peruuta
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {editing && (
            <div className="owner-panel emp-seat-panel">
              <h2>Vaihda paikat: {editing.customer_name}</h2>
              <p className="owner-hint">
                Valitse {editing.seats.length} uutta paikkaa. Nykyiset paikat on
                merkitty reunuksella.
              </p>

              <div className="emp-screen">VALKOKANKAAT</div>
              <div className="emp-seat-scroller">{renderSeatMap()}</div>

              <div className="emp-legend">
                <span>
                  <i className="emp-seat emp-legend-seat" /> Vapaa
                </span>
                <span>
                  <i className="emp-seat emp-legend-seat emp-seat-own" /> Nykyinen
                </span>
                <span>
                  <i className="emp-seat emp-legend-seat emp-seat-selected" />{" "}
                  Valittu
                </span>
                <span>
                  <i className="emp-seat emp-legend-seat emp-seat-wheelchair" />{" "}
                  Pyörätuoli
                </span>
                <span>
                  <i className="emp-seat emp-legend-seat emp-legend-taken" /> Varattu
                </span>
              </div>

              <div className="owner-savebar">
                <button
                  type="button"
                  className="owner-primary"
                  disabled={busy || Boolean(problem) || unchanged}
                  onClick={handleSave}
                >
                  {busy ? "Tallennetaan..." : "Tallenna paikat"}
                </button>
                <button type="button" onClick={cancelEdit} disabled={busy}>
                  Peruuta
                </button>
                {problem && <span className="owner-unsaved">{problem}</span>}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
