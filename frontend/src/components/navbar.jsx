import { NavLink } from "react-router";
import { useAuth } from "../context/AuthContext.jsx";
import "./navbar.css";

export default function Navbar() {
  const { user, logout } = useAuth();

  return (
    <header className="rio-header">
      <div className="rio-logo">
        Rio
        <span>Elokuvateatteri</span>
      </div>

      <nav className="rio-nav">
        <NavLink to="/" end>
          Etusivu
        </NavLink>

        <NavLink to="/oulu">Oulu</NavLink>

        <NavLink to="/tampere">Tampere</NavLink>

        {user?.role === "owner" && <NavLink to="/owner">Hallinta</NavLink>}

        {user?.role === "employee" && (
          <NavLink to="/employee">Hallinta</NavLink>
        )}
      </nav>

      <div className="rio-nav-icons">
        <span aria-label="Search">⌕</span>
        {user ? (
          <>
            <NavLink to="/profile" className="rio-user-name">
              {user.name}
            </NavLink>
            <button className="rio-logout" onClick={logout}>
              Kirjaudu ulos
            </button>
          </>
        ) : (
          <NavLink to="/login" aria-label="Login" className="rio-account-link">
            ◉
          </NavLink>
        )}
      </div>
    </header>
  );
}
