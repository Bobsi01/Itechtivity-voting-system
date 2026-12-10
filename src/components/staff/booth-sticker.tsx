import theme from "@/components/public/public-theme.module.css";

interface BoothStickerProps {
  code: string;
  size?: "small" | "regular";
  className?: string;
}

/** A booth code drawn as the round spot sticker printed on the bingo card. */
export function BoothSticker({ code, size = "small", className = "" }: BoothStickerProps) {

  return (
    <span className={`${theme.sticker} ${size === "small" ? theme.stickerSmall : ""} ${className}`}>
      {code}
    </span>
  );
}
