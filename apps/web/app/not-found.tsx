import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="alone">
      <h1>There is nothing at this address</h1>
      <p>The link may be old, or part of it may be missing.</p>
      <p className="actions">
        <Link className="press" href="/">
          See all companies
        </Link>
      </p>
    </div>
  );
}
