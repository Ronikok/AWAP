import { useState } from "react";
import ReservationsEditor from "../components/employee/ReservationsEditor.jsx";
import ShowtimesEditor from "../components/owner/ShowtimesEditor.jsx";
import {
  createStaffShowtime,
  deleteStaffShowtime,
  fetchStaffMovies,
  fetchStaffRooms,
  fetchStaffShowtimes,
  updateStaffShowtime,
} from "../api";
import "./owner.css";
import "./employee.css";

const TABS = [
  { id: "reservations", label: "Paikkavaraukset" },
  { id: "showtimes", label: "Näytösajat" },
];

// Same showtime editor as the owner panel, pointed at the employee API.
// Defined outside the component so it keeps the same identity between renders.
const STAFF_SHOWTIME_API = {
  fetchShowtimes: fetchStaffShowtimes,
  fetchMovies: fetchStaffMovies,
  fetchRooms: fetchStaffRooms,
  createShowtime: createStaffShowtime,
  updateShowtime: updateStaffShowtime,
  deleteShowtime: deleteStaffShowtime,
};

// Employee page (route is wrapped in <ProtectedRoute roles={["employee", "owner"]}>
// in App.jsx). Employees can change seat reservations and showtimes, but there
// is no front page editor here: only the owner can choose the front page movies.
export default function EmployeeDashboard() {
  const [tab, setTab] = useState("reservations");

  return (
    <main className="owner-page">
      <h1>Henkilökunta</h1>

      <div className="owner-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "owner-tab active" : "owner-tab"}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "reservations" ? (
        <ReservationsEditor />
      ) : (
        <ShowtimesEditor api={STAFF_SHOWTIME_API} />
      )}
    </main>
  );
}
