import { useEffect, useState } from "react";
import {
  fetchCorporateBookings,
  updateCorporateBookingStatus,
  deleteCorporateBooking,
} from "../api";
import "./owner.css";

export default function CorporateBookingsAdmin() {
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatingBookingId, setUpdatingBookingId] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function loadBookings() {
      try {
        setLoading(true);
        setError("");

        const data = await fetchCorporateBookings();

        if (!cancelled) {
          setBookings(data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadBookings();

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleStatusChange(id, status) {
    setUpdatingBookingId(id);
    setError("");

    try {
      const updated = await updateCorporateBookingStatus(id, status);

      setBookings((current) =>
        current.map((booking) =>
          booking.id === id
            ? { ...booking, status: updated.status }
            : booking
        )
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setUpdatingBookingId(null);
    }
  }

  async function handleDeleteBooking(id, companyName) {
    const confirmed = window.confirm(
      `Are you sure you want to permanently delete the booking request from ${companyName}?`
    );

    if (!confirmed) return;

    setUpdatingBookingId(id);
    setError("");

    try {
      await deleteCorporateBooking(id);

      setBookings((current) =>
        current.filter((booking) => booking.id !== id)
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setUpdatingBookingId(null);
    }
  }

  return (
    <main className="owner-page">
      <h1>Corporate Booking Management</h1>
      <p>View and manage private screening requests from companies.</p>

      {loading && <p>Loading booking requests...</p>}

      {error && (
        <p className="owner-error" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && bookings.length === 0 && (
        <p>No corporate booking requests yet.</p>
      )}

      {!loading && !error && bookings.map((booking) => (
        <article key={booking.id} className="corporate-card">
          <div className="corporate-card-header">
            <div>
              <h2>{booking.company_name}</h2>
              <p>Corporate screening request #{booking.id}</p>
            </div>

            <span className={`corporate-status corporate-status-${booking.status}`}>
              {booking.status}
            </span>
          </div>

          <div className="corporate-details">
            <div>
              <span className="corporate-label">Contact person</span>
              <strong>{booking.contact_name}</strong>
            </div>

            <div>
              <span className="corporate-label">Email</span>
              <a href={`mailto:${booking.contact_email}`}>
                {booking.contact_email}
              </a>
            </div>

            <div>
              <span className="corporate-label">Cinema</span>
              <strong>{booking.city}</strong>
            </div>

            <div>
              <span className="corporate-label">Preferred date</span>
              <strong>{String(booking.preferred_date).slice(0, 10)}</strong>
            </div>

            <div>
              <span className="corporate-label">Number of guests</span>
              <strong>{booking.guest_count}</strong>
            </div>

            <div>
              <span className="corporate-label">Additional requests</span>
              <span>{booking.additional_requests || "None"}</span>
            </div>
          </div>

          <div className="corporate-actions">
            <button
              type="button"
              className="corporate-approve"
              onClick={() => handleStatusChange(booking.id, "approved")}
              disabled={updatingBookingId !== null || booking.status === "approved"}
            >
              Approve
            </button>

            <button
              type="button"
              className="corporate-reject"
              onClick={() => handleStatusChange(booking.id, "rejected")}
              disabled={updatingBookingId !== null || booking.status === "rejected"}
            >
              Reject
            </button>

            <button
              type="button"
              className="corporate-delete"
              onClick={() => handleDeleteBooking(booking.id, booking.company_name)}
              disabled={updatingBookingId !== null}
            >
              Delete
            </button>
          </div>
        </article>
      ))}
    </main>
  );
}
