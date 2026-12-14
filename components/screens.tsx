"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  Film,
  Minus,
  Plus,
  QrCode,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Upload,
} from "lucide-react";
import { useHub } from "./provider";
import { BookCard, Empty, Modal, Status } from "./ui";
import { BookCover } from "./book-cover";
import { CardPreview } from "./card-preview";
import { Bookshelf } from "./bookshelf";
import { FILM_POSTER } from "@/lib/book-editorial";
import { GoogleLogin } from "./google-login";
import { DeliveryFields, deliveryFromForm } from "./delivery-fields";
import { BookSynopsis, BookInsights, FilmPoster } from "./book-editorial";

import { FILM_DATE, KACAU_ID } from "@/lib/preorder";
export { Product, Preorders, Cart, Orders, PayReturn, PosDone } from "./shop";
export { date } from "./shop";

const time = (s: string) =>
  new Date(s).toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    dateStyle: "medium",
    timeStyle: "short",
  });
function Countdown() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining =
    now === null ? null : Math.max(0, Date.parse(FILM_DATE) - now);
  if (remaining === 0) return <p className="cinema-live">Now in cinemas</p>;
  return (
    <div
      className="film-countdown"
      aria-label="Countdown to 12 November 2026 in Malaysia"
    >
      {[
        [remaining === null ? "—" : Math.floor(remaining / 86400000), "days"],
        [
          remaining === null ? "—" : Math.floor(remaining / 3600000) % 24,
          "hours",
        ],
        [
          remaining === null ? "—" : Math.floor(remaining / 60000) % 60,
          "minutes",
        ],
        [
          remaining === null ? "—" : Math.floor(remaining / 1000) % 60,
          "seconds",
        ],
      ].map(([value, label]) => (
        <div key={label}>
          <strong>{value}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}
export function Home() {
  const h = useHub();
  const book = h.data.books.find((b) => b.id === KACAU_ID) || h.data.books[0];
  return (
    <div className="home kacau-home">
      <section className="kacau-hero">
        <div className="kacau-copy">
          <span className="eyebrow">
            FEATURED PREORDER / KACAU: MOVIE TIE-IN
          </span>
          <h1>
            <img
              className="kacau-title-art"
              src="/covers/kacau-title.png"
              alt="KACAU — Edisi Terhad Movie Tie-In"
              fetchPriority="high"
            />
            <span>
              From page
              <br />
              to screen.
            </span>
          </h1>
          <p className="hero-description">
            One story. A limited edition. <br />
            1,000 copies. No reprint.
          </p>
          <div className="kacau-facts">
            <strong>RM30</strong>
            <span>Ariff Adly</span>
            <span>328 pages</span>
          </div>
          <div className="hero-action-row">
            <Link className="button primary" href={`/books/${KACAU_ID}`}>
              Discover the preorder <ArrowUpRight size={18} />
            </Link>
            <a className="text-link" href="#film">
              The movie <ArrowRight size={16} />
            </a>
          </div>
          <p className="release-note">
            Expected publication · 1 November 2026
          </p>
        </div>
        <div className="kacau-art">
          <div className="edition-number">EDISI TERHAD / MOVIE TIE-IN</div>
          <Link
            className="hero-book-link"
            href={`/books/${KACAU_ID}`}
            aria-label="Explore KACAU: Movie Tie-In"
          >
            <BookCover book={book} priority />
          </Link>
          <p className="hero-edition-caption">
            <span>THE MOVIE TIE-IN EDITION</span>
            <b>1,000 copies. Yours to keep.</b>
          </p>
          <span className="art-label">
            A STORY THAT DOESN’T STAY ON THE PAGE.
          </span>
        </div>
      </section>
      <div className="value-strip">
        <span>
          <BookOpen size={17} /> 328 pages
        </span>
        <span>
          <ShieldCheck size={17} /> Only 1,000 copies
        </span>
        <span>
          <Clock size={17} /> Expected 1 November 2026
        </span>
      </div>
      <Bookshelf books={h.data.books.filter((b) => b.active)} />
      <section
        className="film-panel"
        id="film"
        style={{
          backgroundImage: `linear-gradient(90deg, rgba(6, 18, 15, .78), rgba(12, 12, 21, .82)), url("${FILM_POSTER.image}")`,
        }}
      >
        <FilmPoster />
        <div>
          <span className="eyebrow">
            <Film size={16} /> KACAU / THE MOVIE
          </span>
          <h2>
            See you
            <br />
            in the dark.
          </h2>
          <p>
            In cinemas <strong>12 November 2026</strong>
          </p>
          <p className="fineprint">First, the book. Then, the big screen.</p>
          <dl className="film-credits">
            <div>
              <dt>Directed by</dt>
              <dd>Muzzamer Rahman</dd>
            </div>
            <div>
              <dt>Produced by</dt>
              <dd>Le Mediator Studio</dd>
            </div>
          </dl>
          <a
            className="text-link film-social"
            href="https://www.instagram.com/filemkacau/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Explore @filemkacau <ArrowUpRight size={16} />
          </a>
        </div>
        <div>
          <span className="eyebrow">COUNTDOWN TO CINEMA RELEASE</span>
          <Countdown />
          <p className="fineprint">
            Release date in Malaysia. Screening times may vary.
          </p>
        </div>
      </section>
      <section className="section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">MORE FROM THE BOOKSHELF</span>
            <h2>Explore all books.</h2>
            <p>
              Other titles are on display, with purchasing currently
              unavailable.
            </p>
          </div>
          <Link className="text-link" href="/catalog">
            All books <ArrowUpRight size={17} />
          </Link>
        </div>
        <div className="book-grid">
          {h.data.books
            .filter((b) => b.active)
            .map((b) => (
              <BookCard key={b.id} book={b} />
            ))}
        </div>
      </section>
      <section className="section how-it-works">
        <span className="eyebrow">YOUR PREORDER, STEP BY STEP</span>
        <h2>Reserve. Pay. Stay updated.</h2>
        <details className="preorder-steps">
          <summary>
            How preordering works <Plus size={16} />
          </summary>
          <div className="steps-grid">
            {[
              [
                "01",
                "Reserve your copy",
                "Choose your quantity and confirm your delivery details.",
              ],
              [
                "02",
                "Submit payment evidence",
                "Pay using the merchant QR, then upload your receipt.",
              ],
              [
                "03",
                "We verify your payment",
                "Staff checks the transfer and confirms your preorder.",
              ],
              [
                "04",
                "Follow your order",
                "See updates in your account while you await publication.",
              ],
            ].map(([n, title, text]) => (
              <article key={n}>
                <span>{n}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </details>
        <Link className="text-link" href="/about">
          Preorder questions and launch details <ArrowRight size={16} />
        </Link>
      </section>
    </div>
  );
}
export function Catalog() {
  const h = useHub();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("featured");
  const [category, setCategory] = useState("all");
  const active = h.data.books.filter((book) => book.active);
  const categories = [...new Set(active.map((book) => book.category))].sort();
  const books = active
    .filter(
      (book) =>
        `${book.title} ${book.author}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()) &&
        (category === "all" || book.category === category),
    )
    .sort((a, b) =>
      sort === "az"
        ? a.title.localeCompare(b.title)
        : Number(b.id === KACAU_ID) - Number(a.id === KACAU_ID),
    );
  const filtered = search !== "" || category !== "all";
  function reset() {
    setSearch("");
    setCategory("all");
  }
  return (
    <div className="page section catalog-page">
      <header className="catalog-heading">
        <div>
          <span className="eyebrow">THE FIXIHUB BOOKSHELF</span>
          <h1>All books.</h1>
          <p>Find your next Malaysian story.</p>
        </div>
        <span className="catalog-count">{active.length} titles</span>
      </header>
      <Link href="/preorders" className="catalog-preorder-note">
        <span>
          <b>KACAU: Movie Tie-In</b> <span>Featured preorder · RM30</span>
        </span>
        <ArrowUpRight size={18} />
      </Link>
      <div className="catalog-controls">
        <div className="catalog-tools">
          <label className="search-field">
            <span className="catalog-field-label">Search the bookshelf</span>
            <input
              type="search"
              aria-label="Search titles or authors"
              placeholder="Title or author…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label className="sort">
            Sort
            <select
              aria-label="Sort books"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="featured">Featured first</option>
              <option value="az">Title: A–Z</option>
            </select>
          </label>
        </div>
        <div
          className="catalog-categories"
          role="group"
          aria-label="Filter by genre"
        >
          <button
            type="button"
            aria-pressed={category === "all"}
            onClick={() => setCategory("all")}
          >
            All genres
          </button>
          {categories.map((genre) => (
            <button
              key={genre}
              type="button"
              aria-pressed={category === genre}
              onClick={() => setCategory(genre)}
            >
              {genre}
            </button>
          ))}
        </div>
      </div>
      <div className="catalog-results">
        <span role="status">
          {books.length} {books.length === 1 ? "book" : "books"}
          {filtered ? " found" : " to explore"}
        </span>
        {filtered ? (
          <button type="button" onClick={reset}>
            Clear filters
          </button>
        ) : (
          <span>Other titles · browsing only</span>
        )}
      </div>
      {books.length ? (
        <div className="book-grid">
          {books.map((book) => (
            <BookCard key={book.id} book={book} />
          ))}
        </div>
      ) : (
        <div className="catalog-empty">
          <BookOpen size={28} />
          <h2>No matching stories.</h2>
          <p>Try another title, author or genre.</p>
          <button type="button" className="button secondary" onClick={reset}>
            Show all books
          </button>
        </div>
      )}
    </div>
  );
}
export function Account() { return <GoogleLogin />; }
export function Library() {
  return (
    <Empty
      title="Digital books are coming later."
      text="For now, every FIXIHUB order is a physical copy."
      href="/catalog"
      label="Explore the books"
    />
  );
}
export function About() {
  return (
    <div className="page section prose">
      <span className="eyebrow">PREORDER INFORMATION</span>
      <h1>
        A few things
        <br />
        before your next chapter.
      </h1>
      <h2>What is this edition?</h2>
      <p>
        KACAU: Movie Tie-In by Ariff Adly. RM30 per copy, 328 pages, limited to
        1,000 copies with no reprint. All preorders are planned through this
        website.
      </p>
      <h2>When will it be available?</h2>
      <p>
        Dispatch is expected to start around 1 November 2026. This is an
        estimate, not a guaranteed arrival date. The KACAU movie is scheduled for cinemas on 12 November
        2026.
      </p>
      <h2>How does payment work?</h2>
      <p>
        When checkout is open, pay the exact order total using the merchant QR or bank details shown on your order. Upload your JPG, PNG or PDF receipt (maximum 10 MB). Staff verifies the transfer against bank records before confirming your preorder.
      </p>
      <h2>What about postage and limits?</h2>
      <p>
        Postage is RM5 per order for Semenanjung Malaysia and RM10 for
        Sabah/Sarawak/Labuan. There is no per-account purchase limit, subject to the
        remaining stock of this 1,000-copy edition. Checkout lasts five minutes.
      </p>
      <h2>Can I cancel?</h2>
      <p>
        Eligible unpaid orders can be cancelled from My orders. For a confirmed order, submit a refund request for administrator review. A request does not mean a refund has been approved or paid.
      </p>
      <h2>Your details</h2>
      <p>
        Sign in with Google and provide accurate contact and delivery details. Your orders and receipts are stored securely in the shared order system. See our Privacy Policy for how we use your information.
      </p>
      <h2>Other books and artwork</h2>
      <p>
        Other real catalog titles remain available to browse, with purchasing
        disabled. Existing book artwork belongs to its respective owners. The
        KACAU jacket shown on this website is the supplied movie tie-in cover.
        Further film information will be added when available.
      </p>
    </div>
  );
}
