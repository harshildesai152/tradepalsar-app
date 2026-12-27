import React, { memo } from "react";
import auto from "./sector-logos/auto.webp";
import banking from "./sector-logos/banking.webp";
import capMarket from "./sector-logos/cap-market.webp";
import capgoods from "./sector-logos/capgoods.webp";
import chemical from "./sector-logos/chemical.webp";
import defence from "./sector-logos/defence.webp";
import durables from "./sector-logos/durables.webp";
import energy from "./sector-logos/energy.webp";
import finance from "./sector-logos/finance.webp";
import fmcg from "./sector-logos/fmcg.webp";
import infra from "./sector-logos/infra.webp";
import it from "./sector-logos/it.webp";
import metal from "./sector-logos/metal.webp";
import pharma from "./sector-logos/pharma.webp";
import power from "./sector-logos/power.webp";
import realty from "./sector-logos/realty.webp";
import retail from "./sector-logos/retail.webp";
import telecom from "./sector-logos/telecom.webp";
import other from "./sector-logos/other.webp";

/* The website's components/ui/SectorLogo.js. The only difference: here an imported picture is its address, not an object with .src.
   One logo per sector: a 3D object in navy, blue and gold on a white badge (96 px files, shown at 18 to 34 px).
   The files are imported, not served from /public, so the browser keeps them without asking again
   and the tiles never flash empty.
   Names are the backend's sector names (apps/backend/data/sector_map.json).

   Usage:  <SectorLogo name="BANKING" className="..." />     the class sets width and height */
const LOGOS = {
  AUTO: auto, BANKING: banking, "CAP MARKET": capMarket, CAPGOODS: capgoods, CHEMICAL: chemical, DEFENCE: defence,
  DURABLES: durables, ENERGY: energy, FINANCE: finance, FMCG: fmcg, INFRA: infra, IT: it,
  METAL: metal, PHARMA: pharma, POWER: power, REALTY: realty, RETAIL: retail, TELECOM: telecom,
  // the News page groups sectors under wider names (sector_label in market_calendar.py)
  TECH: it, CONSUMER: fmcg, INDUSTRIAL: capgoods,
};

/* the picture's address, for drawing a logo inside a chart (svg <image>) */
export const sectorLogoSrc = (name) => LOGOS[String(name).toUpperCase()] || other;       // other: a new sector without its own logo yet

export const SectorLogo = memo(function SectorLogo({ name, className }) {
  return <img src={sectorLogoSrc(name)} alt="" className={className} draggable={false} />;
});
