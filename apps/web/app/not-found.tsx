import Link from 'next/link';

export default function NotFound() {
  return (
    <>
      <h1>There is nothing at this address</h1>
      <p>The link may be old, or part of it may be missing.</p>
      <p>
        <Link href="/">See all companies</Link>
      </p>
    </>
  );
}
