import theme from "./public-theme.module.css";

interface WordmarkProps {
  showYear?: boolean;
  className?: string;
}

export function Wordmark({ showYear = true, className = "" }: WordmarkProps) {

  return (
    <span className={`${theme.wordmark} ${className}`}>
      <span className={theme.dottedI}>I</span>TECHTIVITY
      {showYear && <span className={theme.year}>2027</span>}
    </span>
  );
}
