import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router";
import { fetchReservationPaymentStatus, getTicketUrl } from "../api";

export default function PaymentSuccess() {
  const [searchParams] = useSearchParams();
  const reservationId = searchParams.get("reservation_id");
  const sessionId = searchParams.get("session_id");
  const [paymentStatus, setPaymentStatus] = useState("checking");
  const ticketUrl =
    reservationId && sessionId ? getTicketUrl(reservationId, sessionId) : null;

  useEffect(() => {
    if (!reservationId || !sessionId) {
      return undefined;
    }

    let active = true;
    let attempts = 0;
    let timeout;

    async function checkPayment() {
      try {
        const result = await fetchReservationPaymentStatus(
          reservationId,
          sessionId,
        );
        if (!active) return;
        if (result.status === "paid") {
          setPaymentStatus("paid");
          return;
        }
      } catch (error) {
        if (!active) return;
        console.error("Could not confirm payment yet:", error);
      }

      attempts += 1;
      if (active && attempts < 10) {
        timeout = setTimeout(checkPayment, 2000);
      } else if (active) {
        setPaymentStatus("pending");
      }
    }

    checkPayment();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [reservationId, sessionId]);

  return (
    <main className="paymentStatusPage">
      <section className="paymentStatusCard" role="status">
        <p className="paymentStatusEyebrow">Payment successful</p>
        <h1>Thank you for your purchase</h1>
        <p className="paymentStatusText">
          Your seats have been reserved. A confirmation will be sent to your
          email.
        </p>
        {paymentStatus === "checking" && (
          <p className="paymentStatusText">Confirming payment...</p>
        )}
        {paymentStatus === "paid" && (
          <p className="paymentStatusText">Payment confirmed.</p>
        )}
        {paymentStatus === "pending" && (
          <p className="paymentStatusText">
            Payment is still processing. Your reservation will update
            automatically once payment is confirmed.
          </p>
        )}
        {reservationId && (
          <p className="paymentStatusReference">
            Reservation reference: <strong>#{reservationId}</strong>
          </p>
        )}
        <div className="d-flex justify-content-center flex-wrap gap-2">
          {ticketUrl && (
            <a href={ticketUrl} className="btn paymentStatusButton" download>
              Download ticket
            </a>
          )}
          <Link to="/" className="btn btn-outline-light">
            Return to home
          </Link>
        </div>
      </section>
    </main>
  );
}
