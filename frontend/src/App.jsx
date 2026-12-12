import { Routes, Route } from "react-router";
import Test from "./pages/Test.jsx";
import Home from "./pages/Home.jsx";
import SeatingMap from "./pages/SeatingMap.jsx";
import Login from "./pages/Login.jsx";
import Register from "./pages/Register.jsx";
import Navbar from "./components/navbar.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";
import PaymentSuccess from "./pages/PaymentSuccess.jsx";
import CinemaPage from "./pages/CinemaPage.jsx";
import OwnerDashboard from "./pages/OwnerDashboard.jsx";
import CorporateBookingsAdmin from "./pages/CorporateBookingsAdmin.jsx";
import EmployeeDashboard from "./pages/EmployeeDashboard.jsx";
import Profile from "./pages/Profile.jsx";
import MoviePage from "./pages/MoviePage.jsx";
import NotFoundPage from "./pages/NotFoundPage.jsx";

function App() {
  return (
    <>
      <Navbar />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/test" element={<Test />} />
        <Route path="/seatingmap/:id" element={<SeatingMap />} />
        <Route path="/payment-success" element={<PaymentSuccess />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/oulu" element={<CinemaPage city="Oulu" />} />
        <Route path="/tampere" element={<CinemaPage city="Tampere" />} />
        <Route path="/movies/:id" element={<MoviePage />} />

        {/* users */}
        <Route element={<ProtectedRoute />}>
          <Route path="/profile" element={<Profile />} />
        </Route>

        {/* omistaja */}
        <Route element={<ProtectedRoute roles={["owner"]} />}>
          <Route path="/owner" element={<OwnerDashboard />} />
          <Route
            path="/owner/corporate-bookings"
            element={<CorporateBookingsAdmin />}
          />
        </Route>

        {/* staff */}
        <Route element={<ProtectedRoute roles={["employee", "owner"]} />}>
          <Route path="/employee" element={<EmployeeDashboard />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
}

export default App;
