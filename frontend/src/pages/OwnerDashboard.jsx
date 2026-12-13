import { useState } from "react";
import FeaturedMoviesEditor from "../components/owner/FeaturedMoviesEditor.jsx";
import ShowtimesEditor from "../components/owner/ShowtimesEditor.jsx";
import "./owner.css";

const TABS = [
  { id: "featured", label: "Homepage movies" },
  { id: "showtimes", label: "Showtimes" },
];

// Owner-only page (route is wrapped in <ProtectedRoute roles={["owner"]}> in App.jsx).
export default function OwnerDashboard() {
  const [tab, setTab] = useState("featured");

  return (
    <main className="owner-page">
      <h1>Management</h1>

      <div className="owner-tabs">
        <div role="tablist" className="owner-tab-group">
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

        <a
          href="/owner/corporate-bookings"
          className="owner-tab owner-corporate-tab"
          role="link"
        >
          Corporate Bookings
        </a>
      </div>

      {tab === "featured" ? <FeaturedMoviesEditor /> : <ShowtimesEditor />}
    </main>
  );
}
