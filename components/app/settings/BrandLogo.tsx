import Image from "next/image";
import { type BrandLogoId, brandLogoFiles } from "@/lib/connectors/brandLogos";
import { cx } from "@/lib/ui/cx";

export function BrandLogo({ id, className }: { id: BrandLogoId; className?: string }): React.JSX.Element {
  const { light, dark } = brandLogoFiles(id);
  const image = (file: string, theme?: string) => (
    <Image
      src={`/connectors/${file}`}
      alt=""
      width={24}
      height={24}
      unoptimized
      draggable={false}
      className={cx("object-contain", theme, className)}
    />
  );
  if (!dark) return image(light);
  return (
    <>
      {image(light, "dark:hidden")}
      {image(dark, "hidden dark:block")}
    </>
  );
}
