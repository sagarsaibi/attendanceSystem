import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

export function NotFoundPage() {
  return (
    <div className="page">
      <section className="sheet not-found-sheet">
        <h1>That page is not on the roll</h1>
        <p>The address may be mistyped, or the page has moved.</p>
        <Link to="/" className="btn btn--ink">
          <ArrowLeft size={17} strokeWidth={1.8} aria-hidden="true" />
          Back to overview
        </Link>
      </section>
    </div>
  );
}
