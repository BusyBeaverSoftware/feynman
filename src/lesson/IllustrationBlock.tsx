// An `illustration` block: an SVG drawing the model wrote, shown through an <img> so that nothing in it can run or
// load. It sits on a light "paper" card in both themes, because the drawing's own colours are chosen for white.
import { svgDataUrl } from "./svg";

export function IllustrationBlock({ svg, alt, caption }: { svg: string; alt: string; caption: string }) {
  return (
    <figure className="illustration">
      <div className="paper">
        <img src={svgDataUrl(svg)} alt={alt} />
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
