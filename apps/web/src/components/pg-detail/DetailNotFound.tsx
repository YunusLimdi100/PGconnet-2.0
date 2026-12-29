import { Link } from "react-router-dom";

interface DetailNotFoundProps {
  id?: string;
}

export function DetailNotFound({ id }: DetailNotFoundProps) {
  return (
    <div className="border-b border-line bg-canvas py-20 lg:py-28">
      <div className="mx-auto max-w-[600px] px-4 text-center sm:px-6">
        <p className="font-mono text-[12px] text-ink-muted">404</p>
        <h1 className="mt-2 font-serif text-[32px] leading-[1.12] font-normal text-ink sm:text-[40px]">
          Residence not found
        </h1>
        <p className="mt-3 text-[15px] leading-[22px] text-ink-secondary">
          {id
            ? `No PG listing matches the identifier "${id}". It may have been removed or the link may be incorrect.`
            : "We could not find a listing for that address."}
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link
            to="/browse"
            className="inline-flex h-10 items-center justify-center rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card transition-colors duration-150 hover:bg-accent-hover"
          >
            Browse all listings
          </Link>
          <Link
            to="/"
            className="inline-flex h-10 items-center justify-center rounded-[8px] border border-line-strong bg-card px-5 text-[14px] font-medium text-ink transition-colors duration-150 hover:bg-raised"
          >
            Back to home
          </Link>
        </div>
      </div>
    </div>
  );
}

