import { Link } from "react-router";

export default function NotFoundPage() {
  return (
    <main>
      <h1>404 Page Not Found</h1>
      <p>The page you are looking for does not exist.</p>
      <Link to="/" className="">
        Back to home page
      </Link>
    </main>
  );
}
