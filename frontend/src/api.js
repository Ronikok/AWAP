const API_ROOT = import.meta.env.API_ROOT || "/api";

async function readJson(response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

export async function fetchApiHealth() {
  return readJson(await fetch(`${API_ROOT}/health`));
}

export async function fetchDbHealth() {
  return readJson(await fetch(`${API_ROOT}/dbtest`));
}

export async function fetchRoomCapacity(id) {
  return readJson(`${API_ROOT}/getRoomCapacity/${id}`);
}

export async function fetchShowtimeById(id) {
  return readJson(await fetch(`${API_ROOT}/showtimes/${id}`));
}

export async function fetchShowtimeSeats(id) {
  return readJson(await fetch(`${API_ROOT}/showtimes/${id}/seats`));
}

export function getTicketUrl(reservationId, sessionId) {
  const params = new URLSearchParams({ session_id: sessionId });
  return `${API_ROOT}/reservations/${reservationId}/ticket?${params}`;
}

export async function fetchReservationPaymentStatus(reservationId, sessionId) {
  const params = new URLSearchParams({ session_id: sessionId });
  return readJson(
    await fetch(
      `${API_ROOT}/reservations/${reservationId}/payment-status?${params}`,
    ),
  );
}

async function post(path, body) {
  return readJson(
    await fetch(`${API_ROOT}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export function registerUser(name, email, password) {
  return post("/auth/register", { name, email, password });
}

export function loginUser(email, password) {
  return post("/auth/login", { email, password });
}

export function logoutUser() {
  return post("/auth/logout", {});
}

export async function fetchMe() {
  return readJson(await fetch(`${API_ROOT}/auth/me`));
}

export async function startCheckout({
  showtimeId,
  seatIds,
  customerName,
  email,
  ticketCounts,
  useLoyaltyDiscount,
}) {
  return readJson(
    await fetch(`${API_ROOT}/checkout-sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        showtimeId,
        seatIds,
        customerName,
        email,
        ticketCounts,
        useLoyaltyDiscount,
      }),
    }),
  );
}

export async function reserveSeats({
  showtimeId,
  seatIds,
  ticketCounts,
  useLoyaltyDiscount,
}) {
  return readJson(
    await fetch(`${API_ROOT}/reservations/reserve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        showtimeId,
        seatIds,
        ticketCounts,
        useLoyaltyDiscount,
      }),
    }),
  );
}

// ---- Owner: front page movies + showtimes (owner login required) ----

async function send(method, path, body) {
  return readJson(
    await fetch(`${API_ROOT}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
}

export function fetchFeaturedMovies() {
  return send("GET", "/movies/featured");
}

export function fetchCorporateBookings() {
  return send("GET", "/admin/company-bookings");
}

export function updateCorporateBookingStatus(id, status) {
  return send("PATCH", `/admin/company-bookings/${id}/status`, { status });
}

export function deleteCorporateBooking(id) {
  return send("DELETE", `/admin/company-bookings/${id}`);
}

export function fetchOwnerMovies() {
  return send("GET", "/admin/movies");
}

export function deleteOwnerMovie(id) {
  return send("DELETE", `/admin/movies/${id}`);
}

export function saveFeaturedMovies(movieIds) {
  return send("PUT", "/admin/featured", { movieIds });
}

export function fetchOwnerRooms() {
  return send("GET", "/admin/rooms");
}

export function fetchOwnerShowtimes() {
  return send("GET", "/admin/showtimes");
}

export function createShowtime(showtime) {
  return send("POST", "/admin/showtimes", showtime);
}

export function updateShowtime(id, showtime) {
  return send("PUT", `/admin/showtimes/${id}`, showtime);
}

export function deleteShowtime(id) {
  return send("DELETE", `/admin/showtimes/${id}`);
}

export function fetchMyReservations() {
  return send("GET", "/profile/reservations");
}

export function fetchMyLoyalty() {
  return send("GET", "/profile/loyalty");
}

export async function fetchMovieById(id) {
  return readJson(await fetch(`${API_ROOT}/movies/${id}`));
}

export async function fetchMovieShowtimes(movieId) {
  const params = new URLSearchParams({ movie_id: movieId });
  return readJson(await fetch(`${API_ROOT}/showtimes?${params}`));
}

// ---- Employee panel (employee or owner login required) ----

export function fetchStaffMovies() {
  return send("GET", "/staff/movies");
}

export function fetchStaffRooms() {
  return send("GET", "/staff/rooms");
}

export function fetchStaffShowtimes() {
  return send("GET", "/staff/showtimes");
}

export function createStaffShowtime(showtime) {
  return send("POST", "/staff/showtimes", showtime);
}

export function updateStaffShowtime(id, showtime) {
  return send("PUT", `/staff/showtimes/${id}`, showtime);
}

export function deleteStaffShowtime(id) {
  return send("DELETE", `/staff/showtimes/${id}`);
}

export function fetchShowtimeReservations(showtimeId) {
  return send("GET", `/staff/showtimes/${showtimeId}/reservations`);
}

export function changeReservationSeats(reservationId, seatIds) {
  return send("PUT", `/staff/reservations/${reservationId}/seats`, { seatIds });
}

export function cancelReservation(reservationId) {
  return send("POST", `/staff/reservations/${reservationId}/cancel`, {});
}
